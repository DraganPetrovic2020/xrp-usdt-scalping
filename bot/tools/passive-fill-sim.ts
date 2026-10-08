/**
 * Passive-fill simulation (ANALYSIS TOOL — not a bot module; plain JS numbers by design).
 *
 *   pnpm --filter @xrp/bot passive-fill-sim <sessionDir> [--exit-ticks 1] [--reprice-s 5]
 *       [--max-hold-s 60] [--entry-timeout-s 5] [--size 100] [--taker-fee-bps 5]
 *
 * Replays a recorded session's book (seeded from its first REST snapshot) and trades, and simulates
 * a maker strategy driven by level-1 OBI on a 1 s grid (exchange clock):
 *   - OBI top decile → passive buy at min(bestBid + 1 tick, bestAsk − 1 tick); bottom decile → mirror sell
 *   - FIFO queue: queue ahead = resting qty at our price when we join; trades at our price consume it,
 *     trades through our price fill us; when the opposite best reaches our price we count a 'cross' fill
 *   - after an entry fill: maker exit at entry ± exitTicks; re-priced to the best maker price every
 *     repriceS; forced taker exit at maxHoldS
 *   - one position at a time; entries expire after entryTimeoutS
 * Independently, a buy and a sell "probe" (entry only) is placed at every grid tick to measure fill
 * rate and post-fill markouts per OBI decile.
 *
 * Our orders are hypothetical: they never alter the recorded book or trades.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { decodePush } from '../src/exchange/mexc-spot/proto/decode.js'
import { readAllFrames, readMeta, toSnapshot } from '../test/helpers/recordings.js'

/* ---------------- types ---------------- */

type Side = 'buy' | 'sell'
type Lv = [tick: number, qty: number]

export type SimEvent =
  | { kind: 'snapshot'; t: number; lastUpdateId: bigint; bids: Lv[]; asks: Lv[] }
  | { kind: 'depth'; t: number; from: bigint; to: bigint; bids: Lv[]; asks: Lv[] }
  /** side = aggressor side: 'sell' hits bids, 'buy' lifts asks. */
  | { kind: 'trade'; t: number; tick: number; qty: number; side: Side }

export interface SimParams {
  tickSize: number
  exitTicks: number
  repriceS: number
  maxHoldS: number
  entryTimeoutS: number
  /** Our order size in base units (XRP). Fill requires this much volume to reach us. */
  sizeQty: number
  makerFeeBps: number
  takerFeeBps: number
  /** What a depth diff reducing our level below our queue position does. Spec default: 'cancel'. */
  onLevelReduced: 'cancel' | 'advance'
  /** Level-1 OBI decile cut points p10..p90 (9 values, ascending). */
  obiCuts: number[]
  gridMs: number
  /** Markout horizons (s). */
  horizonsS: number[]
}

export const DEFAULT_PARAMS: Omit<SimParams, 'obiCuts'> = {
  tickSize: 0.0001,
  exitTicks: 1,
  repriceS: 5,
  maxHoldS: 60,
  entryTimeoutS: 5,
  sizeQty: 100,
  makerFeeBps: 0,
  takerFeeBps: 5,
  onLevelReduced: 'cancel',
  gridMs: 1_000,
  horizonsS: [1, 5, 10],
}

type Role = 'entry' | 'exit' | 'probe'
type EndReason = 'filled' | 'expired' | 'level-removed' | 'level-reduced' | 'replaced' | 'end-of-data'

interface Order {
  id: number
  role: Role
  side: Side
  tick: number
  size: number
  filled: number
  queueAhead: number
  queueAtPlace: number
  placedAt: number
  decile: number
  status: 'open' | EndReason
  fillAt?: number
  fillBy?: 'trade' | 'cross'
}

export interface RoundTrip {
  side: Side
  signalAt: number
  entryAt: number
  entryTick: number
  exitAt: number
  exitTick: number
  exitType: 'maker' | 'taker-forced'
  reprices: number
  entryQueueAtPlace: number
  entryFillBy: 'trade' | 'cross'
  pnlBps: number
  /** Taker baseline for the same signal: enter at the touch, exit at the touch after repriceS, taker fees both legs. */
  takerBaselineBps: number | null
  takerBaselineNoFeeBps: number | null
}

