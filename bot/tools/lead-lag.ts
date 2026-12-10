/**
 * Lead-lag screen (ANALYSIS TOOL — public market data only: no keys, no orders; plain numbers).
 *
 *   cd bot && node --import tsx tools/lead-lag.ts [--minutes 60]
 *
 * Question: does another market move BEFORE MEXC spot XRPUSDT — the price our bot's fair value is built from — early
 * enough and reliably enough to act on? (v3.2's clean fills lost ~5 bps to XRPUSDT moving within the 0.23 s hedge
 * delay: the traders filling us seem to know where MEXC spot is about to go.)
 *
 * Feeds (best bid/ask → mid, stamped on ARRIVAL at this machine, so the answer is what a bot here would see):
 *   mexc-spot      MEXC spot XRPUSDT, 10 ms book ticker (the follower)
 *   binance-spot   Binance spot XRPUSDT book ticker (real time)
 *   binance-perp   Binance USDⓈ-M XRPUSDT perpetual book ticker (real time)
 *   mexc-perp      MEXC XRP_USDT perpetual, top-5 depth snapshots (throttled ~2.5/s — included for comparison)
 *
 * Measures, per candidate leader:
 *   - event study: each time the leader moves >= JUMP_BPS within JUMP_MS (events at least 1 s apart), did MEXC spot then
 *     move >= FOLLOW_BPS the same way within FOLLOW_MS — without having moved that way first — and how long after?
 *   - cross-correlation of 50 ms mid changes at lags -500…+500 ms (positive lag = leader ahead).
 *
 * PRE-REGISTERED RULE: a feed is a usable leader only if events >= 20/h, follow rate >= 60 %, median head start
 * >= 50 ms, and the correlation peaks at a lag >= +50 ms.
 *
 * Output: bot/data/screens/leadlag-<UTC stamp>/report.json + a table on stdout.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { MexcWsClient, mexcBookTickerChannel } from '../src/exchange/mexc-spot/ws-client.js'

export const JUMP_BPS = 2
export const JUMP_MS = 200
export const FOLLOW_BPS = 1
export const FOLLOW_MS = 1_000
export const EVENT_GAP_MS = 1_000
export const BIN_MS = 50
export const LAGS_MS = Array.from({ length: 21 }, (_, i) => (i - 10) * BIN_MS)
export const RULE = { minEventsPerHour: 20, minFollowRate: 0.6, minLeadMs: 50, minCorrLagMs: 50 }

export type Series = { t: number; mid: number }[]

/** Mid at time t (last value at or before t), or null before the first point. Series sorted by t. */
export function midAt(s: Series, t: number, hint = { i: 0 }): number | null {
  let i = Math.min(hint.i, s.length - 1)
  if (i < 0) return null
  while (i > 0 && s[i]!.t > t) i--
  while (i + 1 < s.length && s[i + 1]!.t <= t) i++
  hint.i = i
  return s[i]!.t <= t ? s[i]!.mid : null
}

export interface EventResult {
  t: number
  dir: 1 | -1
  followed: boolean
  /** MEXC spot had already moved that way in the JUMP_MS before the leader's jump. */
  alreadyMoved: boolean
  leadMs: number | null
  /** MEXC spot's move in the leader's direction over the next 500 ms (bps). */
  follow500Bps: number | null
}

/** Event study: leader jumps → does the follower follow, and how soon? */
export function eventStudy(leader: Series, follower: Series): EventResult[] {
  const out: EventResult[] = []
  let lastEvent = -Infinity
  const hl = { i: 0 }
  const hf = { i: 0 }
  for (let k = 0; k < leader.length; k++) {
    const { t, mid } = leader[k]!
    if (t - lastEvent < EVENT_GAP_MS) continue
    const before = midAt(leader, t - JUMP_MS, hl)
    if (before === null) continue
    const moveBps = ((mid - before) / before) * 1e4
    if (Math.abs(moveBps) < JUMP_BPS) continue
    lastEvent = t
    const dir: 1 | -1 = moveBps > 0 ? 1 : -1
    const f0 = midAt(follower, t, hf)
    const fBefore = midAt(follower, t - JUMP_MS, { i: 0 })
    if (f0 === null || fBefore === null) continue
    const alreadyMoved = dir * ((f0 - fBefore) / fBefore) * 1e4 >= FOLLOW_BPS
    let leadMs: number | null = null
    for (let j = hf.i + 1; j < follower.length && follower[j]!.t <= t + FOLLOW_MS; j++) {
      if (dir * ((follower[j]!.mid - f0) / f0) * 1e4 >= FOLLOW_BPS) {
        leadMs = follower[j]!.t - t
        break
      }
    }
    const f500 = midAt(follower, t + 500, { i: hf.i })
    out.push({ t, dir, alreadyMoved, followed: !alreadyMoved && leadMs !== null, leadMs: alreadyMoved ? null : leadMs, follow500Bps: f500 === null ? null : dir * ((f500 - f0) / f0) * 1e4 })
  }
  return out
}

