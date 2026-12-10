/**
 * Backtest of maker-probe-v3 on recorded market data (ANALYSIS TOOL — plain numbers; places no orders).
 *
 *   cd bot && node --import tsx tools/backtest-v3.ts --data data/market [--from 2026-12-10T13:00Z] [--to …]
 *       [the probe's settings: --order-usd 5 --pairs XRPUSD1 --margin-bps 10 --cancel-edge-bps 5 --min-spread-bps 8
 *        --guard --early-warning --leader binance-spot --quiet-hourly --no-rebalance]
 *       [--sweep "marginBps=8,10,12;leaderGuardBps=0,2;sim.orderLatencyMs=40,90"]   every combination, one replay
 *       [--live-run data/probes-v3/<run>]   validation: replay a live run's hours with its settings (see below)
 *       [--latency-ms 40] [--ack-ms 40] [--fill-report-ms 15] [--rest-ms 40] [--data-delay-ms 5]
 *       [--sniper on|off] [--sniper-edge-bps 1] [--sniper-ms 5] [--sniper-prob 1] [--seed 1] [--min-deal-distance-bps 0]
 *       [--balances XRP=40,USDT=14,USD1=12] [--events] [--out data/backtests]
 *
 * How it works. The UNCHANGED MakerProbeV3 engine runs its live code path against a simulated MEXC (SimExchange) on a
 * virtual clock. The recording (tools/record-market.ts) supplies what the bot saw and when, stamped on arrival at the
 * VPS. Every request the bot sends takes effect after orderLatencyMs in that clock (≈ one-way trip + the market data's
 * own delay; Tokyo ≈ 40 ms) and is answered after ackMs (the measured round trip). One engine per settings
 * combination, all fed from one pass over the data.
 *
 * Our quotes are filled by (counted separately in `sim`):
 *   - flow: a recorded trade at or through our price (an aggressive seller hits our bid first when it is the best);
 *     at exactly our price, the quantity others had there first (queue ahead, from the recorded best bid/ask) is
 *     traded before us;
 *   - cross: a recorded best ask at or below our bid (or bid at/above our ask) — someone sent an order that would
 *     have traded with ours;
 *   - sniper (model): a fast trader takes a quote that has become mispriced by ≥ sniperEdgeBps against fair, sniperMs
 *     after it happened, unless our cancel takes effect first. The recording cannot show these trades (without our
 *     quote there was nothing to take), yet they were most of v3's losses; with the model off, results are an
 *     optimistic bound.
 * Hedges and stablecoin conversions fill at the recorded best bid/ask when they take effect. Fees are 0 (the fee guard
 * sees 0). Not modelled: network errors and outages (the recording shows them only as data gaps), price impact beyond
 * the best level, our quotes' influence on others.
 *
 * Validation (docs/backtest-plan.md): record while the bot runs live, then `--live-run <its folder>`. The replay then
 * covers that run's hours with its settings, removes the live bot's own quotes from the queue ahead (so the trades
 * that filled it fill the simulated quote instead), turns the sniper model off (the real snipes are in the data), and
 * compares with what really happened.
 *
 * Kill switches stay as the bot has them, except the −$1 loss limit and the round-trip target: a backtest runs to the
 * end of the data and reports when the loss limit WOULD have stopped it.
 *
 * Writes data/backtests/<UTC stamp>/{results.json, variant-N.log, variant-N-roundtrips.ndjson[, variant-N-events.ndjson]}.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, type WriteStream } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { AccountFee } from './fee-check.js'
import { listSessions, readMeta, readRecording, type RecLine, type SessionMeta } from './market-recording.js'
import type { BookTop, MyTrade, OpenOrder, PlaceReq } from './maker-probe.js'
import { edgeBps, type V2Pair } from './maker-probe-v2.js'
import {
  DEFAULT_V3,
  EARLY_WARNING_ON_BPS,
  GUARD_ON_BPS,
  HEDGE_SYMBOL,
  MakerProbeV3,
  parsePairs,
  REBALANCE_SYMBOLS,
  scaledToOrderSize,
  type HedgeSpec,
  type LeaderFeed,
  type OwnFill,
  type RoundTrip,
  type V3Config,
  type V3Exchange,
} from './maker-probe-v3.js'

type Side = 'BUY' | 'SELL'
const EPS = 1e-9
const mid = (x: { bid: number; ask: number }) => (x.bid + x.ask) / 2
/** Quantities without floating-point dust (0.65 rather than 0.6500000000000004). */
const clean = (x: number) => Math.round(x * 1e8) / 1e8

/* ================= virtual time ================= */

interface Scheduled {
  t: number
  seq: number
  fn: () => void
}

/** Wait until every promise continuation queued so far has run (they may queue more; those run too). */
const drain = () => new Promise<void>((r) => setImmediate(r))

/** A virtual clock with a queue of timed callbacks; continuations run to completion before time moves on. */
export class Scheduler {
  private readonly heap: Scheduled[] = []
  private seq = 0
  constructor(public now: number) {}

  at(t: number, fn: () => void): void {
    const e = { t: Math.max(t, this.now), seq: this.seq++, fn }
    const h = this.heap
    h.push(e)
    let i = h.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (!before(h[i]!, h[p]!)) break
      ;[h[i], h[p]] = [h[p]!, h[i]!]
      i = p
    }
  }

  sleep(ms: number): Promise<void> {
    return new Promise((r) => this.at(this.now + ms, r))
  }

  get nextT(): number {
    return this.heap[0]?.t ?? Number.POSITIVE_INFINITY
  }

  /** Run every callback due at or before `until`, in time order, letting continuations finish after each one. */
  async runUntil(until: number): Promise<void> {
    while (this.heap.length && this.heap[0]!.t <= until) {
      const e = this.pop()
      this.now = e.t
      e.fn()
      await drain()
    }
  }

  private pop(): Scheduled {
    const h = this.heap
    const top = h[0]!
    const last = h.pop()!
    if (h.length) {
      h[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < h.length && before(h[l]!, h[m]!)) m = l
        if (r < h.length && before(h[r]!, h[m]!)) m = r
        if (m === i) break
        ;[h[i], h[m]] = [h[m]!, h[i]!]
        i = m
      }
    }
    return top
  }
}
const before = (a: Scheduled, b: Scheduled) => a.t < b.t || (a.t === b.t && a.seq < b.seq)

/** Deterministic random numbers (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* ================= the live bot's own quotes (validation) ================= */

interface LiveQuote {
  symbol: string
  side: Side
  price: number
  qty: number
  from: number
  to: number
  fills: { t: number; qty: number }[]
}

/**
 * The live bot's quotes during a recorded live run (from its events.ndjson). The recording's best bid/ask includes
 * them; the replay removes their quantity from the queue ahead of the simulated quote, which takes their place.
 */
export class LiveBotBook {
  private readonly byLevel = new Map<string, LiveQuote[]>()

  constructor(quotes: LiveQuote[]) {
    for (const q of quotes) {
      const k = levelKey(q.symbol, q.side, q.price)
      const list = this.byLevel.get(k) ?? []
      list.push(q)
      this.byLevel.set(k, list)
    }
  }