export interface ProbeRecord {
  side: Side
  decile: number
  queueAtPlace: number
  outcome: EndReason
  fillBy?: 'trade' | 'cross'
  /** Markout per horizon (bps, + = favorable), vs our fill price. */
  markoutBps?: number[]
}

export interface SimResult {
  params: SimParams
  gridTicks: number
  signals: { buy: number; sell: number }
  entries: { placed: number; filled: number; expired: number; levelRemoved: number; levelReduced: number; byCross: number }
  roundTrips: RoundTrip[]
  entryFills: { side: Side; queueAtPlace: number; fillBy: 'trade' | 'cross'; markoutBps: number[]; midMoveBps: number[] }[]
  probes: ProbeRecord[]
  unconditionalMidMoveBps: number[][] // per horizon, all grid ticks, long-signed
  signalMidMoveBps: { buy: number[][]; sell: number[][] } // per horizon, from signal time, direction-signed
  openAtEnd: number
}

/* ---------------- book ---------------- */

class Book {
  bids = new Map<number, number>()
  asks = new Map<number, number>()
  bestBid = Number.NEGATIVE_INFINITY
  bestAsk = Number.POSITIVE_INFINITY

  seed(bids: Lv[], asks: Lv[]): void {
    this.bids.clear()
    this.asks.clear()
    for (const [t, q] of bids) if (q > 0) this.bids.set(t, q)
    for (const [t, q] of asks) if (q > 0) this.asks.set(t, q)
    this.recompute('bid')
    this.recompute('ask')
  }

  set(side: 'bid' | 'ask', tick: number, qty: number): void {
    const m = side === 'bid' ? this.bids : this.asks
    if (qty > 0) {
      m.set(tick, qty)
      if (side === 'bid' && tick > this.bestBid) this.bestBid = tick
      if (side === 'ask' && tick < this.bestAsk) this.bestAsk = tick
    } else {
      m.delete(tick)
      if (side === 'bid' && tick === this.bestBid) this.recompute('bid')
      if (side === 'ask' && tick === this.bestAsk) this.recompute('ask')
    }
  }

  qty(side: 'bid' | 'ask', tick: number): number {
    return (side === 'bid' ? this.bids : this.asks).get(tick) ?? 0
  }

  private recompute(side: 'bid' | 'ask'): void {
    if (side === 'bid') this.bestBid = this.bids.size ? Math.max(...this.bids.keys()) : Number.NEGATIVE_INFINITY
    else this.bestAsk = this.asks.size ? Math.min(...this.asks.keys()) : Number.POSITIVE_INFINITY
  }

  valid(): boolean {
    return Number.isFinite(this.bestBid) && Number.isFinite(this.bestAsk) && this.bestBid < this.bestAsk
  }

  mid(): number {
    return (this.bestBid + this.bestAsk) / 2
  }

  obi1(): number {
    const b = this.qty('bid', this.bestBid)
    const a = this.qty('ask', this.bestAsk)
    return (b - a) / (b + a)
  }
}

/* ---------------- book replay driver ---------------- */

/**
 * Applies events to a Book following MEXC's sync rule (buffer until the first snapshot, drop covered
 * diffs, require contiguity). Calls onGrid(t) at each grid boundary BEFORE applying the event that
 * crosses it, and onEvent after each applied event. Throws on a version gap (the recording is assumed
 * clean; the replay tests verify that).
 */
function replay(
  events: SimEvent[],
  gridMs: number,
  hooks: { onGrid?: (t: number, book: Book) => void; onDepth?: (t: number, book: Book) => void; onTrade?: (e: Extract<SimEvent, { kind: 'trade' }>, book: Book) => void },
): Book {
  const book = new Book()
  let synced = false
  let version = 0n
  const buffer: Extract<SimEvent, { kind: 'depth' }>[] = []
  let nextGrid: number | null = null
  let now = Number.NEGATIVE_INFINITY

  const apply = (d: Extract<SimEvent, { kind: 'depth' }>) => {
    if (d.to <= version) return
    if (d.from > version + 1n) throw new Error(`version gap: expected ${version + 1n}, got ${d.from}`)
    for (const [t, q] of d.bids) book.set('bid', t, q)
    for (const [t, q] of d.asks) book.set('ask', t, q)
    version = d.to
  }

  for (const e of events) {
    now = Math.max(now, e.t)
    if (synced && book.valid()) {
      nextGrid ??= Math.ceil(now / gridMs) * gridMs
      while (now >= nextGrid) {
        hooks.onGrid?.(nextGrid, book)
        nextGrid += gridMs
      }
    }
    if (e.kind === 'snapshot') {
      if (synced) continue
      book.seed(e.bids, e.asks)
      version = e.lastUpdateId
      synced = true
      for (const d of buffer) apply(d)
      buffer.length = 0
      continue
    }
    if (e.kind === 'depth') {
      if (!synced) {
        buffer.push(e)
        continue
      }
      apply(e)
      hooks.onDepth?.(now, book)
      continue
    }
    if (synced) hooks.onTrade?.(e, book)
  }
  return book
}