/** Pearson correlation of BIN_MS mid changes of leader(t − lag) and follower(t), for each lag in LAGS_MS. */
export function crossCorrelation(leader: Series, follower: Series, from: number, to: number): { lagMs: number; corr: number | null }[] {
  const bins = Math.floor((to - from) / BIN_MS)
  const changes = (s: Series, shift: number) => {
    const h = { i: 0 }
    const out: (number | null)[] = []
    let prev = midAt(s, from - shift, h)
    for (let b = 1; b <= bins; b++) {
      const cur = midAt(s, from + b * BIN_MS - shift, h)
      out.push(prev !== null && cur !== null ? Math.log(cur / prev) : null)
      prev = cur
    }
    return out
  }
  const f = changes(follower, 0)
  return LAGS_MS.map((lagMs) => {
    const l = changes(leader, lagMs)
    const xs: number[] = []
    const ys: number[] = []
    for (let i = 0; i < bins; i++) if (l[i] !== null && f[i] !== null) (xs.push(l[i]!), ys.push(f[i]!))
    if (xs.length < 10) return { lagMs, corr: null }
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length
    const my = ys.reduce((a, b) => a + b, 0) / ys.length
    let sxy = 0
    let sxx = 0
    let syy = 0
    for (let i = 0; i < xs.length; i++) {
      sxy += (xs[i]! - mx) * (ys[i]! - my)
      sxx += (xs[i]! - mx) ** 2
      syy += (ys[i]! - my) ** 2
    }
    return { lagMs, corr: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null }
  })
}

export function summarize(name: string, leader: Series, follower: Series, hours: number) {
  const events = eventStudy(leader, follower)
  const usable = events.filter((e) => !e.alreadyMoved)
  const leads = events.filter((e) => e.followed).map((e) => e.leadMs!).sort((a, b) => a - b)
  const f500 = events.map((e) => e.follow500Bps).filter((x): x is number => x !== null)
  const from = Math.max(leader[0]?.t ?? Infinity, follower[0]?.t ?? Infinity)
  const to = Math.min(leader.at(-1)?.t ?? -Infinity, follower.at(-1)?.t ?? -Infinity)
  const cc = to > from ? crossCorrelation(leader, follower, from, to) : []
  const best = cc.filter((x) => x.corr !== null).sort((a, b) => b.corr! - a.corr!)[0] ?? null
  const eventsPerHour = events.length / Math.max(hours, 1e-9)
  const followRate = usable.length ? leads.length / usable.length : 0
  const medianLeadMs = leads.length ? leads[leads.length >> 1]! : null
  const pass = eventsPerHour >= RULE.minEventsPerHour && followRate >= RULE.minFollowRate && (medianLeadMs ?? 0) >= RULE.minLeadMs && (best?.lagMs ?? -Infinity) >= RULE.minCorrLagMs
  return {
    feed: name,
    updates: leader.length,
    eventsPerHour,
    alreadyMovedShare: events.length ? 1 - usable.length / events.length : null,
    followRate,
    medianLeadMs,
    p25LeadMs: leads.length ? leads[Math.floor(leads.length * 0.25)]! : null,
    meanFollow500Bps: f500.length ? f500.reduce((a, b) => a + b, 0) / f500.length : null,
    corrPeak: best,
    crossCorrelation: cc,
    verdict: pass ? 'LEADER' : 'NOT A USABLE LEADER',
  }
}

