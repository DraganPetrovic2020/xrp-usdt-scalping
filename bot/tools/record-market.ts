/**
 * Market recorder for backtesting maker-probe-v3 (TOOL; public data only, no API keys, places no orders).
 *
 *   cd bot && node --import tsx tools/record-market.ts [--hours 0 (= until stopped)] [--out data/market]
 *       [--leaders binance-spot,binance-perp] [--no-hedge-deals]
 *
 * Records, stamped on arrival at this machine, everything maker-probe-v3 reacts to:
 *   - MEXC spot best bid/ask (10 ms stream) of XRPUSDT, USD1USDT, USDCUSDT, XRPUSD1 and XRPUSDC;
 *   - MEXC spot public trades (10 ms stream) of XRPUSD1 and XRPUSDC (and XRPUSDT unless --no-hedge-deals);
 *   - Binance spot and USDⓈ-M perpetual XRPUSDT best bid/ask (the v3.3 early-warning feeds);
 *   - connection ups and downs, and the MEXC clock offset every 5 minutes.
 * Format and folder layout: tools/market-recording.ts. To keep the files small, a best bid/ask update that only
 * changes quantities is kept at most once a second (thin pairs: every update); ~10–40 MB a day compressed.
 *
 * Run it on the SAME machine as the bot (its arrival times are the bot's), ideally while the bot runs live: the
 * backtest is validated by replaying a live run's hours (docs/backtest-plan.md). It never touches the bot's
 * data/STOP. Stop it with Ctrl+C, SIGTERM, or by creating data/market/STOP.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { MexcWsClient, mexcBookTickerChannel, mexcDealsChannel } from '../src/exchange/mexc-spot/ws-client.js'
import { jsonFeed } from './lead-lag.js'
import { measureServerOffset } from './maker-probe.js'
import { loadPairs } from './maker-probe-v2.js'
import { HEDGE_SYMBOL, LEADER_FEEDS, loadHedgeSpec, REBALANCE_SYMBOLS, V3_PAIRS, type LeaderFeed } from './maker-probe-v3.js'
import { HourlyGzWriter, sessionStamp, TopFilter, type FeedSrc, type RecLine, type SessionMeta } from './market-recording.js'

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const HEARTBEAT_MS = 1_000
const OFFSET_EVERY_MS = 5 * 60_000
const STATS_EVERY_MS = 10 * 60_000

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      hours: { type: 'string' },
      out: { type: 'string' },
      leaders: { type: 'string' },
      'no-hedge-deals': { type: 'boolean' },
    },
  })
  const hours = values.hours ? Number(values.hours) : 0
  if (!(hours >= 0)) throw new Error('--hours must be >= 0 (0 = until stopped)')
  const leaders = (values.leaders ?? 'binance-spot,binance-perp').split(',').map((s) => s.trim()).filter(Boolean) as LeaderFeed[]
  for (const l of leaders) if (!(l in LEADER_FEEDS)) throw new Error(`--leaders: unknown feed ${l} (binance-spot, binance-perp)`)

  const root = path.resolve(BOT_ROOT, values.out ?? path.join('data', 'market'))
  const startedAt = Date.now()
  const dir = path.join(root, sessionStamp(startedAt))
  mkdirSync(dir, { recursive: true })
  const stopFile = path.join(root, 'STOP')
  const log = (m: string) => {
    const line = `${new Date().toISOString()} ${m}\n`
    process.stderr.write(line)
    appendFileSync(path.join(dir, 'session.log'), line)
  }

  const pairs = await loadPairs(fetch, [...V3_PAIRS])
  const hedge = await loadHedgeSpec(fetch)
  const topSymbols = [...new Set([HEDGE_SYMBOL, ...Object.values(REBALANCE_SYMBOLS), ...pairs.map((p) => p.symbol)])]
  const dealSymbols = [...pairs.map((p) => p.symbol), ...(values['no-hedge-deals'] ? [] : [HEDGE_SYMBOL])]
  let gitCommit: string | null = null
  try {
    gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: BOT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    // a git-archive copy (the VPS) has no repository
  }
  const meta: SessionMeta = {
    startedAt: new Date(startedAt).toISOString(),
    pairs,
    hedge,
    feeds: [...topSymbols.map((s) => `mexc bookTicker 10ms ${s}`), ...dealSymbols.map((s) => `mexc deals 10ms ${s}`), ...leaders.map((l) => `${l} bookTicker XRPUSDT`)],
    heartbeatMs: HEARTBEAT_MS,
    gitCommit,
    host: hostname(),
  }
  writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`)

  const writer = new HourlyGzWriter(dir)
  const filter = new TopFilter(HEARTBEAT_MS, new Set(pairs.map((p) => `mexc|${p.symbol}`)))
  const counts: Record<string, number> = {}
  const put = (l: RecLine) => {
    const key = l.k === 't' ? `top ${l.src} ${l.sym}` : l.k === 'd' ? `deal ${l.sym}` : l.k === 'c' ? 'conn' : 'offset'
    counts[key] = (counts[key] ?? 0) + 1
    writer.write(l)
  }
  const conn = (src: FeedSrc, up: boolean, reason: string) => {
    if (up) filter.reset(src)
    put({ k: 'c', r: Date.now(), src, up, reason })
  }

  const market = new MexcWsClient({
    url: 'wss://wbs-api.mexc.com/ws',
    channels: [...topSymbols.map((s) => mexcBookTickerChannel(s, '10ms')), ...dealSymbols.map((s) => mexcDealsChannel(s, '10ms'))],
    pingIntervalMs: 20_000,
    pongTimeoutMs: 10_000,
    rotateAfterMs: (23 * 60 + 50) * 60_000,
    backoffBaseMs: 1_000,
    backoffMaxMs: 30_000,
    log: { debug() {}, info() {}, warn: (o: object, m?: string) => log(`WARN mexc ${m ?? ''} ${JSON.stringify(o)}`), error: (o: object, m?: string) => log(`ERROR mexc ${m ?? ''} ${JSON.stringify(o)}`) },
  })
  market.onPush((push, pm) => {
    const sym = push.symbol ?? push.channel.split('@').at(-1) ?? ''
    const b = push.body
    if (b.kind === 'aggreBookTicker') {
      const bid = b.bidPrice.toNumber()
      const ask = b.askPrice.toNumber()
      if (filter.keep('mexc', sym, bid, ask, pm.recvTs)) put({ k: 't', r: pm.recvTs, src: 'mexc', sym, bid, ask, bq: b.bidQty.toNumber(), aq: b.askQty.toNumber(), x: push.sendTime ?? null })
    } else if (b.kind === 'aggreDeals') {
      for (const d of b.deals) put({ k: 'd', r: pm.recvTs, sym, time: d.time, price: d.price.toNumber(), qty: d.qty.toNumber(), side: d.side })
    }
  })
  let mexcUp = false
  market.onConnState((s, reason) => {
    const up = s === 'live' || s === 'rotating'
    log(`mexc ws ${s}${reason ? ` (${reason})` : ''}`)
    if (up !== mexcUp) conn('mexc', up, `mexc ws ${s}`)
    mexcUp = up
  })

  type BT = { b?: string; a?: string; B?: string; A?: string; E?: number }
  const feeds = leaders.map((src) =>
    jsonFeed(
      src,
      LEADER_FEEDS[src].url,
      () => conn(src, true, `${src} connected`),
      (m) => {
        const x = m as BT
        const bid = Number(x.b)
        const ask = Number(x.a)
        if (!(bid > 0 && ask > 0)) return
        const r = Date.now()
        if (filter.keep(src, 'XRPUSDT', bid, ask, r)) put({ k: 't', r, src, sym: 'XRPUSDT', bid, ask, bq: Number(x.B ?? 0), aq: Number(x.A ?? 0), x: typeof x.E === 'number' ? x.E : null })
      },
      log,
      undefined,
      () => conn(src, false, `${src} disconnected`),
    ),
  )

  let stopping = false
  const stop = (why: string) => {
    if (stopping) return
    stopping = true
    log(`stopping: ${why}`)
  }
  process.on('SIGINT', () => stop('SIGINT'))
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGHUP', () => stop('SIGHUP'))
  if (existsSync(stopFile)) rmSync(stopFile)

  const sampleOffset = async () => {
    try {
      const m = await measureServerOffset(fetch)
      put({ k: 'o', r: Date.now(), offsetMs: m.offsetMs, rttMs: m.rttMs })
    } catch (err) {
      log(`clock offset sample failed: ${String(err)}`)
    }
  }
  log(`recording ${meta.feeds.length} feeds → ${dir}${hours > 0 ? ` for ${hours} h` : ' until stopped'} (stop: Ctrl+C or create ${stopFile})`)
  market.start()
  await sampleOffset()
  let lastOffset = Date.now()
  let lastStats = Date.now()
  while (!stopping) {
    await new Promise((r) => setTimeout(r, 1_000))
    const now = Date.now()
    if (existsSync(stopFile)) {
      rmSync(stopFile)
      stop('stop file')
    }
    if (hours > 0 && now - startedAt >= hours * 3_600_000) stop('duration elapsed')
    if (now - lastOffset >= OFFSET_EVERY_MS) {
      lastOffset = now
      await sampleOffset()
    }
    if (now - lastStats >= STATS_EVERY_MS) {
      lastStats = now
      log(`stats: ${writer.lines} lines (${(writer.bytesIn / 1e6).toFixed(1)} MB before compression) | ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`)
    }
  }
  market.stop()
  for (const f of feeds) f.stop()
  for (const src of ['mexc' as const, ...leaders]) put({ k: 'c', r: Date.now(), src, up: false, reason: 'recorder stopped' })
  await writer.close()
  log(`stopped: ${writer.lines} lines written`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`record-market failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}