/* ---------------- OBI thresholds ---------------- */

export function obiDecileCuts(events: SimEvent[], gridMs = DEFAULT_PARAMS.gridMs): number[] {
  const vals: number[] = []
  replay(events, gridMs, { onGrid: (_t, book) => vals.push(book.obi1()) })
  vals.sort((a, b) => a - b)
  return Array.from({ length: 9 }, (_, i) => vals[Math.floor(((i + 1) / 10) * (vals.length - 1))]!)
}

const decileOf = (obi: number, cuts: number[]) => cuts.filter((c) => obi > c).length // 0..9

/* ---------------- simulation ---------------- */

export function simulate(events: SimEvent[], p: SimParams): SimResult {
  const bps = (dTicks: number, refTick: number) => (dTicks / refTick) * 1e4
  const midLine: { t: number; mid: number; bid: number; ask: number }[] = []
  const at = (t: number) => {
    let lo = 0
    let hi = midLine.length - 1
    let ans = -1
    while (lo <= hi) {
      const m = (lo + hi) >> 1
      if (midLine[m]!.t <= t) {
        ans = m
        lo = m + 1
      } else hi = m - 1
    }
    return ans >= 0 ? midLine[ans]! : undefined
  }

  let nextId = 1
  const open: Order[] = []
  const probes: { order: Order; rec: ProbeRecord }[] = []
  const entryStats = { placed: 0, filled: 0, expired: 0, levelRemoved: 0, levelReduced: 0, byCross: 0 }
  const roundTrips: RoundTrip[] = []
  const entryFills: SimResult['entryFills'] = []
  /** Every strategy entry fill as it happens, whether or not its round trip completes. */
  const rawEntryFills: { side: Side; tick: number; at: number; queueAtPlace: number; fillBy: 'trade' | 'cross' }[] = []
  const gridTimes: number[] = []
  const signalTimes: { buy: number[]; sell: number[] } = { buy: [], sell: [] }

  // Strategy state (single slot).
  type Pos = { side: Side; signalAt: number; entry: Order; exit?: Order; entryTick?: number; entryAt?: number; reprices: number }
  let pos: Pos | null = null

  const makerPrice = (side: Side, book: Book) =>
    side === 'buy' ? Math.max(book.bestBid, Math.min(book.bestBid + 1, book.bestAsk - 1)) : Math.min(book.bestAsk, Math.max(book.bestAsk - 1, book.bestBid + 1))

  const place = (role: Role, side: Side, tick: number, book: Book, t: number, decile: number): Order => {
    const queue = side === 'buy' ? book.qty('bid', tick) : book.qty('ask', tick)
    const o: Order = { id: nextId++, role, side, tick, size: p.sizeQty, filled: 0, queueAhead: queue, queueAtPlace: queue, placedAt: t, decile, status: 'open' }
    open.push(o)
    return o
  }
  const close = (o: Order, why: EndReason) => {
    o.status = why
    const i = open.indexOf(o)
    if (i >= 0) open.splice(i, 1)
  }
  const fill = (o: Order, t: number, by: 'trade' | 'cross') => {
    o.filled = o.size
    o.fillAt = t
    o.fillBy = by
    close(o, 'filled')
    onFilled(o)
  }

  const onFilled = (o: Order) => {
    if (o.role === 'probe') return // markouts computed after the run
    if (!pos) return
    if (o.role === 'entry' && pos.entry === o) {
      entryStats.filled++
      if (o.fillBy === 'cross') entryStats.byCross++
      rawEntryFills.push({ side: o.side, tick: o.tick, at: o.fillAt!, queueAtPlace: o.queueAtPlace, fillBy: o.fillBy! })
      pos.entryTick = o.tick
      pos.entryAt = o.fillAt!
      const book = currentBook!
      const target = o.side === 'buy' ? Math.max(o.tick + p.exitTicks, book.bestBid + 1) : Math.min(o.tick - p.exitTicks, book.bestAsk - 1)
      pos.exit = place('exit', o.side === 'buy' ? 'sell' : 'buy', target, book, o.fillAt!, -1)
      return
    }
    if (o.role === 'exit' && pos.exit === o) finishRoundTrip(o.tick, o.fillAt!, 'maker')
  }

  const finishRoundTrip = (exitTick: number, exitAt: number, exitType: RoundTrip['exitType']) => {
    const ps = pos!
    const dir = ps.side === 'buy' ? 1 : -1
    const fee = exitType === 'maker' ? p.makerFeeBps : p.takerFeeBps
    const pnlBps = bps(dir * (exitTick - ps.entryTick!), ps.entryTick!) - p.makerFeeBps - fee
    roundTrips.push({
      side: ps.side,
      signalAt: ps.signalAt,
      entryAt: ps.entryAt!,
      entryTick: ps.entryTick!,
      exitAt,
      exitTick,
      exitType,
      reprices: ps.reprices,
      entryQueueAtPlace: ps.entry.queueAtPlace,
      entryFillBy: ps.entry.fillBy!,
      pnlBps,
      takerBaselineBps: null,
      takerBaselineNoFeeBps: null,
    })
    pos = null
  }

  let currentBook: Book | null = null

  const onGrid = (t: number, book: Book) => {
    currentBook = book
    gridTimes.push(t)
    const obi = book.obi1()
    const decile = decileOf(obi, p.obiCuts)

    // Probes: independent entry-only buy and sell at every grid tick.
    for (const side of ['buy', 'sell'] as const) {
      const o = place('probe', side, makerPrice(side, book), book, t, decile)
      probes.push({ order: o, rec: { side, decile, queueAtPlace: o.queueAtPlace, outcome: 'expired' } })
    }

    // Timeouts / repricing for the strategy.
    if (pos) {
      if (!pos.exit && pos.entry.status === 'open' && t - pos.entry.placedAt >= p.entryTimeoutS * 1_000) {
        close(pos.entry, 'expired')
        entryStats.expired++
        pos = null
      } else if (pos.exit) {
        const exit = pos.exit
        if (t - pos.entryAt! >= p.maxHoldS * 1_000) {
          if (exit.status === 'open') close(exit, 'replaced')
          finishRoundTrip(pos.side === 'buy' ? book.bestBid : book.bestAsk, t, 'taker-forced')
        } else if (exit.status !== 'open' || t - exit.placedAt >= p.repriceS * 1_000) {
          // Re-price on schedule, or immediately if the exit lost its level (removed/reduced).
          if (exit.status === 'open') close(exit, 'replaced')
          pos.reprices++
          pos.exit = place('exit', exit.side, makerPrice(exit.side, book), book, t, -1)
        }
      }
    }

    // New signal (only when flat).
    if (!pos) {
      const side: Side | null = decile === 9 ? 'buy' : decile === 0 ? 'sell' : null
      if (side) {
        signalTimes[side].push(t)
        entryStats.placed++
        pos = { side, signalAt: t, entry: place('entry', side, makerPrice(side, book), book, t, decile), reprices: 0 }
      }
    } else if (decile === 9 || decile === 0) {
      signalTimes[decile === 9 ? 'buy' : 'sell'].push(t) // counted as a signal, but slot busy
    }

    // Probe expiry.
    for (const o of [...open]) if (o.role === 'probe' && t - o.placedAt >= p.entryTimeoutS * 1_000) close(o, 'expired')
  }

  const onDepth = (t: number, book: Book) => {
    currentBook = book
    if (book.valid()) midLine.push({ t, mid: book.mid(), bid: book.bestBid, ask: book.bestAsk })
    for (const o of [...open]) {
      if (o.status !== 'open') continue
      // Cross: the opposite best reached our price → an order at our price would have matched us.
      if ((o.side === 'buy' && book.bestAsk <= o.tick) || (o.side === 'sell' && book.bestBid >= o.tick)) {
        fill(o, t, 'cross')
        continue
      }
      const lvl = o.side === 'buy' ? book.qty('bid', o.tick) : book.qty('ask', o.tick)
      if (o.queueAhead > 0 && lvl === 0) {
        close(o, 'level-removed')
        if (o.role === 'entry' && pos?.entry === o) onEntryLost('levelRemoved')
      } else if (lvl < o.queueAhead) {
        if (p.onLevelReduced === 'cancel') {
          close(o, 'level-reduced')
          if (o.role === 'entry' && pos?.entry === o) onEntryLost('levelReduced')
        } else {
          o.queueAhead = lvl
        }
      }
    }
  }

  const onEntryLost = (k: 'levelRemoved' | 'levelReduced') => {
    entryStats[k]++
    pos = null
  }

  const onTrade = (e: Extract<SimEvent, { kind: 'trade' }>, book: Book) => {
    currentBook = book
    for (const o of [...open]) {
      if (o.status !== 'open') continue
      // A sell aggressor hits bids (fills our buys); a buy aggressor lifts asks (fills our sells).
      if ((o.side === 'buy') !== (e.side === 'sell')) continue
      const through = o.side === 'buy' ? e.tick < o.tick : e.tick > o.tick
      const atLevel = e.tick === o.tick
      if (!through && !atLevel) continue
      let vol = e.qty
      if (atLevel) {
        const used = Math.min(vol, o.queueAhead)
        o.queueAhead -= used
        vol -= used
      } else {
        o.queueAhead = 0 // traded through our price: everyone at our level, including us, was hit first
      }
      if (vol <= 0) continue
      o.filled += vol
      if (o.filled >= o.size) fill(o, e.t, 'trade')
    }
  }

  replay(events, p.gridMs, { onGrid, onDepth, onTrade })

  // Close out.
  let openAtEnd = 0
  for (const o of [...open]) close(o, 'end-of-data')
  if (pos) openAtEnd = 1

  /* ---- post-run measurements ---- */
  const H = p.horizonsS
  const lastT = midLine.at(-1)?.t ?? 0
  const markout = (side: Side, refTick: number, t: number) =>
    H.map((h) => {
      const s = at(t + h * 1_000)
      return s && t + h * 1_000 <= lastT ? bps((side === 'buy' ? 1 : -1) * (s.mid - refTick), refTick) : Number.NaN
    })
  const midMove = (side: Side, t: number) => {
    const s0 = at(t)
    return H.map((h) => {
      const s = at(t + h * 1_000)
      return s0 && s && t + h * 1_000 <= lastT ? bps((side === 'buy' ? 1 : -1) * (s.mid - s0.mid), s0.mid) : Number.NaN
    })
  }

  for (const { order, rec } of probes) {
    rec.outcome = order.status === 'open' ? 'end-of-data' : order.status
    if (order.status === 'filled') {
      rec.fillBy = order.fillBy!
      rec.markoutBps = markout(order.side, order.tick, order.fillAt!)
    }
  }

  // Entry fills of the strategy (all of them, incl. positions still open at the end):
  // markout vs fill price and mid move after the fill.
  for (const f of rawEntryFills) {
    entryFills.push({ side: f.side, queueAtPlace: f.queueAtPlace, fillBy: f.fillBy, markoutBps: markout(f.side, f.tick, f.at), midMoveBps: midMove(f.side, f.at) })
  }
  for (const rt of roundTrips) {
    // Taker baseline for the same signal: touch in at signal, touch out after repriceS, taker fees both legs.
    const s0 = at(rt.signalAt)
    const s1 = at(rt.signalAt + p.repriceS * 1_000)
    if (s0 && s1) {
      const gross = rt.side === 'buy' ? bps(s1.bid - s0.ask, s0.ask) : bps(s0.bid - s1.ask, s0.bid)
      rt.takerBaselineNoFeeBps = gross
      rt.takerBaselineBps = gross - 2 * p.takerFeeBps
    }
  }
  const unconditional = H.map((h) => gridTimes.map((t) => midMove('buy', t)[H.indexOf(h)]!).filter(Number.isFinite))
  const sig = (side: Side) => H.map((_, i) => signalTimes[side].map((t) => midMove(side, t)[i]!).filter(Number.isFinite))

  return {
    params: p,
    gridTicks: gridTimes.length,
    signals: { buy: signalTimes.buy.length, sell: signalTimes.sell.length },
    entries: entryStats,
    roundTrips,
    entryFills,
    probes: probes.map((x) => x.rec),
    unconditionalMidMoveBps: unconditional,
    signalMidMoveBps: { buy: sig('buy'), sell: sig('sell') },
    openAtEnd,
  }
}

