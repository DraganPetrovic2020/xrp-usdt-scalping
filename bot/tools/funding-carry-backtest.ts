/**
 * Funding-carry backtest (ANALYSIS TOOL — public REST only, plain numbers, not a bot module).
 *
 *   pnpm --filter @xrp/bot funding-carry-backtest [--refresh]
 *
 * Strategy (delta-neutral): buy the coin on spot and short the same notional on the USDT perpetual; collect funding
 * (positive funding = longs pay shorts). Hold a coin only while its funding has stayed high; otherwise sit in cash.
 *
 * PRE-REGISTERED RULES (fixed before the full run; the sensitivity grid is reported, never used to pick):
 *   universe   MEXC USDT perpetuals (live, API-tradable) whose coin also has a live MEXC spot USDT pair, with 24h
 *              perp turnover ≥ $1M and spot turnover ≥ $200k today (survivorship bias: delisted coins are missing)
 *   signal     trailing 72 h sum of funding rates, annualised (only settlements at or before the decision hour)
 *   enter      signal ≥ 20 % APR, at most 5 positions, highest signal first, equal notional per slot
 *   exit       signal < 5 % APR
 *   leverage   2× on the short: capital per slot = notional × (1 + 1/2); idle slots earn nothing
 *   prices     hourly closes; spot leg = perpetual INDEX price (MEXC spot history is too short)
 *   costs      taker on both legs at entry and exit: listed spot taker fee, listed perp taker fee, plus half-spread
 *              = max(2 × today's half-spread, 2 bps) per leg per side
 *   liquidation short liquidated if the hourly perp high reaches entry × (1 + 1/L − maintenance margin); the spot leg
 *              is then sold at that hour's index close (no margin top-ups assumed)
 *
 * PRE-REGISTERED VERDICT — CONTINUE only if ALL hold, otherwise KILL:
 *   1. full-period net APR on total capital ≥ 8 %
 *   2. most recent 90 days net APR ≥ 8 %
 *   3. worst calendar month ≥ −2 % of capital
 *   4. full-period APR with the single most profitable coin removed ≥ 5 %
 *
 * Output: bot/data/funding-carry/<stamp>/summary.json (+ human table on stderr). Data cache: bot/data/funding-carry/cache.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const YEAR = 365 * DAY

/* ================= config ================= */

export interface CarryConfig {
  signalWindowH: number
  enterApr: number
  exitApr: number
  slots: number
  leverage: number
  minHalfSpread: number
  spreadMultiplier: number
}

export const PREREGISTERED: CarryConfig = {
  signalWindowH: 72,
  enterApr: 0.2,
  exitApr: 0.05,
  slots: 5,
  leverage: 2,
  minHalfSpread: 0.0002,
  spreadMultiplier: 2,
}

export const VERDICT_RULES = { minApr: 0.08, minRecentApr: 0.08, recentDays: 90, worstMonth: -0.02, minAprExBest: 0.05 }

export const UNIVERSE_RULES = { minPerpTurnoverUsd: 1_000_000, minSpotTurnoverUsd: 200_000 }

/* ================= data ================= */

export interface FundingEvent {
  /** Settlement time, ms. */
  t: number
  rate: number
}

export interface CoinSeries {
  symbol: string
  /** Sorted ascending by t. */
  funding: FundingEvent[]
  /** Hour-END timestamps (ms) of the hourly candles, ascending; arrays below are aligned with it. */
  hours: number[]
  perpClose: number[]
  perpHigh: number[]
  indexClose: number[]
  spotTakerFee: number
  perpTakerFee: number
  maintenanceMargin: number
  /** Today's half-spreads (fractions), before the multiplier/floor. */
  spotHalfSpread: number
  perpHalfSpread: number
}

interface Position {
  coin: number
  enteredAt: number
  spotEntry: number
  perpEntry: number
  /** Per unit notional. */
  funding: number
  fees: number
}

export interface Trade {
  symbol: string
  enteredAt: number
  exitedAt: number
  reason: 'signal' | 'liquidation' | 'delisted' | 'end'
  /** All per unit notional. */
  funding: number
  basis: number
  fees: number
  pnl: number
}

