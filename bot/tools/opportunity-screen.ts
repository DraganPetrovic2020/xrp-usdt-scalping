/**
 * Opportunity screen (ANALYSIS TOOL — public market data only: no keys, no orders; plain numbers).
 *
 *   cd bot && node --import tsx tools/opportunity-screen.ts [--minutes 120]
 *
 * Two questions, measured on live 10 ms data for XRP pairs quoted in other currencies, all hedgeable on XRPUSDT:
 *
 * A. SNIPING — become the fast trader. How often is a thin pair's best bid ABOVE fair value (we could sell to it and buy
 *    back on XRPUSDT) or its best ask BELOW fair (buy it, sell on XRPUSDT), by at least X bps NET of the pair's taker fee
 *    and the hedge's half-spread? How long does each such mispricing last (we need ~150-300 ms to act) and how many
 *    dollars sit at that price?
 *
 * B. NEW PAIRS for the maker — XRPEUR and XRPBRL next to XRPUSD1 / XRPUSDC. Trades per hour, share of time the market
 *    spread is >= 8 bps, and what a quote m bps from fair would have earned: every public trade at or through
 *    fair·(1 ∓ m) counts as a fill at our price (optimistic: we are assumed first in the queue), marked to fair value
 *    1 s and 5 s later, minus the hedge's half-spread.
 *
 * PRE-REGISTERED DECISION RULES (fixed before running):
 *   A is worth building only if, for some pair, mispricings of >= 5 bps net that last >= 300 ms happen >= 2 times per
 *     hour with >= $2 available at that price.
 *   A pair is worth adding to the maker only if, at m = 10 bps, it has >= 2 estimated fills per hour with a mean result
 *     >= +2 bps at the 5-s mark, and its spread is >= 8 bps at least half of the time.
 *   Listed taker fees are used for A (an account can pay less — run fee-check before acting on a pass).
 *
 * Output: bot/data/screens/<UTC stamp>/report.json + a table on stdout.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { MexcWsClient, mexcBookTickerChannel, mexcDealsChannel } from '../src/exchange/mexc-spot/ws-client.js'

export const HEDGE = 'XRPUSDT'
export const SNIPE_THRESHOLDS_BPS = [2, 5, 10]
export const REACTION_MS = [150, 300]
export const MAKER_MARGINS_BPS = [3, 10]
export const MARKOUTS_MS = [1_000, 5_000]
export const RULES = { snipeMinNetBps: 5, snipeMinMs: 300, snipeMinPerHour: 2, snipeMinUsd: 2, makerMarginBps: 10, makerMinFillsPerHour: 2, makerMinMeanBps: 2, minSpreadBps: 8, minWideShare: 0.5 }

export interface PairDef {
  symbol: string
  /** Pricing leg: the quote currency's price in USDT is mid(leg). */
  leg: string
  takerFeeBps: number
}

/** The screened pairs (listed taker fees, 2026-10-13 scan). */
export const DEFAULT_PAIRS: PairDef[] = [
  { symbol: 'XRPUSD1', leg: 'USD1USDT', takerFeeBps: 0 }, // listed 1 bps, this account pays 0 (fee-check)
  { symbol: 'XRPUSDC', leg: 'USDCUSDT', takerFeeBps: 0 },
  { symbol: 'XRPEUR', leg: 'EURUSDT', takerFeeBps: 0 },
  { symbol: 'XRPBRL', leg: 'BRLUSDT', takerFeeBps: 5 },
]

interface Top {
  bid: number
  ask: number
  bidQty: number
  askQty: number
}

interface Episode {
  start: number
  maxNetBps: number
  usd: number
}

interface PairStats {
  trades: number
  usd: number
  /** ms with the market spread >= RULES.minSpreadBps, and ms observed. */
  wideMs: number
  seenMs: number
  spreads: number[]
  /** side → threshold → finished episodes as [durationMs, maxNetBps, usd]. */
  snipes: Record<'sell' | 'buy', Record<number, [number, number, number][]>>
  /** margin → markout → results in bps. */
  maker: Record<number, Record<number, number[]>>
}

const mid = (x: Top) => (x.bid + x.ask) / 2