/* ---------------- loading a recording ---------------- */

export async function loadEvents(dir: string, tickSize = DEFAULT_PARAMS.tickSize): Promise<SimEvent[]> {
  const meta = readMeta(dir)
  const lines = await readAllFrames(dir)
  const tick = (x: { toNumber(): number }) => Math.round(x.toNumber() / tickSize)
  const out: SimEvent[] = []
  for (const l of lines) {
    if (l.source === 'rest') {
      if (!l.path?.startsWith('/api/v3/depth')) continue
      const s = toSnapshot(meta.symbol, l.data)
      out.push({
        kind: 'snapshot',
        t: l.recvTs,
        lastUpdateId: s.lastUpdateId,
        bids: s.bids.map((x) => [tick(x.price), x.qty.toNumber()]),
        asks: s.asks.map((x) => [tick(x.price), x.qty.toNumber()]),
      })
      continue
    }
    if (l.source !== 'ws' || l.kind !== 'binary' || l.role !== 'active') continue
    const p = decodePush(new Uint8Array(Buffer.from(l.data, 'base64')))
    if (p.body.kind === 'aggreDepth') {
      out.push({
        kind: 'depth',
        t: p.sendTime ?? l.recvTs,
        from: p.body.fromVersion,
        to: p.body.toVersion,
        bids: p.body.bids.map((x) => [tick(x.price), x.qty.toNumber()]),
        asks: p.body.asks.map((x) => [tick(x.price), x.qty.toNumber()]),
      })
    } else if (p.body.kind === 'aggreDeals') {
      for (const d of p.body.deals) out.push({ kind: 'trade', t: d.time, tick: tick(d.price), qty: d.qty.toNumber(), side: d.side })
    }
  }
  return out
}