export interface SimResult {
  trades: Trade[]
  /** Daily equity (1 = starting capital), [time, equity]. */
  equity: [number, number][]
  start: number
  end: number
  /** Share of slot-hours with a position. */
  utilisation: number
}

/* ================= simulation (pure) ================= */

const halfSpread = (raw: number, cfg: CarryConfig) => Math.max(raw * cfg.spreadMultiplier, cfg.minHalfSpread)

/** Annualised trailing funding of `c` at time `t` (settlements in (t − window, t]); null without enough history. */
export function signalApr(c: CoinSeries, t: number, cfg: CarryConfig): number | null {
  const from = t - cfg.signalWindowH * HOUR
  if (!c.funding.length || c.funding[0]!.t > from) return null
  const pre = prefixSums(c)
  const sum = pre[countAtOrBefore(c.funding, t)]! - pre[countAtOrBefore(c.funding, from)]!
  return sum * (YEAR / (cfg.signalWindowH * HOUR))
}

const prefixCache = new WeakMap<FundingEvent[], number[]>()

/** pre[k] = sum of the first k funding rates. */
function prefixSums(c: CoinSeries): number[] {
  let pre = prefixCache.get(c.funding)
  if (!pre) {
    pre = [0]
    for (const e of c.funding) pre.push(pre.at(-1)! + e.rate)
    prefixCache.set(c.funding, pre)
  }
  return pre
}

/** Number of events with e.t ≤ t (events sorted ascending). */
function countAtOrBefore(ev: FundingEvent[], t: number): number {
  let lo = 0
  let hi = ev.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (ev[m]!.t <= t) lo = m + 1
    else hi = m
  }
  return lo
}

export interface SimOptions {
  /** Start trading (and the equity curve) here; earlier data only warms up the signal. */
  from?: number
  /** Close a held coin at its last known prices once it has had no candle for this many hours (forward test). */
  delistAfterH?: number
}