  static fromEvents(lines: string[]): LiveBotBook {
    const quotes = new Map<string, LiveQuote>()
    for (const s of lines) {
      let e: Record<string, unknown>
      try {
        e = JSON.parse(s) as Record<string, unknown>
      } catch {
        continue
      }
      const cid = typeof e.clientOrderId === 'string' ? e.clientOrderId : null
      if (!cid) continue
      if (e.type === 'place' && typeof e.at === 'number') {
        quotes.set(cid, { symbol: String(e.symbol), side: e.side === 'SELL' ? 'SELL' : 'BUY', price: Number(e.price), qty: Number(e.quantity), from: e.at, to: Number.POSITIVE_INFINITY, fills: [] })
      } else if (e.type === 'closed' && typeof e.at === 'number') {
        const q = quotes.get(cid)
        if (q) q.to = e.at
      } else if (e.type === 'quoteFill' && typeof e.t === 'number' && typeof e.qty === 'number') {
        quotes.get(cid)?.fills.push({ t: e.t, qty: e.qty })
      }
    }
    return new LiveBotBook([...quotes.values()])
  }

  /** Quantity the live bot still had resting at this level at time t. */
  qtyAt(symbol: string, side: Side, price: number, t: number): number {
    let sum = 0
    for (const q of this.byLevel.get(levelKey(symbol, side, price)) ?? []) {
      if (t < q.from || t >= q.to) continue
      sum += q.qty - q.fills.reduce((s, f) => (f.t <= t ? s + f.qty : s), 0)
    }
    return Math.max(0, sum)
  }
}
const levelKey = (symbol: string, side: Side, price: number) => `${symbol}|${side}|${price.toFixed(8)}`

/* ================= simulated exchange ================= */

export interface SimSettings {
  /** Request sent → takes effect at the exchange, in the recording's clock (≈ one-way trip + market-data delay). */
  orderLatencyMs: number
  /** Request sent → reply received (the round trip; never earlier than the effect). */
  ackMs: number
  /** Our execution → the private stream reports it (in the recording's clock, already shifted by the data delay). */
  fillReportMs: number
  /** Read-only requests (balances, open orders, trades, fees, order status). */
  restMs: number
  /** Our own order changing the best bid/ask → the bot sees it in the book-ticker stream. */
  dataDelayMs: number
  sniper: boolean
  sniperEdgeBps: number
  sniperMs: number
  sniperProb: number
  seed: number
  /**
   * Trades printed closer to fair than this (bps, on the aggressor's own side: a sale above fair − X, a purchase below
   * fair + X) are ignored; 0 = every trade counts. On XRPUSD1 most trades print inside the empty gap between the book's
   * bid and ask (2026-12-09: book ±52 bps from fair, every trade in between): someone trading with themselves, who
   * would most likely not trade with our quote. Trades that reached the book's edge are real takers.
   */
  minDealDistanceBps: number
}

export const DEFAULT_SIM: SimSettings = {
  orderLatencyMs: 40,
  ackMs: 40,
  fillReportMs: 15,
  restMs: 40,
  dataDelayMs: 5,
  sniper: true,
  sniperEdgeBps: 1,
  sniperMs: 5,
  sniperProb: 1,
  seed: 1,
  minDealDistanceBps: 0,
}

interface SimOrder {
  clientOrderId: string
  orderId: string
  symbol: string
  side: Side
  price: number
  qty: number
  filled: number
  status: 'NEW' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED'
  kind: 'quote' | 'hedge' | 'convert'
  /** Quotes: others' quantity ahead of us at our price; null = our level not seen as the best yet. */
  queueAhead: number | null
  /** Quotes: the crossing best bid/ask already traded against us (so a resting order is not counted twice). */
  crossSeen: { price: number; qty: number } | null
  snipe: 'none' | 'pending' | 'declined'
  /** When it was filled or cancelled. */
  doneAt?: number
}

export interface SimStats {
  flowFills: number
  crossFills: number
  sniperFills: number
  postOnlyRejects: number
  /** Trades not counted (minDealDistanceBps). */
  dealsIgnored: number
  insufficientRejects: number
  hedges: number
  hedgesBeyondTop: number
  conversions: number
}

type Top = { bid: number; ask: number; bq: number; aq: number }

export class SimExchange implements V3Exchange {
  private readonly tops = new Map<string, Top>()
  private readonly orders = new Map<string, SimOrder>()
  /** Our resting quotes (the hot path never scans every order ever placed). */
  private readonly live = new Set<SimOrder>()
  private readonly trades: (MyTrade & { symbol: string })[] = []
  private readonly free: Record<string, number>
  private readonly locked: Record<string, number> = {}
  private readonly assets = new Map<string, { base: string; quote: string }>()
  private readonly lastDelivered = new Map<string, string>()
  private readonly random: () => number
  private oid = 1
  private tid = 1
  readonly stats: SimStats = { flowFills: 0, crossFills: 0, sniperFills: 0, postOnlyRejects: 0, dealsIgnored: 0, insufficientRejects: 0, hedges: 0, hedgesBeyondTop: 0, conversions: 0 }
  /** Set by the world: our fills (private stream) and our view of the thin pairs' best bid/ask. */
  onFill: (f: OwnFill) => void = () => {}
  onOwnTop: (symbol: string, top: BookTop) => void = () => {}

  constructor(
    private readonly sched: Scheduler,
    readonly s: SimSettings,
    private readonly pairs: V2Pair[],
    balances: Record<string, number>,
    private readonly liveBot: LiveBotBook | null = null,
  ) {
    this.free = { ...balances }
    this.random = seededRandom(s.seed)
    this.assets.set(HEDGE_SYMBOL, { base: 'XRP', quote: 'USDT' })
    for (const [stable, sym] of Object.entries(REBALANCE_SYMBOLS)) this.assets.set(sym, { base: stable, quote: 'USDT' })
    for (const p of pairs) this.assets.set(p.symbol, { base: p.base, quote: p.quote })
  }

  /* ---------- market data (the exchange's side of the recording) ---------- */

  hasTop(symbol: string): boolean {
    return this.tops.has(symbol)
  }

  topOf(symbol: string): Top | undefined {
    return this.tops.get(symbol)
  }

  balance(asset: string): number {
    return (this.free[asset] ?? 0) + (this.locked[asset] ?? 0)
  }

  onTop(symbol: string, top: Top): void {
    if (!(top.bid > 0 && top.ask > top.bid)) return
    this.tops.set(symbol, top)
    const p = this.pairs.find((x) => x.symbol === symbol)
    if (p) {
      for (const o of this.liveQuotes(symbol)) {
        this.crossFill(o, top)
        if (this.isLive(o)) this.updateQueue(o, top)
      }
    }
    if (this.s.sniper) for (const q of this.pairs) if (q.symbol === symbol || q.baseLeg === symbol || q.quoteLeg === symbol) this.checkSnipes(q)
  }

