/**
 * An APPROXIMATE recording rebuilt from MEXC's public trade history, for backtest-v3 (TOOL; public data only).
 *
 *   cd bot && node --import tsx tools/history-to-recording.ts [--hours 24] [--pairs XRPUSD1] [--order both|trades-first|book-first]
 *       [--thin-half-spread-bps 52] [--out data/market-history]
 *   → <out>/trades-first/<stamp>/ and <out>/book-first/<stamp>/ (one download, both orders); backtest one at a time:
 *     node --import tsx tools/backtest-v3.ts --data data/market-history/trades-first …
 *
 * MEXC serves only ~24 h of public trades, stamped to the whole second, and no order-book history at all. From those
 * trades this tool rebuilds, second by second:
 *   - the hedge and pricing legs' best bid/ask (XRPUSDT, USD1USDT, …): a sale sets the bid, a purchase the ask, one tick
 *     apart at most; their state at the end of each second;
 *   - the quoted pair's book: NOT knowable from trades (it trades inside its own spread); assumed to sit
 *     thin-half-spread-bps either side of fair (52 bps measured on XRPUSD1, 2026-12-09), so our quotes are always best;
 *   - the quoted pair's trades, as they are.
 * Within one second the order of events is unknown; --order picks the bound (default: both):
 *   trades-first (pessimistic, default): the second's trades on the quoted pair come first, priced against our quotes
 *     from the previous second; the second's move on XRPUSDT comes 10 ms later, before our hedge;
 *   book-first (optimistic): the move comes first, the trades 900 ms later, after the bot has re-quoted.
 * So it cannot show the ~50 ms races the strategy lives on (the sniper model stands in), and its fills depend on how
 * trades inside the quoted pair's spread are treated (backtest --min-deal-distance-bps). Use it for rough numbers; the
 * recorder (tools/record-market.ts) gives real ones.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { publicGet } from './maker-probe.js'
import { loadPairs } from './maker-probe-v2.js'
import { HEDGE_SYMBOL, loadHedgeSpec, parsePairs } from './maker-probe-v3.js'
import { HourlyGzWriter, sessionStamp, type RecLine, type SessionMeta } from './market-recording.js'

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export interface HistTrade {
  /** Exchange time, whole seconds in ms. */
  t: number
  price: number
  qty: number
  side: 'buy' | 'sell'
}

type Get = (p: string) => Promise<unknown>

/** All trades in [from, to] (ms, inclusive), oldest first. MEXC returns at most 1000 per request, newest first. */
export async function fetchTrades(
  get: Get,
  symbol: string,
  from: number,
  to: number,
  log: (m: string) => void = () => {},
): Promise<HistTrade[]> {
  const out: HistTrade[] = []
  const window = async (a: number, b: number): Promise<void> => {
    const raw = (await get(`/api/v3/aggTrades?symbol=${symbol}&startTime=${a}&endTime=${b}&limit=1000`)) as {
      p: string
      q: string
      T: number
      m: boolean
    }[]
    if (raw.length >= 1000 && b - a >= 2_000) {
      const m = a + Math.floor((b - a) / 2_000) * 1_000 // split on a whole second
      await window(a, m - 1)
      await window(m, b)
      return
    }
    if (raw.length >= 1000) log(`${symbol}: 1000+ trades within one second at ${new Date(a).toISOString()}; some are missing`)
    for (const x of [...raw].reverse())
      out.push({
        t: x.T,
        price: Number(x.p),
        qty: Number(x.q),
        side: x.m ? 'sell' : 'buy',
      })
  }
  const step = 15 * 60_000
  for (let a = from; a <= to; a += step) await window(a, Math.min(a + step - 1, to))
  return out
}

/** Best bid/ask from trades: a sale prints at the bid, a purchase at the ask; never crossed, at least one tick wide. */
export class TradeBook {
  bid: number | null = null
  ask: number | null = null
  constructor(private readonly tick: number) {}
  apply(t: HistTrade): void {
    if (t.side === 'sell') {
      this.bid = t.price
      if (this.ask === null || this.ask <= this.bid) this.ask = this.bid + this.tick
    } else {
      this.ask = t.price
      if (this.bid === null || this.bid >= this.ask) this.bid = this.ask - this.tick
    }
  }
  get ready(): boolean {
    return this.bid !== null && this.ask !== null
  }
}