export function simulate(coins: CoinSeries[], cfg: CarryConfig, opts: SimOptions = {}): SimResult {
  const idx = coins.map((c) => new Map(c.hours.map((h, i) => [h, i])))
  const lastSeen = coins.map(() => -1)
  const computedStart = Math.max(Math.min(...coins.map((c) => c.hours[0] ?? Infinity)), Math.min(...coins.map((c) => (c.funding[0]?.t ?? Infinity) + cfg.signalWindowH * HOUR)))
  const start = opts.from !== undefined ? Math.max(computedStart, opts.from) : computedStart
  const end = Math.max(...coins.map((c) => c.hours.at(-1) ?? -Infinity))
  const notional = 1 / (cfg.slots * (1 + 1 / cfg.leverage))
  const open = new Map<number, Position>()
  const trades: Trade[] = []
  const equity: [number, number][] = []
  const fundingPtr = coins.map(() => 0)
  let realised = 0
  let slotHours = 0
  let usedHours = 0

  const close = (p: Position, t: number, spotPx: number, perpPx: number, reason: Trade['reason'], extraFee = 0) => {
    const c = coins[p.coin]!
    const spotExit = spotPx * (1 - halfSpread(c.spotHalfSpread, cfg))
    const perpExit = perpPx * (1 + halfSpread(c.perpHalfSpread, cfg))
    const basis = spotExit / p.spotEntry - 1 + (1 - perpExit / p.perpEntry)
    const fees = p.fees + c.spotTakerFee + c.perpTakerFee + extraFee
    const pnl = basis + p.funding - fees
    trades.push({ symbol: c.symbol, enteredAt: p.enteredAt, exitedAt: t, reason, funding: p.funding, basis, fees, pnl })
    realised += pnl * notional
    open.delete(p.coin)
  }

  for (let t = Math.ceil(start / HOUR) * HOUR; t <= end; t += HOUR) {
    // 1. funding settled in (t − 1h, t] goes to open shorts; advance every coin's pointer.
    coins.forEach((c, ci) => {
      while (fundingPtr[ci]! < c.funding.length && c.funding[fundingPtr[ci]!]!.t <= t) {
        const p = open.get(ci)
        if (p && c.funding[fundingPtr[ci]!]!.t > p.enteredAt) p.funding += c.funding[fundingPtr[ci]!]!.rate
        fundingPtr[ci]!++
      }
    })
    coins.forEach((_, ci) => {
      const i = idx[ci]!.get(t)
      if (i !== undefined) lastSeen[ci] = i
    })
    // 1b. delisted (forward test): no candle for too long -> close at the last known prices.
    if (opts.delistAfterH !== undefined) {
      for (const p of [...open.values()]) {
        const c = coins[p.coin]!
        const li = lastSeen[p.coin]!
        if (li >= 0 && t - c.hours[li]! >= opts.delistAfterH * HOUR) close(p, t, c.indexClose[li]!, c.perpClose[li]!, 'delisted')
      }
    }
    // 2. liquidations (hourly high through the short's liquidation price).
    for (const p of [...open.values()]) {
      const c = coins[p.coin]!
      const i = idx[p.coin]!.get(t)
      if (i === undefined) continue
      const liqPx = p.perpEntry * (1 + 1 / cfg.leverage - c.maintenanceMargin)
      if (c.perpHigh[i]! >= liqPx) close(p, t, c.indexClose[i]!, liqPx, 'liquidation', 1 / cfg.leverage - (liqPx / p.perpEntry - 1))
    }
    // 3. exits on a faded signal.
    for (const p of [...open.values()]) {
      const c = coins[p.coin]!
      const i = idx[p.coin]!.get(t)
      const s = signalApr(c, t, cfg)
      if (i !== undefined && s !== null && s < cfg.exitApr) close(p, t, c.indexClose[i]!, c.perpClose[i]!, 'signal')
    }
    // 4. entries: strongest signals first, into free slots.
    if (open.size < cfg.slots) {
      const cands: { ci: number; s: number; i: number }[] = []
      coins.forEach((c, ci) => {
        if (open.has(ci)) return
        const i = idx[ci]!.get(t)
        const s = signalApr(c, t, cfg)
        if (i !== undefined && s !== null && s >= cfg.enterApr) cands.push({ ci, s, i })
      })
      cands.sort((a, b) => b.s - a.s)
      for (const { ci, i } of cands.slice(0, cfg.slots - open.size)) {
        const c = coins[ci]!
        open.set(ci, {
          coin: ci,
          enteredAt: t,
          spotEntry: c.indexClose[i]! * (1 + halfSpread(c.spotHalfSpread, cfg)),
          perpEntry: c.perpClose[i]! * (1 - halfSpread(c.perpHalfSpread, cfg)),
          funding: 0,
          fees: c.spotTakerFee + c.perpTakerFee,
        })
      }
    }
    slotHours += cfg.slots
    usedHours += open.size
    // 5. daily mark-to-market (exit costs not deducted until the exit).
    if (t % DAY === 0) {
      let unreal = 0
      for (const p of open.values()) {
        const c = coins[p.coin]!
        const i = idx[p.coin]!.get(t)
        if (i === undefined) continue
        unreal += (c.indexClose[i]! / p.spotEntry - 1 + (1 - c.perpClose[i]! / p.perpEntry) + p.funding - p.fees) * notional
      }
      equity.push([t, 1 + realised + unreal])
    }
  }
  for (const p of [...open.values()]) {
    const c = coins[p.coin]!
    const i = c.hours.length - 1
    close(p, end, c.indexClose[i]!, c.perpClose[i]!, 'end')
  }
  equity.push([end, 1 + realised])
  return { trades, equity, start, end, utilisation: slotHours ? usedHours / slotHours : 0 }
}

/* ================= metrics and verdict ================= */

export interface Metrics {
  days: number
  totalReturn: number
  apr: number
  recentApr: number
  worstMonth: number
  maxDrawdown: number
  months: { month: string; ret: number }[]
  trades: number
  liquidations: number
  avgHoldDays: number
  fundingPerNotional: number
  basisPerNotional: number
  feesPerNotional: number
  utilisation: number
  byCoin: { symbol: string; trades: number; pnlCapital: number }[]
}