  onDeal(symbol: string, price: number, qty: number, aggressor: 'buy' | 'sell'): void {
    if (this.s.minDealDistanceBps > 0) {
      const p = this.pairs.find((x) => x.symbol === symbol)
      const fair = p ? this.fairOf(p) : null
      if (fair !== null) {
        const off = ((price - fair) / fair) * 1e4
        if (aggressor === 'sell' ? off > -this.s.minDealDistanceBps : off < this.s.minDealDistanceBps) {
          this.stats.dealsIgnored++
          return
        }
      }
    }
    const passive: Side = aggressor === 'sell' ? 'BUY' : 'SELL'
    const mine = this.liveQuotes(symbol)
      .filter((o) => o.side === passive)
      .sort((a, b) => (passive === 'BUY' ? b.price - a.price : a.price - b.price))
    let left = qty
    for (const o of mine) {
      if (left <= EPS) break
      const through = passive === 'BUY' ? price < o.price - EPS : price > o.price + EPS
      const at = Math.abs(price - o.price) <= EPS
      if (!through && !at) continue
      let avail = left
      if (at) {
        const ahead = o.queueAhead ?? Number.POSITIVE_INFINITY
        const eat = Math.min(ahead, avail)
        if (o.queueAhead !== null) o.queueAhead -= eat
        avail -= eat
      }
      const take = clean(Math.min(avail, o.qty - o.filled))
      if (take > EPS) {
        this.execute(o, o.price, take)
        this.stats.flowFills++
        left -= take
      }
    }
  }

  /** What the bot's book-ticker stream would show for a thin pair: the recorded best bid/ask plus our own quotes. */
  mergedTop(symbol: string): (BookTop & { key: string }) | null {
    const rec = this.tops.get(symbol)
    if (!rec) return null
    let bid = rec.bid
    let ask = rec.ask
    let bq = rec.bq
    let aq = rec.aq
    for (const o of this.liveQuotes(symbol)) {
      const rest = o.qty - o.filled
      if (o.side === 'BUY') {
        if (o.price > bid + EPS) [bid, bq] = [o.price, rest]
        else if (Math.abs(o.price - bid) <= EPS) bq += rest
      } else if (o.price < ask - EPS) [ask, aq] = [o.price, rest]
      else if (Math.abs(o.price - ask) <= EPS) aq += rest
    }
    if (ask <= bid) {
      // Only after a partial cross: the rest of the book is unknown; keep our own side and put the other one a tick away.
      const tick = 10 ** -(this.pairs.find((p) => p.symbol === symbol)?.priceDecimals ?? 4)
      if (this.liveQuotes(symbol).some((o) => o.side === 'BUY' && o.price >= ask)) ask = bid + tick
      else bid = ask - tick
    }
    return { bid, ask, key: `${bid}|${bq}|${ask}|${aq}` }
  }

  /** A top for the engine, remembered so own-order changes are pushed only when they change what it sees. */
  deliverTop(symbol: string): BookTop | null {
    const m = this.mergedTop(symbol)
    if (!m) return null
    this.lastDelivered.set(symbol, m.key)
    return { bid: m.bid, ask: m.ask }
  }

  private ownTopChanged(symbol: string): void {
    if (!this.pairs.some((p) => p.symbol === symbol)) return
    this.sched.at(this.sched.now + this.s.dataDelayMs, () => {
      const m = this.mergedTop(symbol)
      if (!m || this.lastDelivered.get(symbol) === m.key) return
      this.lastDelivered.set(symbol, m.key)
      this.onOwnTop(symbol, { bid: m.bid, ask: m.ask })
    })
  }

  private isLive(o: SimOrder): boolean {
    return o.status === 'NEW' || o.status === 'PARTIALLY_FILLED'
  }

  private liveQuotes(symbol: string): SimOrder[] {
    const out: SimOrder[] = []
    for (const o of this.live) if (o.symbol === symbol) out.push(o)
    return out
  }

  /** Forget orders finished before `cut` (nothing asks about them any more). */
  prune(cut: number): void {
    for (const [k, o] of this.orders) if (!this.isLive(o) && (o.doneAt ?? Number.POSITIVE_INFINITY) < cut) this.orders.delete(k)
  }

  private crossFill(o: SimOrder, top: Top): void {
    const crossPx = o.side === 'BUY' ? top.ask : top.bid
    const crossQty = o.side === 'BUY' ? top.aq : top.bq
    const crosses = o.side === 'BUY' ? crossPx <= o.price + EPS : crossPx >= o.price - EPS
    if (!crosses) {
      o.crossSeen = null
      return
    }
    const fresh = o.crossSeen && Math.abs(o.crossSeen.price - crossPx) <= EPS ? Math.max(0, crossQty - o.crossSeen.qty) : crossQty
    o.crossSeen = { price: crossPx, qty: crossQty }
    const take = clean(Math.min(fresh, o.qty - o.filled))
    if (take > EPS) {
      this.execute(o, o.price, take)
      this.stats.crossFills++
    }
  }

  private updateQueue(o: SimOrder, top: Top): void {
    const best = o.side === 'BUY' ? top.bid : top.ask
    const qty = o.side === 'BUY' ? top.bq : top.aq
    const worse = o.side === 'BUY' ? best < o.price - EPS : best > o.price + EPS
    if (worse) o.queueAhead = 0 // nobody else is left at our price
    else if (Math.abs(best - o.price) <= EPS) {
      const others = Math.max(0, qty - (this.liveBot?.qtyAt(o.symbol, o.side, o.price, this.sched.now) ?? 0))
      o.queueAhead = o.queueAhead === null ? others : Math.min(o.queueAhead, others)
    }
  }

  private fairOf(p: V2Pair): number | null {
    const a = this.tops.get(p.baseLeg)
    const b = this.tops.get(p.quoteLeg)
    return a && b ? mid(a) / mid(b) : null
  }

  private checkSnipes(p: V2Pair): void {
    const fair = this.fairOf(p)
    if (fair === null) return
    for (const o of this.liveQuotes(p.symbol)) {
      const mispriced = edgeBps(o.side, o.price, fair) <= -this.s.sniperEdgeBps
      if (!mispriced) {
        if (o.snipe === 'declined') o.snipe = 'none'
        continue
      }
      if (o.snipe !== 'none') continue
      if (this.random() >= this.s.sniperProb) {
        o.snipe = 'declined'
        continue
      }
      o.snipe = 'pending'
      this.sched.at(this.sched.now + this.s.sniperMs, () => {
        o.snipe = 'none'
        if (!this.isLive(o)) return
        this.execute(o, o.price, clean(o.qty - o.filled))
        this.stats.sniperFills++
      })
    }
  }

  /** Book an execution of our order: balances, trade record, private-stream report. */
  private execute(o: SimOrder, price: number, qty: number): void {
    const a = this.assets.get(o.symbol)!
    const quoteAmt = price * qty
    if (o.side === 'BUY') {
      this.take(a.quote, quoteAmt, o.kind === 'quote')
      this.free[a.base] = (this.free[a.base] ?? 0) + qty
    } else {
      this.take(a.base, qty, o.kind === 'quote')
      this.free[a.quote] = (this.free[a.quote] ?? 0) + quoteAmt
    }
    o.filled = clean(o.filled + qty)
    o.status = o.filled >= o.qty - EPS ? 'FILLED' : 'PARTIALLY_FILLED'
    if (o.status === 'FILLED') {
      o.doneAt = this.sched.now
      this.live.delete(o)
      if (o.kind === 'quote') this.unlockRest(o)
    }
    const trade = { symbol: o.symbol, id: String(this.tid++), orderId: o.orderId, time: this.sched.now, price, qty, isBuyer: o.side === 'BUY', isMaker: o.kind === 'quote', commission: 0, commissionAsset: '' }
    this.trades.push(trade)
    if (o.kind !== 'convert') {
      const f: OwnFill = { symbol: o.symbol, orderId: o.orderId, clientOrderId: o.clientOrderId, tradeId: trade.id, side: o.side, price, qty, fee: 0, feeCurrency: '', isMaker: trade.isMaker, time: trade.time, source: 'stream' }
      this.sched.at(this.sched.now + this.s.fillReportMs, () => this.onFill(f))
    }
    if (o.kind === 'quote') this.ownTopChanged(o.symbol)
  }