export class Screen {
  private readonly tops = new Map<string, Top>()
  private readonly stats = new Map<string, PairStats>()
  private readonly open = new Map<string, Episode>()
  private readonly pending: { due: number; pair: string; side: 'buy' | 'sell'; price: number; m: number; markout: number; hedgeHalfBps: number }[] = []
  private lastSpreadAt = new Map<string, { t: number; wide: boolean }>()
  readonly startedAt: number

  constructor(
    readonly pairs: PairDef[],
    now: number,
  ) {
    this.startedAt = now
    for (const p of pairs)
      this.stats.set(p.symbol, {
        trades: 0,
        usd: 0,
        wideMs: 0,
        seenMs: 0,
        spreads: [],
        snipes: { sell: Object.fromEntries(SNIPE_THRESHOLDS_BPS.map((x) => [x, []])), buy: Object.fromEntries(SNIPE_THRESHOLDS_BPS.map((x) => [x, []])) },
        maker: Object.fromEntries(MAKER_MARGINS_BPS.map((m) => [m, Object.fromEntries(MARKOUTS_MS.map((k) => [k, []]))])),
      })
  }

  fair(p: PairDef): number | null {
    const h = this.tops.get(HEDGE)
    const l = this.tops.get(p.leg)
    return h && l ? mid(h) / mid(l) : null
  }

  private hedgeHalfBps(): number | null {
    const h = this.tops.get(HEDGE)
    return h ? ((h.ask - h.bid) / 2 / mid(h)) * 1e4 : null
  }

  onTop(symbol: string, top: Top, t: number): void {
    if (!(top.bid > 0 && top.ask > top.bid)) return
    this.tops.set(symbol, top)
    for (const p of this.pairs) if (symbol === HEDGE || symbol === p.symbol || symbol === p.leg) this.evaluate(p, t)
    this.settle(t)
  }

  onDeal(symbol: string, d: { price: number; qty: number; side: 'buy' | 'sell' }, t: number): void {
    const p = this.pairs.find((x) => x.symbol === symbol)
    const st = p && this.stats.get(symbol)
    if (!p || !st) return
    const leg = this.tops.get(p.leg)
    st.trades++
    st.usd += d.price * d.qty * (leg ? mid(leg) : 1)
    const fair = this.fair(p)
    const half = this.hedgeHalfBps()
    if (fair === null || half === null) return
    for (const m of MAKER_MARGINS_BPS) {
      // An aggressive SELL at or below our bid at fair·(1−m) would have filled our bid (we BUY), and vice versa.
      const ourBid = fair * (1 - m / 1e4)
      const ourAsk = fair * (1 + m / 1e4)
      if (d.side === 'sell' && d.price <= ourBid) for (const k of MARKOUTS_MS) this.pending.push({ due: t + k, pair: symbol, side: 'buy', price: ourBid, m, markout: k, hedgeHalfBps: half })
      if (d.side === 'buy' && d.price >= ourAsk) for (const k of MARKOUTS_MS) this.pending.push({ due: t + k, pair: symbol, side: 'sell', price: ourAsk, m, markout: k, hedgeHalfBps: half })
    }
  }