export function metrics(r: SimResult, cfg: CarryConfig, recentDays = VERDICT_RULES.recentDays): Metrics {
  const eq = r.equity
  const last = eq.at(-1)?.[1] ?? 1
  const days = (r.end - r.start) / DAY
  const valueAt = (t: number) => {
    let v = 1
    for (const [et, e] of eq) {
      if (et > t) break
      v = e
    }
    return v
  }
  const recentFrom = r.end - recentDays * DAY
  const recentStart = valueAt(recentFrom)
  const months = new Map<string, { first: number; last: number }>()
  let prev = 1
  for (const [t, e] of eq) {
    const m = new Date(t).toISOString().slice(0, 7)
    const x = months.get(m)
    if (!x) months.set(m, { first: prev, last: e })
    else x.last = e
    prev = e
  }
  const monthList = [...months].map(([month, x]) => ({ month, ret: x.last / x.first - 1 }))
  let peak = 1
  let mdd = 0
  for (const [, e] of eq) {
    peak = Math.max(peak, e)
    mdd = Math.min(mdd, e / peak - 1)
  }
  const notional = 1 / (cfg.slots * (1 + 1 / cfg.leverage))
  const byCoin = new Map<string, { trades: number; pnlCapital: number }>()
  for (const t of r.trades) {
    const x = byCoin.get(t.symbol) ?? { trades: 0, pnlCapital: 0 }
    x.trades++
    x.pnlCapital += t.pnl * notional
    byCoin.set(t.symbol, x)
  }
  const sum = (f: (t: Trade) => number) => r.trades.reduce((s, t) => s + f(t), 0)
  return {
    days,
    totalReturn: last - 1,
    apr: days > 0 ? (last - 1) * (365 / days) : 0,
    recentApr: recentStart > 0 ? (last / recentStart - 1) * (365 / Math.min(recentDays, days)) : 0,
    worstMonth: monthList.length ? Math.min(...monthList.map((m) => m.ret)) : 0,
    maxDrawdown: mdd,
    months: monthList,
    trades: r.trades.length,
    liquidations: r.trades.filter((t) => t.reason === 'liquidation').length,
    avgHoldDays: r.trades.length ? sum((t) => t.exitedAt - t.enteredAt) / r.trades.length / DAY : 0,
    fundingPerNotional: sum((t) => t.funding),
    basisPerNotional: sum((t) => t.basis),
    feesPerNotional: sum((t) => t.fees),
    utilisation: r.utilisation,
    byCoin: [...byCoin].map(([symbol, x]) => ({ symbol, ...x })).sort((a, b) => b.pnlCapital - a.pnlCapital),
  }
}

export function verdict(m: Metrics, aprExBest: number): { pass: boolean; reasons: string[] } {
  const v = VERDICT_RULES
  const reasons: string[] = []
  if (m.apr < v.minApr) reasons.push(`APR ${(m.apr * 100).toFixed(1)} % < ${v.minApr * 100} %`)
  if (m.recentApr < v.minRecentApr) reasons.push(`last ${v.recentDays} d APR ${(m.recentApr * 100).toFixed(1)} % < ${v.minRecentApr * 100} %`)
  if (m.worstMonth < v.worstMonth) reasons.push(`worst month ${(m.worstMonth * 100).toFixed(2)} % < ${v.worstMonth * 100} %`)
  if (aprExBest < v.minAprExBest) reasons.push(`APR without the best coin ${(aprExBest * 100).toFixed(1)} % < ${v.minAprExBest * 100} %`)
  return { pass: reasons.length === 0, reasons }
}