  /** Spend from the locked part (a resting order's funds) or from free funds (market orders). */
  private take(asset: string, amt: number, fromLocked: boolean): void {
    if (fromLocked) this.locked[asset] = (this.locked[asset] ?? 0) - amt
    else this.free[asset] = (this.free[asset] ?? 0) - amt
  }

  private lockFor(o: SimOrder): { asset: string; amt: number } {
    const a = this.assets.get(o.symbol)!
    return o.side === 'BUY' ? { asset: a.quote, amt: o.price * o.qty } : { asset: a.base, amt: o.qty }
  }

  private unlockRest(o: SimOrder): void {
    const { asset } = this.lockFor(o)
    const rest = o.side === 'BUY' ? o.price * (o.qty - o.filled) : o.qty - o.filled
    this.locked[asset] = (this.locked[asset] ?? 0) - rest
    this.free[asset] = (this.free[asset] ?? 0) + rest
  }

  /* ---------- requests ---------- */

  /** Take effect after effectMs, reply after replyMs (never before the effect). */
  private request<T>(effectMs: number, replyMs: number, f: () => T): Promise<T> {
    return new Promise((resolve, reject) => {
      let out: { ok: true; v: T } | { ok: false; e: unknown } = { ok: false, e: new Error('not executed') }
      const t0 = this.sched.now
      this.sched.at(t0 + effectMs, () => {
        try {
          out = { ok: true, v: f() }
        } catch (e) {
          out = { ok: false, e }
        }
      })
      this.sched.at(t0 + Math.max(replyMs, effectMs), () => (out.ok ? resolve(out.v) : reject(out.e)))
    })
  }

  private read<T>(f: () => T): Promise<T> {
    return this.request(Math.min(this.s.restMs, this.s.orderLatencyMs), this.s.restMs, f)
  }

  placeLimitMaker(req: PlaceReq): Promise<{ orderId: string }> {
    return this.request(this.s.orderLatencyMs, this.s.ackMs, () => {
      const top = this.tops.get(req.symbol)
      const price = Number(req.price)
      const qty = Number(req.quantity)
      if (!top) throw new Error(`no market for ${req.symbol}`)
      if (req.side === 'BUY' ? price >= top.ask - EPS : price <= top.bid + EPS) {
        this.stats.postOnlyRejects++
        throw new Error('post-only order would trade immediately (rejected)')
      }
      const o: SimOrder = { clientOrderId: req.clientOrderId, orderId: `s${this.oid++}`, symbol: req.symbol, side: req.side, price, qty, filled: 0, status: 'NEW', kind: 'quote', queueAhead: null, crossSeen: null, snipe: 'none' }
      const { asset, amt } = this.lockFor(o)
      if ((this.free[asset] ?? 0) < amt - EPS) {
        this.stats.insufficientRejects++
        throw new Error(`Insufficient position (${asset})`)
      }
      this.free[asset] = (this.free[asset] ?? 0) - amt
      this.locked[asset] = (this.locked[asset] ?? 0) + amt
      const best = req.side === 'BUY' ? top.bid : top.ask
      const better = req.side === 'BUY' ? price > best + EPS : price < best - EPS
      if (better) o.queueAhead = 0
      else if (Math.abs(price - best) <= EPS) o.queueAhead = Math.max(0, (req.side === 'BUY' ? top.bq : top.aq) - (this.liveBot?.qtyAt(o.symbol, o.side, price, this.sched.now) ?? 0))
      this.orders.set(o.clientOrderId, o)
      this.live.add(o)
      this.ownTopChanged(o.symbol)
      if (this.s.sniper) {
        const p = this.pairs.find((x) => x.symbol === o.symbol)
        if (p) this.checkSnipes(p)
      }
      return { orderId: o.orderId }
    })
  }

  cancel(_symbol: string, clientOrderId: string): Promise<void> {
    return this.request(this.s.orderLatencyMs, this.s.ackMs, () => {
      const o = this.orders.get(clientOrderId)
      if (!o || !this.isLive(o)) throw new Error('Unknown order sent. (-2011)')
      o.status = 'CANCELED'
      o.doneAt = this.sched.now
      this.live.delete(o)
      this.unlockRest(o)
      this.ownTopChanged(o.symbol)
    })
  }

  private market(symbol: string, side: Side, quantity: string, clientOrderId: string, kind: 'hedge' | 'convert'): { orderId: string } {
    const top = this.tops.get(symbol)
    if (!top) throw new Error(`no market for ${symbol}`)
    const qty = Number(quantity)
    const price = side === 'BUY' ? top.ask : top.bid
    const a = this.assets.get(symbol)!
    const need = side === 'BUY' ? { asset: a.quote, amt: qty * price } : { asset: a.base, amt: qty }
    if ((this.free[need.asset] ?? 0) < need.amt - EPS) throw new Error(`Oversold (${need.asset})`)
    if (qty > (side === 'BUY' ? top.aq : top.bq) + EPS) this.stats.hedgesBeyondTop++
    const o: SimOrder = { clientOrderId, orderId: `s${this.oid++}`, symbol, side, price, qty, filled: 0, status: 'NEW', kind, queueAhead: null, crossSeen: null, snipe: 'none' }
    this.orders.set(clientOrderId, o)
    this.execute(o, price, qty)
    if (kind === 'hedge') this.stats.hedges++
    else this.stats.conversions++
    return { orderId: o.orderId }
  }

  placeHedgeMarket(r: { side: Side; quantity: string; clientOrderId: string }): Promise<{ orderId: string }> {
    return this.request(this.s.orderLatencyMs, this.s.ackMs, () => this.market(HEDGE_SYMBOL, r.side, r.quantity, r.clientOrderId, 'hedge'))
  }

  placeConvertMarket(r: { symbol: string; side: Side; quantity: string; clientOrderId: string }): Promise<{ orderId: string }> {
    if (!Object.values(REBALANCE_SYMBOLS).includes(r.symbol)) return Promise.reject(new Error(`refusing conversion on ${r.symbol}: not a rebalance pair`))
    return this.request(this.s.orderLatencyMs, this.s.ackMs, () => this.market(r.symbol, r.side, r.quantity, r.clientOrderId, 'convert'))
  }

  orderStatus(_symbol: string, clientOrderId: string): Promise<{ status: string; executedQty: number; orderId: string } | null> {
    return this.read(() => {
      const o = this.orders.get(clientOrderId)
      return o ? { status: o.status, executedQty: o.filled, orderId: o.orderId } : null
    })
  }

  tradeFee(symbol: string): Promise<AccountFee> {
    return this.read(() => ({ symbol, makerBps: 0, takerBps: 0, rpiTakerBps: null }))
  }

  createListenKey(): Promise<string> {
    return this.read(() => 'sim')
  }