  /** Mark pending maker fills to fair value once their markout time has come. */
  private settle(t: number): void {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const x = this.pending[i]!
      if (t < x.due) continue
      this.pending.splice(i, 1)
      const p = this.pairs.find((q) => q.symbol === x.pair)!
      const fair = this.fair(p)
      if (fair === null) continue
      const bps = (x.side === 'buy' ? fair / x.price - 1 : x.price / fair - 1) * 1e4 - x.hedgeHalfBps
      this.stats.get(x.pair)!.maker[x.m]![x.markout]!.push(bps)
    }
  }

  private evaluate(p: PairDef, t: number): void {
    const top = this.tops.get(p.symbol)
    const fair = this.fair(p)
    const half = this.hedgeHalfBps()
    const st = this.stats.get(p.symbol)!
    if (!top || fair === null || half === null) return
    // Spread bookkeeping (time-weighted).
    const spreadBps = ((top.ask - top.bid) / mid(top)) * 1e4
    const prev = this.lastSpreadAt.get(p.symbol)
    if (prev) {
      st.seenMs += t - prev.t
      if (prev.wide) st.wideMs += t - prev.t
    }
    this.lastSpreadAt.set(p.symbol, { t, wide: spreadBps >= RULES.minSpreadBps })
    if (st.spreads.length < 200_000) st.spreads.push(spreadBps)
    // Sniping: net edge of selling to the best bid / buying the best ask, hedged on XRPUSDT, after the taker fee.
    const legUsd = mid(this.tops.get(p.leg)!)
    const sides: ['sell' | 'buy', number, number][] = [
      ['sell', (top.bid / fair - 1) * 1e4 - half - p.takerFeeBps, top.bid * top.bidQty * legUsd],
      ['buy', (1 - top.ask / fair) * 1e4 - half - p.takerFeeBps, top.ask * top.askQty * legUsd],
    ]
    for (const [side, net, usd] of sides)
      for (const x of SNIPE_THRESHOLDS_BPS) {
        const key = `${p.symbol}|${side}|${x}`
        const ep = this.open.get(key)
        if (net >= x) {
          if (ep) {
            ep.maxNetBps = Math.max(ep.maxNetBps, net)
            ep.usd = Math.max(ep.usd, usd)
          } else this.open.set(key, { start: t, maxNetBps: net, usd })
        } else if (ep) {
          st.snipes[side][x]!.push([t - ep.start, ep.maxNetBps, ep.usd])
          this.open.delete(key)
        }
      }
  }

  report(t: number) {
    const hours = Math.max((t - this.startedAt) / 3_600_000, 1e-9)
    const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1]! : null)
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
    const pairs = this.pairs.map((p) => {
      const st = this.stats.get(p.symbol)!
      const snipes = Object.fromEntries(
        SNIPE_THRESHOLDS_BPS.map((x) => {
          const all = [...st.snipes.sell[x]!, ...st.snipes.buy[x]!]
          return [
            `${x}bps`,
            {
              perHour: all.length / hours,
              ...Object.fromEntries(REACTION_MS.map((r) => [`lasting${r}msPerHour`, all.filter(([d, , usd]) => d >= r && usd >= RULES.snipeMinUsd).length / hours])),
              medianMs: median(all.map(([d]) => d)),
              medianUsd: median(all.map(([, , u]) => u)),
            },
          ]
        }),
      )
      const maker = Object.fromEntries(
        MAKER_MARGINS_BPS.map((m) => [
          `${m}bps`,
          {
            fillsPerHour: st.maker[m]![MARKOUTS_MS[0]!]!.length / hours,
            ...Object.fromEntries(MARKOUTS_MS.map((k) => [`mean${k / 1000}s`, mean(st.maker[m]![k]!)])),
          },
        ]),
      )
      return {
        symbol: p.symbol,
        takerFeeBps: p.takerFeeBps,
        tradesPerHour: st.trades / hours,
        usdPerHour: st.usd / hours,
        medianSpreadBps: median(st.spreads),
        wideShare: st.seenMs ? st.wideMs / st.seenMs : null,
        snipes,
        maker,
      }
    })
    const verdicts = pairs.map((x) => {
      const s = x.snipes[`${RULES.snipeMinNetBps}bps`] as Record<string, number | null>
      const m = x.maker[`${RULES.makerMarginBps}bps`] as Record<string, number | null>
      const snipeOk = (s[`lasting${RULES.snipeMinMs}msPerHour`] ?? 0) >= RULES.snipeMinPerHour
      const makerOk = (m.fillsPerHour ?? 0) >= RULES.makerMinFillsPerHour && (m.mean5s ?? -Infinity) >= RULES.makerMinMeanBps && (x.wideShare ?? 0) >= RULES.minWideShare
      return { symbol: x.symbol, sniping: snipeOk ? 'PASS' : 'FAIL', maker: makerOk ? 'PASS' : 'FAIL' }
    })
    return { startedAt: new Date(this.startedAt).toISOString(), hours, rules: RULES, pairs, verdicts }
  }
}