/* ================= CLI ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** A JSON WebSocket feed with automatic reconnect (an optional keep-alive message; `onDown` when the connection drops). */
export function jsonFeed(
  name: string,
  url: string,
  onOpen: (ws: WebSocket) => void,
  onData: (msg: unknown) => void,
  log: (m: string) => void,
  ping?: string,
  onDown?: () => void,
) {
  let ws: WebSocket | null = null
  let stopped = false
  let pinger: NodeJS.Timeout | null = null
  const connect = () => {
    ws = new WebSocket(url)
    ws.onopen = () => {
      log(`${name} live`)
      onOpen(ws!)
      if (ping) pinger = setInterval(() => ws?.send(ping), 15_000)
    }
    ws.onmessage = (e) => {
      try {
        onData(JSON.parse(String(e.data)))
      } catch {
        // not JSON / not ours
      }
    }
    ws.onclose = () => {
      if (pinger) clearInterval(pinger)
      if (!stopped) {
        log(`${name} disconnected; reconnecting`)
        onDown?.()
        setTimeout(connect, 1_000)
      }
    }
    ws.onerror = () => {}
  }
  connect()
  return { stop: () => ((stopped = true), ws?.close()) }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { minutes: { type: 'string' } } })
  const minutes = values.minutes ? Number(values.minutes) : 60
  const log = (m: string) => process.stderr.write(`${new Date().toISOString()} ${m}\n`)
  const series: Record<string, Series> = { 'mexc-spot': [], 'binance-spot': [], 'binance-perp': [], 'mexc-perp': [] }
  const add = (k: string, bid: number, ask: number) => {
    if (bid > 0 && ask > bid) series[k]!.push({ t: Date.now(), mid: (bid + ask) / 2 })
  }
  const quiet = { debug() {}, info() {}, warn: (o: object, m?: string) => log(`WARN mexc-spot ${m ?? ''} ${JSON.stringify(o)}`), error: (o: object, m?: string) => log(`ERROR mexc-spot ${m ?? ''} ${JSON.stringify(o)}`) }
  const mexc = new MexcWsClient({ url: 'wss://wbs-api.mexc.com/ws', channels: [mexcBookTickerChannel('XRPUSDT', '10ms')], pingIntervalMs: 20_000, pongTimeoutMs: 10_000, rotateAfterMs: (23 * 60 + 50) * 60_000, backoffBaseMs: 1_000, backoffMaxMs: 30_000, log: quiet })
  mexc.onPush((p) => {
    if (p.body.kind === 'aggreBookTicker') add('mexc-spot', p.body.bidPrice.toNumber(), p.body.askPrice.toNumber())
  })
  mexc.onConnState((s) => log(`mexc-spot ${s}`))
  mexc.start()
  type BT = { b?: string; a?: string }
  const feeds = [
    jsonFeed('binance-spot', 'wss://stream.binance.com:9443/ws/xrpusdt@bookTicker', () => {}, (m) => add('binance-spot', Number((m as BT).b), Number((m as BT).a)), log),
    jsonFeed('binance-perp', 'wss://fstream.binance.com/ws/xrpusdt@bookTicker', () => {}, (m) => add('binance-perp', Number((m as BT).b), Number((m as BT).a)), log),
    jsonFeed(
      'mexc-perp',
      'wss://contract.mexc.com/edge',
      (ws) => ws.send(JSON.stringify({ method: 'sub.depth.full', param: { symbol: 'XRP_USDT', limit: 5 } })),
      (m) => {
        const d = (m as { channel?: string; data?: { bids?: number[][]; asks?: number[][] } }).channel === 'push.depth.full' ? (m as { data: { bids: number[][]; asks: number[][] } }).data : null
        if (d?.bids?.[0] && d.asks?.[0]) add('mexc-perp', d.bids[0][0]!, d.asks[0][0]!)
      },
      log,
      '{"method":"ping"}',
    ),
  ]
  log(`lead-lag screen: ${minutes} min, public data only`)
  const started = Date.now()
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const dir = path.join(BOT_ROOT, 'data', 'screens', `leadlag-${stamp}`)
  mkdirSync(dir, { recursive: true })
  const report = () => {
    const hours = (Date.now() - started) / 3_600_000
    return {
      startedAt: new Date(started).toISOString(),
      hours,
      rule: RULE,
      params: { JUMP_BPS, JUMP_MS, FOLLOW_BPS, FOLLOW_MS, EVENT_GAP_MS, BIN_MS },
      followerUpdates: series['mexc-spot']!.length,
      leaders: ['binance-perp', 'binance-spot', 'mexc-perp'].map((k) => summarize(k, series[k]!, series['mexc-spot']!, hours)),
    }
  }
  const timer = setInterval(() => {
    writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(report(), null, 2)}\n`)
    log(`progress: ${Math.round((Date.now() - started) / 60_000)}/${minutes} min — interim report written`)
  }, 10 * 60_000)
  let done = false
  const finish = () => {
    if (done) return
    done = true
    clearInterval(timer)
    mexc.stop()
    feeds.forEach((f) => f.stop())
    const r = report()
    writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(r, null, 2)}\n`)
    const f = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? '—' : x.toFixed(d))
    console.log(`\n${r.hours.toFixed(2)} h, MEXC spot updates ${r.followerUpdates} → ${dir}\n`)
    console.log('leader         updates  jumps/h  MEXC moved first  follow rate  lead p25/median ms  follow 500ms bps  corr peak lag/corr   verdict')
    for (const x of r.leaders)
      console.log(
        `${x.feed.padEnd(13)} ${String(x.updates).padStart(8)} ${f(x.eventsPerHour).padStart(8)} ${(f((x.alreadyMovedShare ?? 0) * 100, 0) + '%').padStart(17)} ${(f(x.followRate * 100, 0) + '%').padStart(12)} ${(f(x.p25LeadMs, 0) + ' / ' + f(x.medianLeadMs, 0)).padStart(19)} ${f(x.meanFollow500Bps, 2).padStart(17)} ${((x.corrPeak ? `${x.corrPeak.lagMs} ms / ${f(x.corrPeak.corr, 2)}` : '—')).padStart(19)}   ${x.verdict}`,
      )
    process.exit(0)
  }
  setTimeout(finish, minutes * 60_000)
  process.on('SIGINT', finish)
  process.on('SIGTERM', finish)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`lead-lag failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