  keepAliveListenKey(): Promise<void> {
    return this.read(() => undefined)
  }

  closeListenKey(): Promise<void> {
    return this.read(() => undefined)
  }

  bookTop(symbol: string): Promise<BookTop> {
    return this.read(() => {
      const t = this.tops.get(symbol)
      if (!t) throw new Error(`no market for ${symbol}`)
      return { bid: t.bid, ask: t.ask }
    })
  }

  publicTrades(): Promise<never[]> {
    return Promise.resolve([])
  }

  openOrders(symbol: string): Promise<OpenOrder[]> {
    return this.read(() => this.liveQuotes(symbol).map((o) => ({ orderId: o.orderId, clientOrderId: o.clientOrderId, side: o.side, price: o.price, origQty: o.qty })))
  }

  myTrades(symbol: string, startTime: number): Promise<MyTrade[]> {
    return this.read(() => this.trades.filter((t) => t.symbol === symbol && t.time >= startTime).map(({ symbol: _s, ...t }) => t))
  }

  freeBalance(asset: string): Promise<number> {
    return this.read(() => this.free[asset] ?? 0)
  }

  freeBalances(): Promise<Record<string, number>> {
    return this.read(() => ({ ...this.free }))
  }
}

/* ================= one engine on the recording ================= */

export interface RoundTripAt extends RoundTrip {
  /** When the quote was filled (recording clock). */
  fillT: number
}

export interface WorldSpec {
  label: string
  cfg: V3Config
  sim: SimSettings
  /** The deployed loss limit (USD), tracked but not enforced. */
  lossLimitUsd: number
  balances: Record<string, number> | null
}

export class SimWorld {
  readonly ex: SimExchange
  readonly engine: MakerProbeV3
  readonly roundTrips: RoundTripAt[] = []
  readonly counts: Record<string, number> = {}
  private cumPnl = 0
  lossLimitHitAt: number | null = null
  startedAt: number | null = null
  endedAt: number | null = null
  stopReason: string | null = null
  private done = false

  constructor(
    readonly spec: WorldSpec,
    pairs: V2Pair[],
    hedge: HedgeSpec,
    private readonly sched: Scheduler,
    balances: Record<string, number>,
    liveBot: LiveBotBook | null,
    private readonly out: { log: (m: string) => void; event: ((e: Record<string, unknown>) => void) | null },
  ) {
    this.ex = new SimExchange(sched, spec.sim, pairs, balances, liveBot)
    this.engine = new MakerProbeV3(spec.cfg, pairs, hedge, {
      ex: this.ex,
      marketPublic: this.ex,
      now: () => sched.now,
      log: (m) => out.log(`${new Date(sched.now).toISOString()} ${m}`),
      event: (e) => this.onEvent(e),
      serverOffsetMs: 0,
    })
    this.ex.onFill = (f) => this.engine.onOwnFill(f)
    this.ex.onOwnTop = (sym, top) => this.engine.onTop(sym, top)
  }

  private onEvent(e: Record<string, unknown>): void {
    const type = String(e.type)
    this.counts[type] = (this.counts[type] ?? 0) + 1
    if (type === 'roundTrip') {
      const rt = e as unknown as RoundTrip
      this.roundTrips.push({ ...rt, fillT: this.sched.now - rt.hedgeDelayMs })
      this.cumPnl += rt.pnlUsd
      if (this.lossLimitHitAt === null && this.cumPnl < -this.spec.lossLimitUsd) this.lossLimitHitAt = this.sched.now
    }
    this.out.event?.({ t: this.sched.now, ...e })
  }