/* ================= fetching (CLI) ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = path.join(BOT_ROOT, 'data', 'funding-carry', 'cache')
const SPOT = 'https://api.mexc.com'
const FUT = 'https://contract.mexc.com'

export async function getJson<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const j = (await res.json()) as T
      await new Promise((r) => setTimeout(r, 150)) // stay well under the public rate limits
      return j
    } catch (err) {
      if (attempt >= 4) throw new Error(`GET ${url}: ${String(err)}`)
      await new Promise((r) => setTimeout(r, 1_000 * attempt))
    }
  }
}

interface ContractDetail {
  symbol: string
  baseCoin: string
  settleCoin: string
  futureType: number
  state: number
  apiAllowed: boolean
  takerFeeRate: number
  maintenanceMarginRate: number
}

export interface UniverseEntry {
  symbol: string
  spotSymbol: string
  spotTakerFee: number
  perpTakerFee: number
  maintenanceMargin: number
  spotHalfSpread: number
  perpHalfSpread: number
}

export async function loadUniverse(log: (m: string) => void): Promise<UniverseEntry[]> {
  const details = (await getJson<{ data: ContractDetail[] }>(`${FUT}/api/v1/contract/detail`)).data
  const tickers = (await getJson<{ data: { symbol: string; amount24: number; bid1: number; ask1: number }[] }>(`${FUT}/api/v1/contract/ticker`)).data
  const info = (await getJson<{ symbols: Record<string, unknown>[] }>(`${SPOT}/api/v3/exchangeInfo`)).symbols
  const spot24 = await getJson<{ symbol: string; quoteVolume: string }[]>(`${SPOT}/api/v3/ticker/24hr`)
  const book = await getJson<{ symbol: string; bidPrice: string; askPrice: string }[]>(`${SPOT}/api/v3/ticker/bookTicker`)
  const tk = new Map(tickers.map((t) => [t.symbol, t]))
  const sInfo = new Map(info.map((s) => [String(s.symbol), s]))
  const sVol = new Map(spot24.map((s) => [s.symbol, Number(s.quoteVolume)]))
  const sBook = new Map(book.map((b) => [b.symbol, b]))
  const out: UniverseEntry[] = []
  for (const c of details) {
    if (c.settleCoin !== 'USDT' || c.futureType !== 1 || c.state !== 0 || !c.apiAllowed || !c.symbol.endsWith('_USDT')) continue
    const t = tk.get(c.symbol)
    const spotSymbol = `${c.baseCoin}USDT`
    const s = sInfo.get(spotSymbol)
    const b = sBook.get(spotSymbol)
    if (!t || !s || !b || s.status !== '1' || s.isSpotTradingAllowed !== true) continue
    if (t.amount24 < UNIVERSE_RULES.minPerpTurnoverUsd || (sVol.get(spotSymbol) ?? 0) < UNIVERSE_RULES.minSpotTurnoverUsd) continue
    const bid = Number(b.bidPrice)
    const ask = Number(b.askPrice)
    if (!(bid > 0 && ask > bid && t.bid1 > 0 && t.ask1 > t.bid1)) continue
    out.push({
      symbol: c.symbol,
      spotSymbol,
      perpTakerFee: c.takerFeeRate,
      maintenanceMargin: c.maintenanceMarginRate,
      spotTakerFee: Number(s.takerCommission ?? 0.0005),
      spotHalfSpread: (ask - bid) / (ask + bid),
      perpHalfSpread: (t.ask1 - t.bid1) / (t.ask1 + t.bid1),
    })
  }
  log(`universe: ${out.length} coins with a live perp (≥ $${UNIVERSE_RULES.minPerpTurnoverUsd / 1e6}M/24h) and spot pair (≥ $${UNIVERSE_RULES.minSpotTurnoverUsd / 1e3}k/24h)`)
  return out
}

/** Newest first, page by page; stops once a page reaches back to `stopAt` (incremental) or the history ends. */
export async function fetchFunding(symbol: string, stopAt = Number.NEGATIVE_INFINITY): Promise<FundingEvent[]> {
  const all: FundingEvent[] = []
  for (let page = 1; ; page++) {
    const d = (await getJson<{ data: { totalPage: number; resultList: { fundingRate: number; settleTime: number }[] } }>(`${FUT}/api/v1/contract/funding_rate/history?symbol=${symbol}&page_num=${page}&page_size=1000`)).data
    for (const r of d.resultList) all.push({ t: r.settleTime, rate: Number(r.fundingRate) })
    if (page >= d.totalPage || !d.resultList.length) break
    if (Math.min(...d.resultList.map((r) => r.settleTime)) <= stopAt) break
  }
  return all.sort((a, b) => a.t - b.t)
}