export interface BuildSpec {
  from: number
  to: number
  order: 'trades-first' | 'book-first'
  thinHalfSpreadBps: number
  /** Book legs (hedge + pricing legs) with their tick size, and their trades. */
  legs: { symbol: string; tick: number; trades: HistTrade[] }[]
  /** Quoted pairs: symbol, pricing legs, tick decimals, trades. */
  pairs: {
    symbol: string
    baseLeg: string
    quoteLeg: string
    priceDecimals: number
    trades: HistTrade[]
  }[]
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d

/** The recording lines, second by second (see the header for the order within a second). */
export function* buildLines(s: BuildSpec): Generator<RecLine> {
  const books = new Map(s.legs.map((l) => [l.symbol, new TradeBook(l.tick)]))
  const cursor = new Map<string, number>()
  const upTo = (sym: string, trades: HistTrade[], t: number, f: (x: HistTrade) => void) => {
    let i = cursor.get(sym) ?? 0
    while (i < trades.length && trades[i]!.t <= t) f(trades[i++]!)
    cursor.set(sym, i)
  }
  const start = Math.floor(s.from / 1_000) * 1_000
  yield {
    k: 'c',
    r: start,
    src: 'mexc',
    up: true,
    reason: 'rebuilt from trade history',
  }
  for (let S = start; S <= s.to; S += 1_000) {
    const legsAt = S + (s.order === 'trades-first' ? 10 : 0)
    const dealsAt = S + (s.order === 'trades-first' ? 0 : 900)
    const legLines: RecLine[] = []
    const dealLines: RecLine[] = []
    // Legs: their state at the end of this second.
    for (const l of s.legs) {
      const b = books.get(l.symbol)!
      upTo(l.symbol, l.trades, S, (x) => b.apply(x))
      if (b.ready)
        legLines.push({
          k: 't',
          r: legsAt,
          src: 'mexc',
          sym: l.symbol,
          bid: b.bid!,
          ask: b.ask!,
          bq: 1e6,
          aq: 1e6,
          x: null,
        })
    }
    for (const p of s.pairs) {
      const a = books.get(p.baseLeg)
      const q = books.get(p.quoteLeg)
      let i = 0
      // 0.1 ms apart, so even a busy second's trades all come before its 10 ms price update.
      upTo(p.symbol, p.trades, S, (x) =>
        dealLines.push({
          k: 'd',
          r: dealsAt + 0.1 * i++,
          sym: p.symbol,
          time: x.t,
          price: x.price,
          qty: x.qty,
          side: x.side,
        }),
      )
      if (a?.ready && q?.ready) {
        const fair = (a.bid! + a.ask!) / 2 / ((q.bid! + q.ask!) / 2)
        const h = s.thinHalfSpreadBps / 1e4
        legLines.push({
          k: 't',
          r: legsAt + 1,
          src: 'mexc',
          sym: p.symbol,
          bid: round(fair * (1 - h), p.priceDecimals),
          ask: round(fair * (1 + h), p.priceDecimals),
          bq: 0,
          aq: 0,
          x: null,
        })
      }
    }
    const all = s.order === 'trades-first' ? [...dealLines, ...legLines] : [...legLines, ...dealLines]
    for (const l of all.sort((x, y) => x.r - y.r)) yield l
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      hours: { type: 'string' },
      pairs: { type: 'string' },
      order: { type: 'string' },
      'thin-half-spread-bps': { type: 'string' },
      out: { type: 'string' },
    },
  })
  const hours = values.hours ? Number(values.hours) : 24
  type Order = BuildSpec['order']
  const orders: Order[] | null =
    values.order === undefined || values.order === 'both'
      ? ['trades-first', 'book-first']
      : values.order === 'trades-first' || values.order === 'book-first'
        ? [values.order]
        : null
  if (!orders) throw new Error('--order must be both, trades-first or book-first')
  const half = values['thin-half-spread-bps'] ? Number(values['thin-half-spread-bps']) : 52
  const log = (m: string) => process.stderr.write(`${new Date().toISOString()} ${m}\n`)
  const get: Get = async (p) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await publicGet<unknown>(fetch, p)
        await new Promise((res) => setTimeout(res, 60)) // stay far below MEXC's public rate limit
        return r
      } catch (err) {
        if (attempt >= 5) throw err
        log(`retry ${attempt} after: ${String(err)}`)
        await new Promise((res) => setTimeout(res, 1_000 * attempt))
      }
    }
  }

  const pairs = await loadPairs(fetch, parsePairs(values.pairs ?? 'XRPUSD1'))
  const hedge = await loadHedgeSpec(fetch)
  const legSyms = [...new Set([HEDGE_SYMBOL, ...pairs.flatMap((p) => [p.baseLeg, p.quoteLeg])])]
  const info = await publicGet<{ symbols: Record<string, unknown>[] }>(fetch, `/api/v3/exchangeInfo?symbols=${legSyms.join(',')}`)
  const tickOf = (sym: string) => 10 ** -Number(info.symbols.find((x) => x.symbol === sym)?.quotePrecision ?? 4)

  const to = Math.floor(Date.now() / 1_000) * 1_000 - 60_000
  const from = to - hours * 3_600_000
  const fetchAll = async (sym: string) => {
    const t = await fetchTrades(get, sym, from, to, log)
    log(`${sym}: ${t.length} trades${t.length ? ` from ${new Date(t[0]!.t).toISOString()}` : ''}`)
    return t
  }
  const legs = []
  for (const sym of legSyms) legs.push({ symbol: sym, tick: tickOf(sym), trades: await fetchAll(sym) })
  const pairTrades = []
  for (const p of pairs)
    pairTrades.push({
      symbol: p.symbol,
      baseLeg: p.baseLeg,
      quoteLeg: p.quoteLeg,
      priceDecimals: p.priceDecimals,
      trades: await fetchAll(p.symbol),
    })
  // Start where every series has data (MEXC's history depth differs a little per symbol).
  const start = Math.max(from, ...[...legs, ...pairTrades].map((x) => x.trades[0]?.t ?? to))

  const root = path.resolve(BOT_ROOT, values.out ?? path.join('data', 'market-history'))
  for (const order of orders) {
    const dir = path.join(root, order, sessionStamp(start))
    mkdirSync(dir, { recursive: true })
    const meta: SessionMeta = {
      startedAt: new Date(start).toISOString(),
      pairs,
      hedge,
      feeds: [...legSyms.map((s) => `mexc trades→book ${s}`), ...pairs.map((p) => `mexc trades ${p.symbol}`)],
      heartbeatMs: 1_000,
      gitCommit: null,
      host: hostname(),
      approximation: `rebuilt from MEXC trade history: 1 s resolution, ${order} within a second, quoted pairs' book assumed ±${half} bps around fair`,
    }
    writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`)
    const w = new HourlyGzWriter(dir)
    for (const l of buildLines({
      from: start,
      to,
      order,
      thinHalfSpreadBps: half,
      legs,
      pairs: pairTrades,
    }))
      w.write(l)
    await w.close()
    log(`${w.lines} lines, ${((to - start) / 3_600_000).toFixed(1)} h → ${dir}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`history-to-recording failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