/* ---------------- report ---------------- */

const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null)
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Number.NaN)
const quant = (xs: number[], f: number) => {
  if (!xs.length) return Number.NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(f * (s.length - 1)))]!
}
const dist = (xs: number[]) => ({ n: xs.length, mean: r2(mean(xs)), p10: r2(quant(xs, 0.1)), p50: r2(quant(xs, 0.5)), p90: r2(quant(xs, 0.9)), profitablePct: r2((100 * xs.filter((x) => x > 1e-9).length) / (xs.length || 1)) })

export const MIN_FILLS_FOR_CONCLUSION = 30

export function summarize(session: string, r: SimResult) {
  const H = r.params.horizonsS
  const rts = r.roundTrips
  const pnl = rts.map((x) => x.pnlBps)
  const byExit = {
    maker: dist(rts.filter((x) => x.exitType === 'maker').map((x) => x.pnlBps)),
    takerForced: dist(rts.filter((x) => x.exitType === 'taker-forced').map((x) => x.pnlBps)),
  }
  const longOnly = dist(rts.filter((x) => x.side === 'buy').map((x) => x.pnlBps))
  const taker = rts.map((x) => x.takerBaselineBps).filter((x): x is number => x !== null)
  const takerNoFee = rts.map((x) => x.takerBaselineNoFeeBps).filter((x): x is number => x !== null)

  const perHorizon = (rows: number[][]) => Object.fromEntries(H.map((h, i) => [`${h}s`, r2(mean(rows[i] ?? []))]))
  const fillMarkout = H.map((_, i) => r.entryFills.map((f) => f.markoutBps[i]!).filter(Number.isFinite))
  const fillMidMove = H.map((_, i) => r.entryFills.map((f) => f.midMoveBps[i]!).filter(Number.isFinite))
  const sigMove = H.map((_, i) => [...r.signalMidMoveBps.buy[i]!, ...r.signalMidMoveBps.sell[i]!])

  const deciles = Array.from({ length: 10 }, (_, d) => {
    const row = (side: Side) => {
      const ps = r.probes.filter((x) => x.decile === d && x.side === side && x.outcome !== 'end-of-data')
      const filled = ps.filter((x) => x.outcome === 'filled')
      return {
        n: ps.length,
        fillPct: r2((100 * filled.length) / (ps.length || 1)),
        crossPct: r2((100 * filled.filter((x) => x.fillBy === 'cross').length) / (filled.length || 1)),
        markout: Object.fromEntries(H.map((h, i) => [`${h}s`, r2(mean(filled.map((x) => x.markoutBps![i]!).filter(Number.isFinite)))])),
      }
    }
    return { decile: d + 1, buy: row('buy'), sell: row('sell') }
  })

  const probeFilled = r.probes.filter((x) => x.outcome === 'filled')
  const probeUnfilled = r.probes.filter((x) => x.outcome !== 'filled' && x.outcome !== 'end-of-data')
  const qMult = (xs: ProbeRecord[]) => xs.map((x) => x.queueAtPlace / r.params.sizeQty)
  const queue = {
    filled: { n: probeFilled.length, zeroQueuePct: r2((100 * probeFilled.filter((x) => x.queueAtPlace === 0).length) / (probeFilled.length || 1)), sizeMultP50: r2(quant(qMult(probeFilled), 0.5)), sizeMultP90: r2(quant(qMult(probeFilled), 0.9)) },
    unfilled: { n: probeUnfilled.length, zeroQueuePct: r2((100 * probeUnfilled.filter((x) => x.queueAtPlace === 0).length) / (probeUnfilled.length || 1)), sizeMultP50: r2(quant(qMult(probeUnfilled), 0.5)), sizeMultP90: r2(quant(qMult(probeUnfilled), 0.9)) },
    strategyEntries: {
      n: r.entryFills.length,
      zeroQueuePct: r2((100 * r.entryFills.filter((x) => x.queueAtPlace === 0).length) / (r.entryFills.length || 1)),
      crossPct: r2((100 * r.entryFills.filter((x) => x.fillBy === 'cross').length) / (r.entryFills.length || 1)),
    },
    probeOutcomes: Object.fromEntries(['filled', 'expired', 'level-removed', 'level-reduced'].map((k) => [k, r.probes.filter((x) => x.outcome === k).length])),
  }

  return {
    session,
    params: { ...r.params, obiCuts: r.params.obiCuts.map((x) => r2(x)) },
    enoughData: rts.length >= MIN_FILLS_FOR_CONCLUSION,
    gridTicks: r.gridTicks,
    signals: r.signals,
    entries: r.entries,
    entryFillRatePct: r2((100 * r.entries.filled) / (r.entries.placed || 1)),
    roundTrips: { all: dist(pnl), byExit, longOnly, openAtEnd: r.openAtEnd, meanReprices: r2(mean(rts.map((x) => x.reprices))) },
    adverseSelection: {
      fillMarkoutVsFillPx: perHorizon(fillMarkout),
      fillMidMove: perHorizon(fillMidMove),
      signalMidMove: perHorizon(sigMove),
      unconditionalMidMove: perHorizon(r.unconditionalMidMoveBps),
    },
    takerBaseline: { withFees: dist(taker), noFees: dist(takerNoFee) },
    deciles,
    queue,
  }
}