async function fetchKlines(kind: 'perp' | 'index', symbol: string, fromMs: number, toMs: number) {
  const out = new Map<number, { close: number; high: number }>()
  const base = kind === 'perp' ? `${FUT}/api/v1/contract/kline/${symbol}` : `${FUT}/api/v1/contract/kline/index_price/${symbol}`
  for (let s = Math.floor(fromMs / 1000); s < toMs / 1000; s += 2000 * 3600) {
    const d = (await getJson<{ data: { time: number[]; close: number[]; high: number[] } }>(`${base}?interval=Min60&start=${s}&end=${s + 2000 * 3600}`)).data
    d.time.forEach((t, i) => out.set(t * 1000 + HOUR, { close: d.close[i]!, high: d.high[i]! })) // keyed by hour END
  }
  return out
}

/** Cached raw history of one perpetual: funding settlements, perp [hourEnd, close, high], index [hourEnd, close]. */
export interface RawCoin {
  funding: FundingEvent[]
  perp: [number, number, number][]
  index: [number, number][]
}

/** Merge two raw histories; `b` wins where both have the same timestamp (the newer download). */
export function mergeRaw(a: RawCoin, b: RawCoin): RawCoin {
  const f = new Map(a.funding.map((e) => [e.t, e]))
  for (const e of b.funding) f.set(e.t, e)
  const p = new Map(a.perp.map((x) => [x[0], x]))
  for (const x of b.perp) p.set(x[0], x)
  const i = new Map(a.index.map((x) => [x[0], x]))
  for (const x of b.index) i.set(x[0], x)
  return {
    funding: [...f.values()].sort((x, y) => x.t - y.t),
    perp: [...p.values()].sort((x, y) => x[0] - y[0]),
    index: [...i.values()].sort((x, y) => x[0] - y[0]),
  }
}

/**
 * Cached history for `symbol`: 'cached' uses the cache as is, 'full' downloads everything, 'incremental' downloads
 * the newest funding page and the candles since the last cached hour (re-fetching the last 3 h, which may have been
 * incomplete) and merges them in.
 */
export async function coinHistory(symbol: string, mode: 'cached' | 'full' | 'incremental'): Promise<RawCoin | null> {
  const file = path.join(CACHE, `${symbol}.json`)
  const cached: RawCoin | null = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as RawCoin) : null
  if (cached && mode === 'cached') return cached
  let raw: RawCoin
  if (!cached || mode === 'full') {
    const funding = await fetchFunding(symbol)
    if (funding.length < 10) return null
    const perp = await fetchKlines('perp', symbol, funding[0]!.t, Date.now())
    const index = await fetchKlines('index', symbol, funding[0]!.t, Date.now())
    raw = { funding, perp: [...perp].map(([t, x]) => [t, x.close, x.high]), index: [...index].map(([t, x]) => [t, x.close]) }
  } else {
    const since = Math.max(cached.perp.at(-1)?.[0] ?? 0, 0) - 4 * HOUR
    const funding = await fetchFunding(symbol, cached.funding.at(-1)?.t ?? Number.NEGATIVE_INFINITY)
    const perp = await fetchKlines('perp', symbol, since, Date.now())
    const index = await fetchKlines('index', symbol, since, Date.now())
    raw = mergeRaw(cached, { funding, perp: [...perp].map(([t, x]) => [t, x.close, x.high]), index: [...index].map(([t, x]) => [t, x.close]) })
  }
  mkdirSync(CACHE, { recursive: true })
  writeFileSync(file, JSON.stringify(raw))
  return raw
}