/* ================= CLI ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const f1 = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(1) : '—')

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { minutes: { type: 'string' } } })
  const minutes = values.minutes ? Number(values.minutes) : 120
  const pairs = DEFAULT_PAIRS
  const screen = new Screen(pairs, Date.now())
  const symbols = [...new Set([HEDGE, ...pairs.flatMap((p) => [p.symbol, p.leg])])]
  const channels = [...symbols.map((s) => mexcBookTickerChannel(s, '10ms')), ...pairs.map((p) => mexcDealsChannel(p.symbol, '10ms'))]
  const log = (m: string) => process.stderr.write(`${new Date().toISOString()} ${m}\n`)
  const quiet = { debug() {}, info() {}, warn: (o: object, m?: string) => log(`WARN ${m ?? ''} ${JSON.stringify(o)}`), error: (o: object, m?: string) => log(`ERROR ${m ?? ''} ${JSON.stringify(o)}`) }
  const ws = new MexcWsClient({ url: 'wss://wbs-api.mexc.com/ws', channels, pingIntervalMs: 20_000, pongTimeoutMs: 10_000, rotateAfterMs: (23 * 60 + 50) * 60_000, backoffBaseMs: 1_000, backoffMaxMs: 30_000, log: quiet })
  ws.onPush((push) => {
    const sym = push.symbol ?? push.channel.split('@').at(-1) ?? ''
    const t = Date.now()
    if (push.body.kind === 'aggreBookTicker')
      screen.onTop(sym, { bid: push.body.bidPrice.toNumber(), ask: push.body.askPrice.toNumber(), bidQty: push.body.bidQty.toNumber(), askQty: push.body.askQty.toNumber() }, t)
    else if (push.body.kind === 'aggreDeals') for (const d of push.body.deals) screen.onDeal(sym, { price: d.price.toNumber(), qty: d.qty.toNumber(), side: d.side }, t)
  })
  ws.onConnState((s, reason) => log(`market ws ${s}${reason ? ` (${reason})` : ''}`))
  log(`opportunity screen: ${pairs.map((p) => p.symbol).join(', ')} vs ${HEDGE}, ${minutes} min (public data only)`)
  ws.start()
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const dir = path.join(BOT_ROOT, 'data', 'screens', stamp)
  mkdirSync(dir, { recursive: true })
  const write = () => writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(screen.report(Date.now()), null, 2)}\n`)
  const timer = setInterval(() => {
    write()
    log(`progress: ${Math.round((Date.now() - screen.startedAt) / 60_000)}/${minutes} min — interim report written`)
  }, 10 * 60_000)
  let stopping = false
  const finish = () => {
    if (stopping) return
    stopping = true
    clearInterval(timer)
    ws.stop()
    const r = screen.report(Date.now())
    writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(r, null, 2)}\n`)
    console.log(`\n${r.hours.toFixed(2)} h screened → ${dir}\n`)
    console.log('pair      trades/h   $/h      spread med  >=8bps   snipe>=5bps net: /h  >=300ms&$2 /h   maker@10bps fills/h  mean 1s  mean 5s   verdict A / maker')
    for (const x of r.pairs) {
      const s = x.snipes['5bps'] as Record<string, number | null>
      const m = x.maker['10bps'] as Record<string, number | null>
      const v = r.verdicts.find((y) => y.symbol === x.symbol)!
      console.log(
        `${x.symbol.padEnd(9)} ${f1(x.tradesPerHour).padStart(8)} ${f1(x.usdPerHour).padStart(9)} ${f1(x.medianSpreadBps).padStart(10)} ${((x.wideShare ?? 0) * 100).toFixed(0).padStart(6)}%   ${f1(s.perHour).padStart(14)} ${f1(s.lasting300msPerHour).padStart(14)}   ${f1(m.fillsPerHour).padStart(18)} ${f1(m.mean1s).padStart(8)} ${f1(m.mean5s).padStart(8)}   ${v.sniping} / ${v.maker}`,
      )
    }
    process.exit(0)
  }
  setTimeout(finish, minutes * 60_000)
  process.on('SIGINT', finish)
  process.on('SIGTERM', finish)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`opportunity-screen failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