export function humanReport(s: ReturnType<typeof summarize>): string {
  const L: string[] = []
  const f = (x: unknown) => (x === null || x === undefined ? '—' : String(x))
  L.push(`Passive-fill simulation — ${s.session}`)
  L.push(`  MODEL: FIFO queue, no cancellations ahead of us assumed; our orders never alter the recorded book.`)
  L.push(`         level reduced below our position → ${s.params.onLevelReduced}; 'cross' fills = opposite best reached our price.`)
  L.push(`         Sell-side entries assume XRP inventory (spot cannot short). OBI deciles are in-sample.`)
  if (!s.enoughData) L.push(`  !!! NOT ENOUGH DATA: ${s.roundTrips.all.n} round trips (< ${MIN_FILLS_FOR_CONCLUSION}). Do not draw conclusions.`)
  L.push('')
  L.push(`  Signals buy/sell: ${s.signals.buy}/${s.signals.sell}   entries placed ${s.entries.placed}, filled ${s.entries.filled} (${s.entryFillRatePct}%),`)
  L.push(`  expired ${s.entries.expired}, level-removed ${s.entries.levelRemoved}, level-reduced ${s.entries.levelReduced}, filled-by-cross ${s.entries.byCross}`)
  L.push('')
  L.push(`  Round-trip PnL (bps)       n    mean    p10    p50    p90  profitable`)
  const row = (name: string, d: { n: number; mean: unknown; p10: unknown; p50: unknown; p90: unknown; profitablePct: unknown }) =>
    L.push(`  ${name.padEnd(24)} ${String(d.n).padStart(4)} ${f(d.mean).padStart(7)} ${f(d.p10).padStart(6)} ${f(d.p50).padStart(6)} ${f(d.p90).padStart(6)}  ${f(d.profitablePct)}%`)
  row('all', s.roundTrips.all)
  row('maker exit', s.roundTrips.byExit.maker)
  row('forced taker exit', s.roundTrips.byExit.takerForced)
  row('long only', s.roundTrips.longOnly)
  row('taker baseline (fees)', s.takerBaseline.withFees)
  row('taker baseline (no fee)', s.takerBaseline.noFees)
  L.push('')
  L.push(`  Adverse selection (bps, + = favorable)       ${Object.keys(s.adverseSelection.fillMarkoutVsFillPx).map((k) => k.padStart(6)).join(' ')}`)
  for (const [k, v] of Object.entries(s.adverseSelection)) L.push(`  ${k.padEnd(44)} ${Object.values(v).map((x) => f(x).padStart(6)).join(' ')}`)
  L.push('')
  L.push(`  Probes by level-1 OBI decile (entry only, ${s.params.entryTimeoutS}s timeout; markout vs fill px)`)
  L.push(`  dec | buy n  fill%  cross%  mk1s  mk5s mk10s | sell n fill%  cross%  mk1s  mk5s mk10s`)
  for (const d of s.deciles) {
    const c = (x: typeof d.buy) => `${String(x.n).padStart(5)} ${f(x.fillPct).padStart(6)} ${f(x.crossPct).padStart(6)} ${Object.values(x.markout).map((m) => f(m).padStart(5)).join(' ')}`
    L.push(`  ${String(d.decile).padStart(3)} | ${c(d.buy)} | ${c(d.sell)}`)
  }
  L.push('')
  L.push(`  Queue ahead at placement (in multiples of our ${s.params.sizeQty} XRP size):`)
  L.push(`    filled   n=${s.queue.filled.n}  zero-queue ${s.queue.filled.zeroQueuePct}%  p50 ${s.queue.filled.sizeMultP50}x  p90 ${s.queue.filled.sizeMultP90}x`)
  L.push(`    unfilled n=${s.queue.unfilled.n}  zero-queue ${s.queue.unfilled.zeroQueuePct}%  p50 ${s.queue.unfilled.sizeMultP50}x  p90 ${s.queue.unfilled.sizeMultP90}x`)
  L.push(`    strategy entry fills n=${s.queue.strategyEntries.n}  zero-queue ${s.queue.strategyEntries.zeroQueuePct}%  by-cross ${s.queue.strategyEntries.crossPct}%`)
  L.push(`    probe outcomes: ${JSON.stringify(s.queue.probeOutcomes)}`)
  return L.join('\n')
}