  /** The engine's start and its once-a-second loop, as in maker-probe-v3's main(). */
  async run(): Promise<void> {
    this.startedAt = this.sched.now
    this.engine.setPrivateUp(true, 'simulated private stream')
    try {
      await this.engine.start()
      while (!this.done && !this.engine.stopping) {
        await this.sched.sleep(1_000)
        if (this.done) return
        this.prune()
        await this.engine.tick()
      }
    } catch (err) {
      this.engine.requestStop(`backtest error: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (this.engine.stopping && this.stopReason === null) {
      this.stopReason = this.engine.stopReason
      this.endedAt = this.sched.now
    }
  }

  /**
   * The engine keeps every quote it ever placed and scans them on each price update: fine live, far too slow for days
   * of replay. In the simulation a fill is reported within milliseconds (no outages), so a quote closed 10 minutes ago
   * can no longer receive one; such quotes go (the engine's own placement count is taken from its events instead).
   */
  private prune(): void {
    const quotes = (this.engine as unknown as { quotes: Map<string, { state: string; closedAt?: number }> }).quotes
    const cut = this.sched.now - 10 * 60_000
    for (const [k, q] of quotes) if (q.state === 'closed' && q.closedAt !== undefined && q.closedAt < cut) quotes.delete(k)
    this.ex.prune(this.sched.now - 3_600_000)
  }

  get active(): boolean {
    return !this.done && !this.engine.stopping
  }

  onLine(l: RecLine): void {
    if (!this.active) return
    const cfg = this.spec.cfg
    switch (l.k) {
      case 't':
        if (l.src === 'mexc') {
          this.ex.onTop(l.sym, { bid: l.bid, ask: l.ask, bq: l.bq, aq: l.aq })
          const top = this.engine.pairs.some((p) => p.symbol === l.sym) ? this.ex.deliverTop(l.sym) : { bid: l.bid, ask: l.ask }
          if (top) this.engine.onTop(l.sym, top)
        } else if (l.src === cfg.leaderFeed) this.engine.onLeaderTop({ bid: l.bid, ask: l.ask })
        return
      case 'd':
        this.ex.onDeal(l.sym, l.price, l.qty, l.side)
        return
      case 'c':
        if (l.src === 'mexc') this.engine.setMarketDown(!l.up, l.reason)
        else if (l.src === cfg.leaderFeed && !l.up) this.engine.onLeaderDisconnected()
        return
      case 'o':
        return
    }
  }

  finish(): void {
    if (this.endedAt === null) this.endedAt = this.sched.now
    this.done = true
  }

  result() {
    const s = this.engine.summary()
    const rts = this.roundTrips
    const bps = rts.map((r) => r.pnlBps)
    const n = bps.length
    const mean = n ? bps.reduce((a, b) => a + b, 0) / n : null
    const sd = n > 1 && mean !== null ? Math.sqrt(bps.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null
    const ci95 = mean !== null && sd !== null ? [mean - (1.96 * sd) / Math.sqrt(n), mean + (1.96 * sd) / Math.sqrt(n)] : null
    const total = rts.reduce((a, r) => a + r.pnlUsd, 0)
    const bucket = (f: (r: RoundTripAt) => boolean) => {
      const xs = rts.filter(f)
      return { roundTrips: xs.length, meanPnlBps: xs.length ? xs.reduce((a, r) => a + r.pnlBps, 0) / xs.length : null, pnlUsd: xs.reduce((a, r) => a + r.pnlUsd, 0) }
    }
    const minute = (r: RoundTripAt) => Math.floor(r.fillT / 60_000) % 60
    const rule = n >= 30 && mean !== null && mean > 0 && total > 0
    const hours = this.startedAt !== null && this.endedAt !== null ? (this.endedAt - this.startedAt) / 3_600_000 : 0
    return {
      label: this.spec.label,
      from: this.startedAt === null ? null : new Date(this.startedAt).toISOString(),
      to: this.endedAt === null ? null : new Date(this.endedAt).toISOString(),
      hours,
      stopReason: this.stopReason,
      config: s.config,
      sim: { settings: this.spec.sim, ...this.ex.stats },
      totals: { ...s.totals, placements: this.counts.place ?? 0, roundTripsPerHour: hours > 0 ? n / hours : null, meanPnlBpsCi95: ci95, sdPnlBps: sd },
      perPair: s.perPair,
      minuteOfHour: { '00-09': bucket((r) => minute(r) < 10), '10-59': bucket((r) => minute(r) >= 10) },
      raceLost: bucket((r) => r.raceLost),
      clean: bucket((r) => !r.raceLost),
      lossLimitWouldStopAt: this.lossLimitHitAt === null ? null : new Date(this.lossLimitHitAt).toISOString(),
      ruleCheck: `${rule ? 'PASS' : 'FAIL'} (backtest, not a verdict): ${n} round trips (need ≥ 30), mean ${mean === null ? 'n/a' : mean.toFixed(2)} bps, total $${total.toFixed(4)}`,
    }
  }
}

/* ================= settings, sweeps, the replay ================= */

/** Settings keys a sweep may vary: the probe's numeric/boolean settings, `pairs`, `orderUsd`, and `sim.<key>`. */
export function parseSweep(spec: string | undefined): { key: string; values: string[] }[] {
  if (!spec) return []
  return spec
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [key, vals] = s.split('=')
      if (!key || !vals) throw new Error(`--sweep: expected key=v1,v2 in "${s}"`)
      return { key: key.trim(), values: vals.split(',').map((v) => v.trim()).filter(Boolean) }
    })
}

/** Every combination of the sweep's values, as override lists. */
export function combinations(sweep: { key: string; values: string[] }[]): { key: string; value: string }[][] {
  let out: { key: string; value: string }[][] = [[]]
  for (const { key, values } of sweep) out = out.flatMap((c) => values.map((value) => [...c, { key, value }]))
  return out
}

const asBool = (v: string) => {
  if (/^(1|true|on|yes)$/i.test(v)) return true
  if (/^(0|false|off|no)$/i.test(v)) return false
  throw new Error(`not a switch value: ${v}`)
}

/** Apply one combination to the base settings. */
export function applyOverrides(
  base: { cfg: V3Config; sim: SimSettings; pairs: string[] },
  over: { key: string; value: string }[],
): { cfg: V3Config; sim: SimSettings; pairs: string[] } {
  let cfg = { ...base.cfg }
  const sim = { ...base.sim }
  let pairs = base.pairs
  let orderUsd: number | null = null
  for (const { key, value } of over) {
    if (key.startsWith('sim.')) {
      const k = key.slice(4) as keyof SimSettings
      if (!(k in sim)) throw new Error(`--sweep: unknown simulator setting ${key}`)
      ;(sim as unknown as Record<string, number | boolean>)[k] = typeof sim[k] === 'boolean' ? asBool(value) : Number(value)
    } else if (key === 'pairs') pairs = parsePairs(value.replace(/\+/g, ','))
    else if (key === 'orderUsd') orderUsd = Number(value)
    else if (key === 'guard') cfg.guardMoveBps = asBool(value) ? GUARD_ON_BPS : 0
    else if (key === 'earlyWarning') cfg.leaderGuardBps = asBool(value) ? EARLY_WARNING_ON_BPS : 0
    else if (key === 'leaderFeed') cfg.leaderFeed = value as LeaderFeed
    else {
      const k = key as keyof V3Config
      if (!(k in cfg)) throw new Error(`--sweep: unknown setting ${key}`)
      const cur = cfg[k]
      ;(cfg as unknown as Record<string, number | boolean>)[k] = typeof cur === 'boolean' ? asBool(value) : Number(value)
    }
  }
  if (orderUsd !== null) cfg = scaledToOrderSize(cfg, orderUsd)
  return { cfg, sim, pairs }
}

/**
 * Default funding, generous on purpose so a backtest measures the strategy rather than the funding: three times the
 * XRP the startup check wants, three times the USDT target (buy hedges are paid in USDT), twice each stablecoin's
 * target. --balances mirrors a real account instead.
 */
export function defaultBalances(cfg: V3Config, pairs: V2Pair[], xrpUsd: number): Record<string, number> {
  const b: Record<string, number> = { XRP: Math.ceil(((3 * cfg.minXrpQuotes * cfg.orderUsd) / xrpUsd) * 100) / 100, USDT: 3 * cfg.usdtTargetUsd }
  for (const p of pairs) b[p.quote] = 2 * cfg.rebalanceTargetUsd
  return b
}

export interface ReplayResult {
  worlds: SimWorld[]
  lines: number
  first: number | null
  last: number | null
  mexcDownMs: number
}

/**
 * One pass over the recording, every world side by side. A world starts once the hedge pair and its pairs' pricing
 * legs have a price (its funding check needs them).
 */
export async function replay(
  lines: AsyncIterable<RecLine>,
  specs: (WorldSpec & { pairs: V2Pair[] })[],
  hedge: HedgeSpec,
  opts: { from?: number; to?: number; liveBot?: LiveBotBook | null; out?: (i: number) => { log: (m: string) => void; event: ((e: Record<string, unknown>) => void) | null } } = {},
): Promise<ReplayResult> {
  let sched: Scheduler | null = null
  const worlds: (SimWorld | null)[] = specs.map(() => null)
  const prices = new Map<string, { bid: number; ask: number; bq: number; aq: number }>()
  let n = 0
  let first: number | null = null
  let last: number | null = null
  let mexcDownSince: number | null = null
  let mexcDownMs = 0
  const runs: Promise<void>[] = []

  for await (const l of lines) {
    if (opts.from !== undefined && l.r < opts.from) continue
    if (opts.to !== undefined && l.r > opts.to) break
    n++
    first ??= l.r
    last = l.r
    sched ??= new Scheduler(l.r)
    if (sched.nextT <= l.r) await sched.runUntil(l.r)
    sched.now = Math.max(sched.now, l.r)
    if (l.k === 'c' && l.src === 'mexc') {
      if (!l.up) mexcDownSince ??= l.r
      else if (mexcDownSince !== null) {
        mexcDownMs += l.r - mexcDownSince
        mexcDownSince = null
      }
    }
    if (l.k === 't' && l.src === 'mexc') prices.set(l.sym, { bid: l.bid, ask: l.ask, bq: l.bq, aq: l.aq })
    for (let i = 0; i < specs.length; i++) {
      let w = worlds[i]
      if (!w) {
        const spec = specs[i]!
        const need = [hedge.symbol, ...spec.pairs.flatMap((p) => [p.symbol, p.baseLeg, p.quoteLeg])]
        if (!need.every((s) => prices.has(s))) continue
        const balances = spec.balances ?? defaultBalances(spec.cfg, spec.pairs, mid(prices.get(hedge.symbol)!))
        w = new SimWorld(spec, spec.pairs, hedge, sched, balances, opts.liveBot ?? null, opts.out?.(i) ?? { log: () => {}, event: null })
        for (const [sym, top] of prices) w.ex.onTop(sym, top)
        worlds[i] = w
        runs.push(w.run())
      }
      w.onLine(l)
    }
  }
  if (sched && last !== null) {
    await sched.runUntil(last)
    if (mexcDownSince !== null) mexcDownMs += last - mexcDownSince
  }
  for (const w of worlds) w?.finish()
  return { worlds: worlds.filter((w): w is SimWorld => w !== null), lines: n, first, last, mexcDownMs }
}

/* ================= CLI ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The live run's settings and its real round trips (for the validation comparison). */
function loadLiveRun(dir: string) {
  const summary = JSON.parse(readFileSync(path.join(dir, 'summary.json'), 'utf8')) as {
    startedAt: string
    hours: number
    stopReason: string
    config: V3Config & { pairs: string[]; hedge?: string }
    totals: Record<string, unknown>
  }
  const lines = readFileSync(path.join(dir, 'events.ndjson'), 'utf8').split('\n').filter(Boolean)
  const rts: { pnlBps: number; pnlUsd: number; raceLost: boolean }[] = []
  for (const s of lines) {
    try {
      const e = JSON.parse(s) as Record<string, unknown>
      if (e.type === 'roundTrip') rts.push({ pnlBps: Number(e.pnlBps), pnlUsd: Number(e.pnlUsd), raceLost: e.raceLost === true })
    } catch {
      // partial line
    }
  }
  return { summary, book: LiveBotBook.fromEvents(lines), rts }
}

const fmt = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : `${x >= 0 ? '+' : ''}${x.toFixed(d)}`)

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      data: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      'live-run': { type: 'string' },
      'order-usd': { type: 'string' },
      pairs: { type: 'string' },
      'margin-bps': { type: 'string' },
      'cancel-edge-bps': { type: 'string' },
      'min-spread-bps': { type: 'string' },
      guard: { type: 'boolean' },
      'early-warning': { type: 'boolean' },
      leader: { type: 'string' },
      'quiet-hourly': { type: 'boolean' },
      'no-rebalance': { type: 'boolean' },
      sweep: { type: 'string' },
      'latency-ms': { type: 'string' },
      'ack-ms': { type: 'string' },
      'fill-report-ms': { type: 'string' },
      'rest-ms': { type: 'string' },
      'data-delay-ms': { type: 'string' },
      sniper: { type: 'string' },
      'sniper-edge-bps': { type: 'string' },
      'sniper-ms': { type: 'string' },
      'sniper-prob': { type: 'string' },
      'min-deal-distance-bps': { type: 'string' },
      seed: { type: 'string' },
      balances: { type: 'string' },
      events: { type: 'boolean' },
      out: { type: 'string' },
    },
  })
  const dataRoot = path.resolve(BOT_ROOT, values.data ?? path.join('data', 'market'))
  const sessions = listSessions(dataRoot)
  if (!sessions.length) throw new Error(`no recording sessions under ${dataRoot} (record with tools/record-market.ts)`)
  const meta: SessionMeta = readMeta(sessions[0]!)
  if (meta.approximation) process.stderr.write(`NOTE: approximate data (${meta.approximation})\n`)
  const hedge: HedgeSpec = meta.hedge

  // Base settings: the live run's (validation) or the probe's defaults, then the command line.
  const live = values['live-run'] ? loadLiveRun(path.resolve(BOT_ROOT, values['live-run'])) : null
  const { pairs: livePairs, hedge: _liveHedge, ...liveCfg } = live?.summary.config ?? { pairs: undefined, hedge: undefined }
  let cfg: V3Config = { ...DEFAULT_V3, ...liveCfg }
  let pairNames = livePairs ?? parsePairs(undefined)
  if (values['order-usd'] || !live) cfg = scaledToOrderSize(cfg, values['order-usd'] ? Number(values['order-usd']) : DEFAULT_V3.orderUsd)
  if (values.pairs) pairNames = parsePairs(values.pairs)
  if (values['margin-bps']) cfg.marginBps = Number(values['margin-bps'])
  if (values['cancel-edge-bps']) cfg.cancelEdgeBps = Number(values['cancel-edge-bps'])
  if (values['min-spread-bps'] !== undefined) cfg.minMarketSpreadBps = Number(values['min-spread-bps'])
  if (values.guard) cfg.guardMoveBps = GUARD_ON_BPS
  if (values['early-warning']) cfg.leaderGuardBps = EARLY_WARNING_ON_BPS
  if (values.leader) cfg.leaderFeed = values.leader as LeaderFeed
  if (values['quiet-hourly']) cfg.quietHourly = true
  if (values['no-rebalance']) cfg.rebalance = false
  const lossLimitUsd = cfg.lossLimitUsd
  cfg = { ...cfg, live: false, durationMs: Number.POSITIVE_INFINITY, targetRoundTrips: 0, lossLimitUsd: Number.POSITIVE_INFINITY }

  const sim: SimSettings = {
    ...DEFAULT_SIM,
    sniper: values.sniper !== undefined ? asBool(values.sniper) : !live, // the live run's data holds the real snipes
    ...(values['latency-ms'] ? { orderLatencyMs: Number(values['latency-ms']) } : {}),
    ...(values['ack-ms'] ? { ackMs: Number(values['ack-ms']) } : {}),
    ...(values['fill-report-ms'] ? { fillReportMs: Number(values['fill-report-ms']) } : {}),
    ...(values['rest-ms'] ? { restMs: Number(values['rest-ms']) } : {}),
    ...(values['data-delay-ms'] ? { dataDelayMs: Number(values['data-delay-ms']) } : {}),
    ...(values['sniper-edge-bps'] ? { sniperEdgeBps: Number(values['sniper-edge-bps']) } : {}),
    ...(values['sniper-ms'] ? { sniperMs: Number(values['sniper-ms']) } : {}),
    ...(values['sniper-prob'] ? { sniperProb: Number(values['sniper-prob']) } : {}),
    ...(values.seed ? { seed: Number(values.seed) } : {}),
    ...(values['min-deal-distance-bps'] ? { minDealDistanceBps: Number(values['min-deal-distance-bps']) } : {}),
  }
  const balances = values.balances
    ? Object.fromEntries(values.balances.split(',').map((kv) => {
        const [k, v] = kv.split('=')
        return [String(k).trim().toUpperCase(), Number(v)]
      }))
    : null

  const combos = combinations(parseSweep(values.sweep))
  if (live && combos.length > 1) process.stderr.write('note: the validation compares variant 1 with the live run; the other variants are what-ifs on the same hours\n')
  const specs = combos.map((over, i) => {
    const { cfg: c, sim: s, pairs: names } = applyOverrides({ cfg, sim, pairs: pairNames }, over)
    const pairs = names.map((n) => {
      const p = meta.pairs.find((x) => x.symbol === n)
      if (!p) throw new Error(`${n} is not in the recording (it has ${meta.pairs.map((x) => x.symbol).join(', ')})`)
      return p
    })
    if (c.leaderGuardBps > 0 && !meta.feeds.some((f) => f.startsWith(c.leaderFeed))) throw new Error(`the early warning needs ${c.leaderFeed}, which was not recorded`)
    if (c.minMarketSpreadBps > 0 && c.minMarketSpreadBps >= 2 * c.marginBps) throw new Error(`variant ${i + 1}: min spread ${c.minMarketSpreadBps} bps must be below 2 × margin (${2 * c.marginBps})`)
    const label = over.length ? over.map((o) => `${o.key}=${o.value}`).join(' ') : 'base'
    return { label, cfg: c, sim: s, lossLimitUsd, balances, pairs }
  })

  let from = values.from ? Date.parse(values.from) : undefined
  let to = values.to ? Date.parse(values.to) : undefined
  if (live) {
    from ??= Date.parse(live.summary.startedAt)
    to ??= Date.parse(live.summary.startedAt) + live.summary.hours * 3_600_000
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const outDir = path.resolve(BOT_ROOT, values.out ?? path.join('data', 'backtests'), stamp)
  mkdirSync(outDir, { recursive: true })
  const streams: WriteStream[] = []
  const open = (f: string) => {
    const s = createWriteStream(path.join(outDir, f))
    streams.push(s)
    return s
  }
  const warn = (m: string) => process.stderr.write(`warning: ${m}\n`)
  process.stderr.write(
    `backtest-v3: ${sessions.length} session(s) under ${dataRoot}; ${specs.length} variant(s)` +
      `${from !== undefined ? ` from ${new Date(from).toISOString()}` : ''}${to !== undefined ? ` to ${new Date(to).toISOString()}` : ''}` +
      `; sniper model ${sim.sniper ? 'ON' : 'OFF'}${live ? '; validating against the live run' : ''} → ${outDir}\n`,
  )
  const t0 = Date.now()
  const res = await replay(readRecording(sessions, warn), specs, hedge, {
    from,
    to,
    liveBot: live?.book ?? null,
    out: (i) => {
      const log = open(`variant-${i + 1}.log`)
      const ev = values.events ? open(`variant-${i + 1}-events.ndjson`) : null
      return { log: (m) => log.write(`${m}\n`), event: ev ? (e) => ev.write(`${JSON.stringify(e)}\n`) : null }
    },
  })
  const numberOf = (w: SimWorld) => specs.findIndex((x) => x === w.spec) + 1
  const results = res.worlds.map((w) => ({ variant: numberOf(w), ...w.result() }))
  for (const w of res.worlds) writeFileSync(path.join(outDir, `variant-${numberOf(w)}-roundtrips.ndjson`), w.roundTrips.map((r) => JSON.stringify(r)).join('\n') + '\n')
  for (const [i, sp] of specs.entries()) if (!res.worlds.some((w) => w.spec === sp)) warn(`variant ${i + 1} (${sp.label}) never started: no prices for ${sp.pairs.map((p) => p.symbol).join(', ')} and their legs`)
  await Promise.all(streams.map((s) => new Promise<void>((r) => s.end(r))))

  let validation: Record<string, unknown> | null = null
  if (live) {
    const lr = live.rts
    const lMean = lr.length ? lr.reduce((a, r) => a + r.pnlBps, 0) / lr.length : null
    const se = (xs: number[]) => {
      if (xs.length < 2) return null
      const m = xs.reduce((a, b) => a + b, 0) / xs.length
      return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length)
    }
    const r0 = res.worlds.find((w) => w.spec === specs[0])
    const simBps = r0 ? r0.roundTrips.map((r) => r.pnlBps) : []
    const sMean = simBps.length ? simBps.reduce((a, b) => a + b, 0) / simBps.length : null
    const seL = se(lr.map((r) => r.pnlBps))
    const seS = se(simBps)
    const fillsOk = Math.abs(simBps.length - lr.length) <= 2 * Math.sqrt(Math.max(lr.length, 1))
    const meanOk = lMean !== null && sMean !== null && seL !== null && seS !== null && Math.abs(sMean - lMean) <= 1.96 * Math.sqrt(seL ** 2 + seS ** 2)
    validation = {
      liveRun: values['live-run'],
      live: { roundTrips: lr.length, meanPnlBps: lMean, raceLost: lr.filter((r) => r.raceLost).length, pnlUsd: lr.reduce((a, r) => a + r.pnlUsd, 0) },
      backtest: { roundTrips: simBps.length, meanPnlBps: sMean, raceLost: r0?.roundTrips.filter((r) => r.raceLost).length ?? 0 },
      roundTripsWithin2Sqrt: fillsOk,
      meanWithin95: meanOk,
      verdict: fillsOk && meanOk ? 'PASS: the backtest reproduces the live run (docs/backtest-plan.md)' : 'FAIL: the backtest does not reproduce the live run; do not use it for decisions until the cause is found',
    }
  }

  const coverage = {
    sessions: sessions.map((s) => path.basename(s)),
    lines: res.lines,
    from: res.first === null ? null : new Date(res.first).toISOString(),
    to: res.last === null ? null : new Date(res.last).toISOString(),
    hours: res.first !== null && res.last !== null ? (res.last - res.first) / 3_600_000 : 0,
    mexcDownHours: res.mexcDownMs / 3_600_000,
  }
  writeFileSync(path.join(outDir, 'results.json'), `${JSON.stringify({ coverage, validation, variants: results }, null, 2)}\n`)

  const rows = results.map((r) => {
    const t = r.totals
    return [
      String(r.variant),
      r.label,
      String(t.roundTrips),
      fmt(t.meanPnlBps),
      t.meanPnlBpsCi95 ? `${fmt(t.meanPnlBpsCi95[0], 1)}…${fmt(t.meanPnlBpsCi95[1], 1)}` : 'n/a',
      `$${fmt(t.roundTripPnlUsd, 4)}`,
      `${t.fillsRaceLost}`,
      `${r.sim.flowFills}/${r.sim.crossFills}/${r.sim.sniperFills}`,
      fmt(t.meanEdgeAtFillBps),
      fmt(t.meanHedgeSlippageBps),
      fmt(r.minuteOfHour['00-09'].meanPnlBps),
      r.ruleCheck.startsWith('PASS') ? 'PASS' : 'FAIL',
    ]
  })
  const head = ['#', 'variant', 'rts', 'mean bps', '95% range', 'total', 'race', 'flow/cross/snipe', 'edge@fill', 'slip', 'min 0-9', 'rule']
  const widths = head.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c]!.length)))
  const line = (cells: string[]) => cells.map((x, c) => x.padEnd(widths[c]!)).join('  ')
  process.stdout.write(
    `\nData: ${coverage.hours.toFixed(1)} h (${coverage.from} → ${coverage.to}), ${coverage.lines} lines, MEXC down ${coverage.mexcDownHours.toFixed(2)} h; ` +
      `replayed in ${((Date.now() - t0) / 1000).toFixed(0)} s\n\n${line(head)}\n${rows.map(line).join('\n')}\n`,
  )
  for (const r of results) {
    if (r.stopReason) process.stdout.write(`  ${r.label}: stopped by the bot: ${r.stopReason}\n`)
    if (r.lossLimitWouldStopAt) process.stdout.write(`  ${r.label}: the −$${lossLimitUsd} loss limit would have stopped it at ${r.lossLimitWouldStopAt}\n`)
  }
  if (validation) process.stdout.write(`\nValidation vs the live run: live ${JSON.stringify(validation.live)}; backtest ${JSON.stringify(validation.backtest)}\n${String(validation.verdict)}\n`)
  process.stdout.write(`\nDetails: ${path.join(outDir, 'results.json')}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`backtest-v3 failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