/** Join perp and index candles hour by hour and attach the coin's cost parameters. */
export function toSeries(u: UniverseEntry, raw: RawCoin): CoinSeries {
  const index = new Map(raw.index)
  const hours: number[] = []
  const perpClose: number[] = []
  const perpHigh: number[] = []
  const indexClose: number[] = []
  for (const [t, close, high] of [...raw.perp].sort((a, b) => a[0] - b[0])) {
    const ix = index.get(t)
    if (ix === undefined || !(close > 0) || !(ix > 0)) continue
    hours.push(t)
    perpClose.push(close)
    perpHigh.push(high)
    indexClose.push(ix)
  }
  return {
    symbol: u.symbol,
    funding: raw.funding,
    hours,
    perpClose,
    perpHigh,
    indexClose,
    spotTakerFee: u.spotTakerFee,
    perpTakerFee: u.perpTakerFee,
    maintenanceMargin: u.maintenanceMargin,
    spotHalfSpread: u.spotHalfSpread,
    perpHalfSpread: u.perpHalfSpread,
  }
}

const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)} %`

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { refresh: { type: 'boolean' } } })
  const log = (m: string) => process.stderr.write(`${m}\n`)
  mkdirSync(CACHE, { recursive: true })
  const universe = await loadUniverse(log)
  const coins: CoinSeries[] = []
  for (const [n, u] of universe.entries()) {
    try {
      const raw = await coinHistory(u.symbol, values.refresh === true ? 'full' : 'cached')
      const c = raw && toSeries(u, raw)
      if (c && c.hours.length >= 24 * 7) coins.push(c)
    } catch (err) {
      log(`skip ${u.symbol}: ${String(err)}`)
    }
    if ((n + 1) % 20 === 0) log(`loaded ${n + 1}/${universe.length}`)
  }
  log(`coins with usable history: ${coins.length}`)

  const run = (cfg: CarryConfig, cs = coins) => {
    const r = simulate(cs, cfg)
    return { r, m: metrics(r, cfg) }
  }
  const main = run(PREREGISTERED)
  const best = main.m.byCoin[0]?.symbol
  const exBest = best ? run(PREREGISTERED, coins.filter((c) => c.symbol !== best)).m : main.m
  const v = verdict(main.m, exBest.apr)

  const grid: Record<string, unknown>[] = []
  for (const enterApr of [0.1, 0.2, 0.4])
    for (const exitApr of [0, 0.05, 0.1])
      for (const slots of [3, 5, 10]) {
        if (exitApr >= enterApr) continue
        const g = run({ ...PREREGISTERED, enterApr, exitApr, slots }).m
        grid.push({ enterApr, exitApr, slots, apr: g.apr, recentApr: g.recentApr, worstMonth: g.worstMonth, maxDrawdown: g.maxDrawdown, trades: g.trades, liquidations: g.liquidations })
      }

  const m = main.m
  log('')
  log(`period ${new Date(main.r.start).toISOString().slice(0, 10)} → ${new Date(main.r.end).toISOString().slice(0, 10)} (${m.days.toFixed(0)} days), ${coins.length} coins`)
  log(`net APR on capital ${pct(m.apr)} | last 90 d ${pct(m.recentApr)} | worst month ${pct(m.worstMonth, 2)} | max drawdown ${pct(m.maxDrawdown, 2)}`)
  log(`trades ${m.trades} (liquidations ${m.liquidations}), avg hold ${m.avgHoldDays.toFixed(1)} d, slots used ${pct(m.utilisation)}`)
  log(`per unit notional: funding ${pct(m.fundingPerNotional, 2)}, basis ${pct(m.basisPerNotional, 2)}, fees+spread ${pct(-m.feesPerNotional, 2)}`)
  log(`without best coin (${best}): APR ${pct(exBest.apr)}`)
  log(`monthly: ${m.months.map((x) => `${x.month} ${pct(x.ret, 2)}`).join(' | ')}`)
  log(`VERDICT: ${v.pass ? 'CONTINUE: all pre-registered thresholds met' : `KILL: ${v.reasons.join('; ')}`}`)

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const dir = path.join(BOT_ROOT, 'data', 'funding-carry', stamp)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'summary.json'),
    `${JSON.stringify({ config: PREREGISTERED, verdictRules: VERDICT_RULES, universeRules: UNIVERSE_RULES, coins: coins.length, metrics: m, bestCoin: best, aprExBest: exBest.apr, verdict: v, grid, trades: main.r.trades }, null, 2)}\n`,
  )
  log(`→ ${dir}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`funding-carry-backtest failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