/* ---------------- CLI ---------------- */

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'exit-ticks': { type: 'string' },
      'reprice-s': { type: 'string' },
      'max-hold-s': { type: 'string' },
      'entry-timeout-s': { type: 'string' },
      size: { type: 'string' },
      'taker-fee-bps': { type: 'string' },
      'on-level-reduced': { type: 'string' },
    },
  })
  const dir = positionals[0]
  if (!dir) throw new Error('usage: passive-fill-sim <sessionDir> [options]')
  const num = (v: string | undefined, d: number) => (v === undefined ? d : Number(v))
  const events = await loadEvents(path.resolve(dir))
  const base = DEFAULT_PARAMS
  const params: SimParams = {
    ...base,
    exitTicks: num(values['exit-ticks'], base.exitTicks),
    repriceS: num(values['reprice-s'], base.repriceS),
    maxHoldS: num(values['max-hold-s'], base.maxHoldS),
    entryTimeoutS: num(values['entry-timeout-s'], base.entryTimeoutS),
    sizeQty: num(values.size, base.sizeQty),
    takerFeeBps: num(values['taker-fee-bps'], base.takerFeeBps),
    onLevelReduced: values['on-level-reduced'] === 'advance' ? 'advance' : 'cancel',
    obiCuts: obiDecileCuts(events),
  }
  const session = path.basename(path.resolve(dir))
  const s = summarize(session, simulate(events, params))
  console.log(`[passive-fill-sim] ${JSON.stringify(s)}`)
  console.log(humanReport(s))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err))
    process.exit(1)
  })
}
