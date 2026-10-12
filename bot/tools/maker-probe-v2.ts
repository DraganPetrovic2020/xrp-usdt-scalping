/**
 * Maker probe v2 (LIVE-CAPABLE ANALYSIS TOOL — plain numbers; not a bot module).
 *
 *   pnpm --filter @xrp/bot maker-probe-v2              # dry run: simulated orders, real streamed prices
 *   pnpm --filter @xrp/bot maker-probe-v2 --live       # real LIMIT_MAKER orders
 *       [--hours 4] [--order-usd 2] [--margin-bps 15] [--cancel-edge-bps 10] [--pairs BNBUSD1,SOLUSD1,...]
 *
 * v1 found that 17/17 poor fills came from quotes resting > 2 s after fair had moved 13–27 bps.
 * v2 removes that staleness:
 *   - fair prices come from the 100 ms aggregated book-ticker STREAM (one WebSocket, ≤ 30 subscriptions)
 *   - every price update re-evaluates open orders; an order is cancelled IMMEDIATELY when its edge vs the
 *     current fair falls below cancelEdgeBps (or drifts beyond tooFarEdgeBps)
 *   - if a pair's data goes stale (> staleDataMs) or the stream drops, that pair's orders are cancelled
 *   - per fill it records how fair moved in the 1 s before the fill (jump vs drift) and whether our cancel
 *     was already in flight (race lost)
 * Placement, inventory, caps and cleanup follow v1: post-only orders via v1's mexcExchange (LIMIT_MAKER is the
 * only order type), buy-then-sell, coins already held are offered for sale (capped), probe* clientOrderIds,
 * cancel-and-verify on exit. Pre-registered verdict (small profit acceptable): fills ≥ 30, mean net edge after a
 * hypothetical hedge > 0 bps, projected $/day > 0.
 *
 * Writes bot/data/probes-v2/<UTC timestamp>/{events.ndjson, session.log, summary.json}.
 */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { MexcWsClient, mexcBookTickerChannel, mexcDealsChannel } from '../src/exchange/mexc-spot/ws-client.js'
import { ceilTo, floorTo, measureServerOffset, mexcExchange, publicGet, SignedClient, type BookTop, type MyTrade, type ProbeExchange } from './maker-probe.js'

/* ================= config ================= */

export interface V2Pair {
  symbol: string
  base: string
  quote: string
  baseLeg: string
  quoteLeg: string
  priceDecimals: number
  qtyDecimals: number
  minNotional: number
}

export interface V2Config {
  live: boolean
  durationMs: number
  orderUsd: number
  marginBps: number
  /** Cancel immediately when an order's edge vs the current fair drops below this. */
  cancelEdgeBps: number
  /** Cancel when the market moved away so far that the order is unlikely to fill. */
  tooFarEdgeBps: number
  placeThrottleMs: number
  staleDataMs: number
  maxOpenBuyUsd: number
  maxInventoryUsdPerPair: number
  maxFilledUsd: number
  hedgeFeeBps: number
  myTradesPollMs: number
  reconcileMs: number
  statusEveryMs: number
  maxErrorStreakMs: number
  thresholds: { minFills: number; minNetEdgeBps: number; minProjectedUsdPerDay: number }
}

export const DEFAULT_V2: V2Config = {
  live: false,
  durationMs: 4 * 3_600_000,
  orderUsd: 2,
  marginBps: 15,
  cancelEdgeBps: 10,
  tooFarEdgeBps: 25,
  placeThrottleMs: 2_000,
  staleDataMs: 3_000,
  maxOpenBuyUsd: 12,
  maxInventoryUsdPerPair: 6,
  maxFilledUsd: 200,
  hedgeFeeBps: 5,
  myTradesPollMs: 5_000,
  reconcileMs: 15_000,
  statusEveryMs: 60_000,
  maxErrorStreakMs: 180_000,
  thresholds: { minFills: 30, minNetEdgeBps: 0, minProjectedUsdPerDay: 0 },
}

export const DEFAULT_V2_SYMBOLS = ['BNBUSD1', 'SOLUSD1', 'XRPUSD1', 'DOGEUSD1', 'TRXUSD1', 'LITUSDC', 'ZECUSDC', 'NEARUSDC']

/* ================= engine ================= */

type Side = 'BUY' | 'SELL'
type OrderState = 'placing' | 'open' | 'cancelling' | 'closed'

interface Order {
  clientOrderId: string
  orderId?: string
  symbol: string
  side: Side
  price: number
  qty: number
  fairAtPlace: number
  placedAt: number
  openAt?: number
  closedAt?: number
  state: OrderState
  cancelReason?: string
  cancelRequestedAt?: number
}

interface FillRec {
  id: string
  symbol: string
  side: Side
  price: number
  qty: number
  usd: number
  isMaker: boolean
  commission: number
  commissionAsset: string
  /** Local-clock time of the fill (exchange time converted with the measured offset). */
  t: number
  restMs: number | null
  fairAtFill: number | null
  /** + = fair moved in our favour over the second before the fill; − = adverse. */
  fairMove1sBps: number | null
  raceLost: boolean
  hedgeCostBps: number | null
}

export interface V2Deps {
  /** null = dry run (orders simulated locally, no signed calls). */
  ex: ProbeExchange | null
  marketPublic: Pick<ProbeExchange, 'bookTop'>
  now: () => number
  log: (msg: string) => void
  event: (e: Record<string, unknown>) => void
  /** Exchange time minus local time (ms), to align exchange timestamps with our clock. */
  serverOffsetMs: number
}

export class MakerProbeV2 {
  private readonly tops = new Map<string, { top: BookTop; t: number }>()
  private readonly fairLine = new Map<string, { t: number; fair: number }[]>()
  private readonly orders = new Map<string, Order>()
  private readonly fills = new Map<string, FillRec>()
  private readonly publicTrades = new Map<string, { t: number; price: number; qty: number; isBuyerMaker: boolean }[]>()
  private readonly inventory = new Map<string, number>()
  private readonly startingInventory = new Map<string, number>()
  private readonly lastPlace = new Map<string, number>()
  private readonly pending = new Set<Promise<unknown>>()
  private readonly cancelLatencies: number[] = []
  private readonly cancelReasons = new Map<string, number>()
  /** Per pair: orders open or closed within the last few seconds (for eligibility on deal arrival). */
  private readonly recentOrders = new Map<string, Order[]>()
  private readonly eligibleUsd = new Map<string, number>()
  private readonly lastFillT = new Map<string, number>()
  /** One snapshot of all free balances; refreshed after 10 s, or (at most once per second) when marked dirty. */
  private balances: { t: number; free: Record<string, number>; dirty: boolean } | null = null
  /** No placement on this pair|side before this time (after a rejection). */
  private readonly backoffUntil = new Map<string, number>()
  private readonly lastSkipLog = new Map<string, number>()
  private filledUsd = 0
  private seq = 0
  private lastMyTrades = Number.NEGATIVE_INFINITY
  private lastReconcile = Number.NEGATIVE_INFINITY
  private lastStatus: number
  private errorSince: number | null = null
  private marketDown = false
  stopReason = ''
  readonly startedAt: number
  /** Exchange time minus local time (ms); updated by periodic re-syncs. */
  private serverOffsetMs: number
  /** Set when a signed call failed on recvWindow/timestamp: the caller should re-sync the clock now. */
  private resyncRequested = false

  constructor(
    readonly cfg: V2Config,
    readonly pairs: V2Pair[],
    private readonly d: V2Deps,
  ) {
    this.startedAt = d.now()
    this.lastStatus = this.startedAt
    this.serverOffsetMs = d.serverOffsetMs
    for (const p of pairs) {
      this.inventory.set(p.symbol, 0)
      this.fairLine.set(p.symbol, [])
      this.publicTrades.set(p.symbol, [])
    }
  }

  get stopping(): boolean {
    return this.stopReason !== ''
  }

  setServerOffset(ms: number): void {
    this.serverOffsetMs = ms
  }

  /** True once after a recvWindow/timestamp error; the caller then re-measures the clock offset. */
  consumeResyncRequest(): boolean {
    const r = this.resyncRequested
    this.resyncRequested = false
    return r
  }

  requestStop(reason: string): void {
    if (this.stopping) return
    this.stopReason = reason
    this.d.log(`stop requested: ${reason}`)
  }

  /** Symbols to stream: book ticker for every pair and leg, deals for every pair. */
  channels(): string[] {
    const syms = new Set<string>()
    for (const p of this.pairs) [p.symbol, p.baseLeg, p.quoteLeg].forEach((s) => syms.add(s))
    return [...[...syms].map((s) => mexcBookTickerChannel(s)), ...this.pairs.map((p) => mexcDealsChannel(p.symbol))]
  }

  /* ---------- market data (synchronous handlers; order actions are fire-and-forget) ---------- */

  onTop(symbol: string, top: BookTop): void {
    if (!(top.bid > 0 && top.ask > top.bid)) return
    const t = this.d.now()
    this.tops.set(symbol, { top, t })
    for (const p of this.pairs) {
      if (p.symbol !== symbol && p.baseLeg !== symbol && p.quoteLeg !== symbol) continue
      const fair = this.currentFair(p)
      if (fair === null) continue
      const line = this.fairLine.get(p.symbol)!
      if (line.at(-1)?.fair !== fair) line.push({ t, fair })
      this.react(p, fair)
    }
  }

  /**
   * side = aggressor side. Exchange time is converted to local time. Eligibility (an aggressor traded at or
   * through one of our resting prices) is evaluated on arrival against orders open at the trade's time —
   * deals arrive within a few hundred ms, so recently closed orders are included.
   */
  onDeal(symbol: string, deal: { time: number; price: number; qty: number; side: 'buy' | 'sell' }): void {
    const t = deal.time - this.serverOffsetMs
    const isBuyerMaker = deal.side === 'sell'
    this.publicTrades.get(symbol)?.push({ t, price: deal.price, qty: deal.qty, isBuyerMaker })
    const recent = (this.recentOrders.get(symbol) ?? []).filter((o) => o.closedAt === undefined || o.closedAt >= this.d.now() - 5_000)
    this.recentOrders.set(symbol, recent)
    const hit = recent.some(
      (o) => o.openAt !== undefined && t >= o.openAt && (o.closedAt === undefined || t <= o.closedAt) && (o.side === 'BUY' ? isBuyerMaker && deal.price <= o.price : !isBuyerMaker && deal.price >= o.price),
    )
    if (hit) this.eligibleUsd.set(symbol, (this.eligibleUsd.get(symbol) ?? 0) + deal.price * deal.qty * this.quoteUsd(symbol))
  }

  /** Stream down or reconnecting: cancel everything (we cannot see the market). */
  setMarketDown(down: boolean, reason: string): void {
    if (down === this.marketDown) return
    this.marketDown = down
    this.d.log(`market data ${down ? 'DOWN' : 'up'}: ${reason}`)
    if (down) for (const o of this.liveOrders()) this.cancel(o, 'market data down')
  }

  /** Fast path: on every fair update, cancel orders whose edge vs the CURRENT fair is no longer acceptable. */
  private react(p: V2Pair, fair: number): void {
    for (const o of this.liveOrders()) {
      if (o.symbol !== p.symbol || o.state !== 'open') continue
      const edge = edgeBps(o.side, o.price, fair)
      if (edge < this.cfg.cancelEdgeBps) this.cancel(o, 'edge below threshold')
      else if (edge > this.cfg.tooFarEdgeBps) this.cancel(o, 'too far from fair')
    }
  }

  private currentFair(p: V2Pair): number | null {
    const a = this.tops.get(p.baseLeg)
    const b = this.tops.get(p.quoteLeg)
    if (!a || !b) return null
    return mid(a.top) / mid(b.top)
  }

  private fresh(p: V2Pair, t: number): boolean {
    return [p.symbol, p.baseLeg, p.quoteLeg].every((s) => {
      const x = this.tops.get(s)
      return x !== undefined && t - x.t <= this.cfg.staleDataMs
    })
  }

  fairAt(symbol: string, t: number): number | null {
    const line = this.fairLine.get(symbol)
    if (!line?.length) return null
    let lo = 0
    let hi = line.length - 1
    let ans = -1
    while (lo <= hi) {
      const m = (lo + hi) >> 1
      if (line[m]!.t <= t) {
        ans = m
        lo = m + 1
      } else hi = m - 1
    }
    return ans >= 0 ? line[ans]!.fair : null
  }

  /* ---------- periodic work (call ~every second; awaitable) ---------- */

  async start(): Promise<void> {
    if (!this.d.ex) return
    for (const p of this.pairs) {
      for (const o of await this.d.ex.openOrders(p.symbol)) {
        if (!o.clientOrderId?.startsWith('probe')) continue
        this.d.log(`cancelling leftover ${o.clientOrderId} on ${p.symbol}`)
        await this.d.ex.cancel(p.symbol, o.clientOrderId)
      }
    }
    for (const p of this.pairs) {
      const top = await this.d.marketPublic.bookTop(p.baseLeg)
      const q = await this.d.marketPublic.bookTop(p.quoteLeg)
      const fair = mid(top) / mid(q)
      const free = await this.d.ex.freeBalance(p.base)
      const seeded = floorTo(Math.min(free, this.cfg.maxInventoryUsdPerPair / (fair * mid(q))), p.qtyDecimals)
      this.startingInventory.set(p.symbol, seeded)
      if (seeded > 0) {
        this.inventory.set(p.symbol, seeded)
        this.d.log(`starting inventory ${p.symbol}: ${seeded} ${p.base} (free ${free}, cap $${this.cfg.maxInventoryUsdPerPair}) will be offered for sale`)
      }
    }
  }

  async tick(): Promise<void> {
    const t = this.d.now()
    try {
      // Stale-data guard.
      for (const p of this.pairs) {
        if (this.fresh(p, t)) continue
        for (const o of this.liveOrders()) if (o.symbol === p.symbol) this.cancel(o, 'stale market data')
      }
      if (this.d.ex && t - this.lastMyTrades >= this.cfg.myTradesPollMs) {
        await this.pollMyTrades()
        this.lastMyTrades = t
      }
      if (this.d.ex && t - this.lastReconcile >= this.cfg.reconcileMs) {
        await this.reconcile()
        this.lastReconcile = t
      }
      if (!this.stopping && !this.marketDown) await this.placeWanted(t)
      this.errorSince = null
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/recvWindow|timestamp/i.test(msg)) this.resyncRequested = true
      this.errorSince ??= t
      const streak = t - this.errorSince
      this.d.log(`iteration error (streak ${(streak / 1000).toFixed(0)} s, continuing): ${msg}`)
      if (streak >= this.cfg.maxErrorStreakMs) this.requestStop(`errors persisted ${(streak / 1000).toFixed(0)} s: ${msg}`)
    }
    if (t - this.lastStatus >= this.cfg.statusEveryMs) {
      this.lastStatus = t
      this.d.log(this.statusLine())
    }
    if (this.filledUsd >= this.cfg.maxFilledUsd) this.requestStop(`cumulative filled notional $${this.filledUsd.toFixed(2)} ≥ cap $${this.cfg.maxFilledUsd}`)
    if (t - this.startedAt >= this.cfg.durationMs) this.requestStop('duration elapsed')
  }

  /** Wait for in-flight order calls; then cancel everything and verify (live). */
  async shutdown(): Promise<void> {
    await this.flush()
    for (const o of this.liveOrders()) this.cancel(o, 'shutdown')
    await this.flush()
    if (!this.d.ex) return
    for (let attempt = 1; attempt <= 3; attempt++) {
      let remaining = 0
      for (const p of this.pairs) {
        try {
          for (const o of (await this.d.ex.openOrders(p.symbol)).filter((x) => x.clientOrderId?.startsWith('probe'))) {
            await this.d.ex.cancel(p.symbol, o.clientOrderId).catch((e: unknown) => this.d.log(`cancel ${o.clientOrderId} failed: ${String(e)}`))
          }
          remaining += (await this.d.ex.openOrders(p.symbol)).filter((x) => x.clientOrderId?.startsWith('probe')).length
        } catch (err) {
          remaining++
          this.d.log(`cleanup ${p.symbol} failed: ${String(err)}`)
        }
      }
      if (remaining === 0) {
        this.d.log('cleanup: no probe orders remain open')
        await this.pollMyTrades().catch((e: unknown) => this.d.log(`final myTrades failed: ${String(e)}`))
        return
      }
      this.d.log(`cleanup attempt ${attempt}: ${remaining} still open; retrying`)
    }
    this.d.log('!!! CLEANUP INCOMPLETE — check open orders on MEXC manually')
  }

  async flush(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending])
  }

  /* ---------- orders ---------- */

  private liveOrders(): Order[] {
    return [...this.orders.values()].filter((o) => o.state === 'open' || o.state === 'placing')
  }

  private track(p: Promise<unknown>): void {
    const q = p.catch((err: unknown) => this.d.log(`order call failed: ${String(err)}`)).finally(() => this.pending.delete(q))
    this.pending.add(q)
  }

  private cancel(o: Order, reason: string): void {
    if (o.state === 'cancelling' || o.state === 'closed') return
    if (o.state === 'placing') {
      o.cancelReason = reason // cancel as soon as placement returns
      return
    }
    o.state = 'cancelling'
    o.cancelReason = reason
    o.cancelRequestedAt = this.d.now()
    this.cancelReasons.set(reason, (this.cancelReasons.get(reason) ?? 0) + 1)
    if (!this.d.ex) {
      this.close(o)
      return
    }
    const ex = this.d.ex
    this.track(
      ex
        .cancel(o.symbol, o.clientOrderId)
        .catch((err: unknown) => this.d.log(`cancel ${o.clientOrderId} (${reason}) failed (may be filled): ${String(err)}`))
        .finally(() => {
          this.cancelLatencies.push(this.d.now() - o.cancelRequestedAt!)
          this.close(o)
        }),
    )
  }

  private close(o: Order): void {
    o.state = 'closed'
    o.closedAt = this.d.now()
    this.markBalancesDirty() // funds released (cancel) or converted (fill)
    this.d.event({ type: 'closed', clientOrderId: o.clientOrderId, symbol: o.symbol, side: o.side, reason: o.cancelReason ?? 'exchange', at: o.closedAt })
  }

  private openBuyUsd(): number {
    return this.liveOrders()
      .filter((o) => o.side === 'BUY')
      .reduce((s, o) => s + o.price * o.qty * this.quoteUsd(o.symbol), 0)
  }

  private quoteUsd(symbol: string): number {
    const p = this.pairs.find((x) => x.symbol === symbol)
    const q = p && this.tops.get(p.quoteLeg)
    return q ? mid(q.top) : 1
  }

  private async placeWanted(t: number): Promise<void> {
    for (const p of this.pairs) {
      if (!this.fresh(p, t)) continue
      const fair = this.currentFair(p)
      const thin = this.tops.get(p.symbol)?.top
      if (fair === null || !thin) continue
      const qUsd = this.quoteUsd(p.symbol)
      const inv = this.inventory.get(p.symbol) ?? 0
      const has = (side: Side) => this.liveOrders().some((o) => o.symbol === p.symbol && o.side === side)
      const throttled = (side: Side) =>
        t - (this.lastPlace.get(`${p.symbol}|${side}`) ?? Number.NEGATIVE_INFINITY) < this.cfg.placeThrottleMs || t < (this.backoffUntil.get(`${p.symbol}|${side}`) ?? 0)

      // BUY
      if (!has('BUY') && !throttled('BUY') && inv * fair * qUsd + this.cfg.orderUsd <= this.cfg.maxInventoryUsdPerPair) {
        const tick = 10 ** -p.priceDecimals
        const price = floorTo(Math.min(fair * (1 - this.cfg.marginBps / 1e4), thin.ask - tick), p.priceDecimals)
        const qty = floorTo(this.cfg.orderUsd / qUsd / price, p.qtyDecimals)
        const usd = price * qty * qUsd
        if (qty > 0 && price * qty >= p.minNotional && edgeBps('BUY', price, fair) >= this.cfg.cancelEdgeBps && this.openBuyUsd() + usd <= this.cfg.maxOpenBuyUsd) {
          // Only send the order if the free quote balance covers it (no API call wasted on a sure rejection).
          const freeQuote = this.d.ex ? await this.freeBalance(p.quote, t) : Number.POSITIVE_INFINITY
          const reserved = this.reservedQuote(p.quote)
          const available = freeQuote - reserved
          if (available >= price * qty * 1.001) this.place(p, 'BUY', price, qty, fair, t)
          else
            this.logSkip(
              p.symbol,
              t,
              `skip BUY ${p.symbol}: free ${p.quote} ${freeQuote}${reserved > 0 ? ` − ${reserved.toFixed(4)} reserved` : ''} < ${(price * qty).toFixed(4)}`,
            )
        }
      }
      // SELL whatever inventory we hold (limited by the free balance when live).
      if (!has('SELL') && !throttled('SELL') && inv > 0) {
        let qty = floorTo(inv, p.qtyDecimals)
        if (this.d.ex) qty = Math.min(qty, floorTo(await this.freeBalance(p.base, t), p.qtyDecimals))
        const tick = 10 ** -p.priceDecimals
        const price = ceilTo(Math.max(fair * (1 + this.cfg.marginBps / 1e4), thin.bid + tick), p.priceDecimals)
        if (qty > 0 && price * qty >= p.minNotional && edgeBps('SELL', price, fair) >= this.cfg.cancelEdgeBps) this.place(p, 'SELL', price, qty, fair, t)
      }
    }
  }

  /**
   * Free balance from a shared snapshot of ALL balances (one account call). Refreshed when older than 10 s,
   * or when marked dirty (we placed/closed a buy, got a fill or a rejection) — but at most once per second,
   * which keeps account calls well inside MEXC's request-weight budget.
   */
  private async freeBalance(asset: string, t: number): Promise<number> {
    const b = this.balances
    const stale = !b || t - b.t >= 10_000 || (b.dirty && t - b.t >= 1_000)
    if (stale) {
      const ex = this.d.ex!
      const free = ex.freeBalances ? await ex.freeBalances() : { [asset]: await ex.freeBalance(asset) }
      this.balances = { t, free, dirty: false }
    }
    return this.balances!.free[asset] ?? 0
  }

  /**
   * Quote funds committed to BUY orders that the balance snapshot may not reflect yet: orders still being
   * placed, or placed within 2 s before the snapshot was taken (or after it). Without this, two pairs sharing a
   * quote asset could both "see" the same free balance in one tick and the second order would be rejected.
   * Conservative by design: if an order was already locked when the snapshot was taken, it is counted twice
   * until the snapshot is refreshed (≤ 1 s later when dirty, ≤ 10 s otherwise).
   */
  private reservedQuote(quote: string): number {
    if (!this.balances) return 0
    const since = this.balances.t - 2_000
    let sum = 0
    for (const o of this.orders.values()) {
      if (o.side !== 'BUY' || o.state === 'closed' || o.placedAt < since) continue
      const p = this.pairs.find((x) => x.symbol === o.symbol)
      if (p?.quote === quote) sum += o.price * o.qty
    }
    return sum
  }

  private markBalancesDirty(): void {
    if (this.balances) this.balances.dirty = true
  }

  /** Log a skipped placement at most once per minute per pair (no log spam). */
  private logSkip(symbol: string, t: number, msg: string): void {
    if (t - (this.lastSkipLog.get(symbol) ?? Number.NEGATIVE_INFINITY) < 60_000) return
    this.lastSkipLog.set(symbol, t)
    this.d.log(msg)
  }

  private place(p: V2Pair, side: Side, price: number, qty: number, fair: number, t: number): void {
    const o: Order = {
      clientOrderId: `probe2${Date.now().toString(36)}${(this.seq++).toString(36)}`,
      symbol: p.symbol,
      side,
      price,
      qty,
      fairAtPlace: fair,
      placedAt: t,
      state: 'placing',
    }
    this.orders.set(o.clientOrderId, o)
    this.recentOrders.set(p.symbol, [...(this.recentOrders.get(p.symbol) ?? []), o])
    this.lastPlace.set(`${p.symbol}|${side}`, t)
    const req = { symbol: p.symbol, side, price: price.toFixed(p.priceDecimals), quantity: qty.toFixed(p.qtyDecimals), clientOrderId: o.clientOrderId }
    const edge = edgeBps(side, price, fair)
    if (!this.d.ex) {
      o.state = 'open'
      o.openAt = t
      this.d.event({ type: 'dryPlace', ...req, fair, edgeBps: edge })
      return
    }
    const ex = this.d.ex
    this.track(
      ex.placeLimitMaker(req).then(
        ({ orderId }) => {
          o.orderId = orderId
          o.state = 'open'
          o.openAt = this.d.now()
          this.markBalancesDirty() // funds are now locked in this order
          this.d.event({ type: 'place', ...req, orderId, fair, edgeBps: edge, at: o.openAt })
          // A cancel requested while placing, or a fair move during placement, applies now.
          if (o.cancelReason) this.cancel(o, o.cancelReason)
          else {
            const f = this.currentFair(p)
            if (f !== null) this.react(p, f)
          }
        },
        (err: unknown) => {
          // A timed-out placement may still have reached the exchange; reconcile() adopts it.
          o.state = 'closed'
          o.closedAt = this.d.now()
          // Back off this pair/side: 60 s after a balance rejection, 10 s after anything else.
          const insufficient = /insufficient/i.test(String(err))
          this.backoffUntil.set(`${p.symbol}|${side}`, this.d.now() + (insufficient ? 60_000 : 10_000))
          this.markBalancesDirty()
          this.d.event({ type: 'placeRejected', ...req, error: String(err) })
          this.d.log(`place rejected ${side} ${p.symbol} @ ${req.price} (backing off ${insufficient ? 60 : 10} s): ${String(err)}`)
        },
      ),
    )
  }

  private async reconcile(): Promise<void> {
    const ex = this.d.ex!
    for (const p of this.pairs) {
      const listed = await ex.openOrders(p.symbol)
      const ids = new Set(listed.map((o) => o.clientOrderId))
      for (const o of listed) {
        if (!o.clientOrderId?.startsWith('probe')) continue
        const known = this.orders.get(o.clientOrderId)
        if (known && known.state !== 'closed') continue
        if (known?.state === 'closed' && known.orderId) {
          // We consider it closed but the exchange still lists it (a cancel that failed): cancel again.
          this.d.log(`re-cancelling ${o.clientOrderId}: closed locally but still open on the exchange`)
          await ex.cancel(p.symbol, o.clientOrderId).catch((e: unknown) => this.d.log(`re-cancel failed: ${String(e)}`))
          continue
        }
        // Unknown, or a placement that timed out but reached the exchange: adopt it.
        const fair = this.currentFair(p) ?? o.price
        const q: Order = { clientOrderId: o.clientOrderId, orderId: o.orderId, symbol: p.symbol, side: o.side, price: o.price, qty: o.origQty, fairAtPlace: fair, placedAt: this.d.now(), openAt: this.d.now(), state: 'open' }
        this.orders.set(q.clientOrderId, q)
        this.recentOrders.set(p.symbol, [...(this.recentOrders.get(p.symbol) ?? []), q])
        this.d.log(`adopted unknown probe order ${o.clientOrderId} (${o.side} ${o.origQty} @ ${o.price})`)
        this.react(p, fair)
      }
      for (const o of this.liveOrders()) {
        if (o.symbol === p.symbol && o.state === 'open' && !ids.has(o.clientOrderId)) this.close(o)
      }
    }
  }

  private async pollMyTrades(): Promise<void> {
    const ex = this.d.ex!
    for (const p of this.pairs) {
      // Ask from just before the last fill we saw (the endpoint returns a limited page).
      const from = (this.lastFillT.get(p.symbol) ?? this.startedAt) + this.serverOffsetMs - 60_000
      const ts: MyTrade[] = await ex.myTrades(p.symbol, from)
      for (const tr of ts) {
        if (this.fills.has(tr.id)) continue
        const o = [...this.orders.values()].find((x) => x.orderId === tr.orderId)
        if (!o) continue
        const tLocal = tr.time - this.serverOffsetMs
        const fairAtFill = this.fairAt(p.symbol, tLocal)
        const fairBefore = this.fairAt(p.symbol, tLocal - 1_000)
        const sign = tr.isBuyer ? 1 : -1
        const qUsd = this.quoteUsd(p.symbol)
        const rec: FillRec = {
          id: tr.id,
          symbol: p.symbol,
          side: tr.isBuyer ? 'BUY' : 'SELL',
          price: tr.price,
          qty: tr.qty,
          usd: tr.price * tr.qty * qUsd,
          isMaker: tr.isMaker,
          commission: tr.commission,
          commissionAsset: tr.commissionAsset,
          t: tLocal,
          restMs: o.openAt !== undefined ? tLocal - o.openAt : null,
          fairAtFill,
          fairMove1sBps: fairAtFill !== null && fairBefore !== null ? (sign * (fairAtFill - fairBefore) * 1e4) / fairBefore : null,
          raceLost: o.cancelRequestedAt !== undefined && o.cancelRequestedAt <= tLocal + 250,
          hedgeCostBps: this.hedgeCost(p),
        }
        this.fills.set(tr.id, rec)
        this.lastFillT.set(p.symbol, Math.max(this.lastFillT.get(p.symbol) ?? 0, tLocal))
        this.markBalancesDirty()
        this.inventory.set(p.symbol, (this.inventory.get(p.symbol) ?? 0) + sign * tr.qty - (tr.commissionAsset === p.base ? tr.commission : 0))
        this.filledUsd += rec.usd
        this.d.event({ type: 'fill', ...rec })
        this.d.log(
          `FILL ${p.symbol} ${rec.side} ${tr.qty} @ ${tr.price} (rest ${rec.restMs === null ? '?' : (rec.restMs / 1000).toFixed(1)}s, ` +
            `edge ${rec.fairAtFill === null ? 'n/a' : edgeBps(rec.side, rec.price, rec.fairAtFill).toFixed(1)} bps, fair 1s before ${fmtS(rec.fairMove1sBps)} bps${rec.raceLost ? ', RACE LOST' : ''}); filled total $${this.filledUsd.toFixed(2)}`,
        )
      }
    }
  }

  private hedgeCost(p: V2Pair): number | null {
    const a = this.tops.get(p.baseLeg)?.top
    const b = this.tops.get(p.quoteLeg)?.top
    if (!a || !b) return null
    const half = (x: BookTop) => ((x.ask - x.bid) / mid(x) / 2) * 1e4
    return this.cfg.hedgeFeeBps + half(a) + half(b)
  }

  /* ---------- reporting ---------- */

  summary() {
    const now = this.d.now()
    const hours = (now - this.startedAt) / 3_600_000
    const mean = (xs: (number | null)[]) => {
      const v = xs.filter((x): x is number => x !== null && Number.isFinite(x))
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
    }
    const allOrders = [...this.orders.values()]
    const perPair = this.pairs.map((p) => {
      const fills = [...this.fills.values()].filter((f) => f.symbol === p.symbol)
      const os = allOrders.filter((o) => o.symbol === p.symbol && o.openAt !== undefined)
      const eligibleUsd = this.eligibleUsd.get(p.symbol) ?? 0
      const stats = fills.map((f) => {
        const edge = f.fairAtFill === null ? null : edgeBps(f.side, f.price, f.fairAtFill)
        const mk = (h: number) => {
          const fair = this.fairAt(p.symbol, f.t + h)
          return fair === null || f.t + h > now ? null : ((f.side === 'BUY' ? 1 : -1) * (fair - f.price) * 1e4) / f.price
        }
        return { edge, net: edge === null || f.hedgeCostBps === null ? null : edge - f.hedgeCostBps, mk1: mk(1_000), mk10: mk(10_000), mk60: mk(60_000), jump: f.fairMove1sBps !== null && f.fairMove1sBps < -5, race: f.raceLost, usd: f.usd }
      })
      const usd = fills.reduce((s, f) => s + f.usd, 0)
      return {
        symbol: p.symbol,
        placements: os.length,
        fills: fills.length,
        ourFilledUsd: usd,
        eligiblePrintUsd: eligibleUsd,
        interceptionPct: eligibleUsd > 0 ? (100 * usd) / eligibleUsd : null,
        meanEdgeBps: mean(stats.map((s) => s.edge)),
        meanNetEdgeBps: mean(stats.map((s) => s.net)),
        meanMarkout: { '1s': mean(stats.map((s) => s.mk1)), '10s': mean(stats.map((s) => s.mk10)), '60s': mean(stats.map((s) => s.mk60)) },
        fillsAfterJump: stats.filter((s) => s.jump).length,
        fillsRaceLost: stats.filter((s) => s.race).length,
        commissions: [...new Set(fills.map((f) => `${f.commission} ${f.commissionAsset}`))],
        allMaker: fills.every((f) => f.isMaker),
        startingInventoryBase: this.startingInventory.get(p.symbol) ?? 0,
        inventoryBase: this.inventory.get(p.symbol) ?? 0,
        publicPrints: this.publicTrades.get(p.symbol)!.length,
      }
    })
    const fills = perPair.reduce((s, x) => s + x.fills, 0)
    const ourUsd = perPair.reduce((s, x) => s + x.ourFilledUsd, 0)
    const eligibleUsd = perPair.reduce((s, x) => s + x.eligiblePrintUsd, 0)
    const interception = eligibleUsd > 0 ? (100 * ourUsd) / eligibleUsd : null
    const netByUsd = ourUsd > 0 ? perPair.reduce((s, x) => s + (x.meanNetEdgeBps ?? 0) * x.ourFilledUsd, 0) / ourUsd : null
    const edgeByUsd = ourUsd > 0 ? perPair.reduce((s, x) => s + (x.meanEdgeBps ?? 0) * x.ourFilledUsd, 0) / ourUsd : null
    const projected = hours > 0 && interception !== null && netByUsd !== null ? (eligibleUsd / hours) * 24 * (interception / 100) * (netByUsd / 1e4) : null
    const lat = [...this.cancelLatencies].sort((a, b) => a - b)
    const th = this.cfg.thresholds
    const complete = this.stopReason === 'duration elapsed' || this.stopReason.startsWith('cumulative filled')
    const kill: string[] = []
    if (fills < th.minFills) kill.push(`fills ${fills} < ${th.minFills}`)
    if (netByUsd === null || netByUsd <= th.minNetEdgeBps) kill.push(`mean net edge ${netByUsd === null ? 'n/a' : netByUsd.toFixed(1)} bps ≤ ${th.minNetEdgeBps}`)
    if (projected === null || projected <= th.minProjectedUsdPerDay) kill.push(`projected $${projected === null ? 'n/a' : projected.toFixed(2)}/day ≤ $${th.minProjectedUsdPerDay}`)
    return {
      live: this.cfg.live,
      startedAt: new Date(this.startedAt).toISOString(),
      hours,
      stopReason: this.stopReason,
      complete,
      config: { ...this.cfg, pairs: this.pairs.map((p) => p.symbol) },
      totals: {
        fills,
        ourFilledUsd: ourUsd,
        eligiblePrintUsd: eligibleUsd,
        interceptionPct: interception,
        meanEdgeBps: edgeByUsd,
        meanNetEdgeBps: netByUsd,
        projectedUsdPerDay: projected,
        fillsAfterJump: perPair.reduce((s, x) => s + x.fillsAfterJump, 0),
        fillsRaceLost: perPair.reduce((s, x) => s + x.fillsRaceLost, 0),
        placements: perPair.reduce((s, x) => s + x.placements, 0),
        cancels: Object.fromEntries(this.cancelReasons),
        cancelLatencyMs: lat.length ? { p50: lat[lat.length >> 1]!, p90: lat[Math.floor(0.9 * (lat.length - 1))]!, max: lat.at(-1)! } : null,
      },
      perPair,
      verdict: !this.cfg.live
        ? 'dry run (no verdict)'
        : `${complete ? '' : `INCOMPLETE (stopped: ${this.stopReason || 'still running'}) — not a valid verdict; `}${kill.length ? `KILL: ${kill.join('; ')}` : 'CONTINUE: all pre-registered thresholds met'}`,
    }
  }

  statusLine(): string {
    const s = this.summary()
    const secs = Math.floor(s.hours * 3600)
    const hms = [Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60].map((v) => String(v).padStart(2, '0')).join(':')
    const t = s.totals
    const open = this.liveOrders().length
    return (
      `STATUS ${hms} | fills ${t.fills} ($${t.ourFilledUsd.toFixed(2)}) | edge@fill ${fmtS(t.meanEdgeBps)} | net ${fmtS(t.meanNetEdgeBps)} bps | ` +
      `after-jump ${t.fillsAfterJump} race-lost ${t.fillsRaceLost} | interception ${t.interceptionPct === null ? 'n/a' : t.interceptionPct.toFixed(1) + '%'} | ` +
      `proj ${t.projectedUsdPerDay === null ? 'n/a' : '$' + t.projectedUsdPerDay.toFixed(2)}/day | placements ${t.placements} cancels ${Object.values(t.cancels).reduce((a, b) => a + b, 0)} | open ${open}`
    )
  }
}

const mid = (x: BookTop) => (x.bid + x.ask) / 2
/** + = favourable: buy below fair / sell above fair. */
export const edgeBps = (side: Side, price: number, fair: number) => ((side === 'BUY' ? fair - price : price - fair) / fair) * 1e4
const fmtS = (x: number | null) => (x === null || !Number.isFinite(x) ? 'n/a' : `${x >= 0 ? '+' : ''}${x.toFixed(1)}`)

/* ================= CLI ================= */

const CLOCK_RESYNC_MS = 5 * 60_000
const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export async function loadPairs(fetchFn: typeof fetch, symbols: string[]): Promise<V2Pair[]> {
  const ex = await publicGet<{ symbols: Record<string, unknown>[] }>(fetchFn, '/api/v3/exchangeInfo')
  const by = new Map(ex.symbols.map((s) => [String(s.symbol), s]))
  return symbols.map((sym) => {
    const s = by.get(sym)
    if (!s) throw new Error(`unknown symbol ${sym}`)
    const types = (s.orderTypes as string[] | undefined) ?? []
    if (s.status !== '1' || s.isSpotTradingAllowed !== true || !types.includes('LIMIT_MAKER')) throw new Error(`${sym} not tradable with LIMIT_MAKER`)
    const base = String(s.baseAsset)
    const quote = String(s.quoteAsset)
    for (const leg of [`${base}USDT`, `${quote}USDT`]) if (!by.has(leg)) throw new Error(`${sym}: missing pricing leg ${leg}`)
    return { symbol: sym, base, quote, baseLeg: `${base}USDT`, quoteLeg: `${quote}USDT`, priceDecimals: Number(s.quotePrecision), qtyDecimals: Number(s.baseAssetPrecision), minNotional: Number(s.quoteAmountPrecision) }
  })
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      live: { type: 'boolean' },
      hours: { type: 'string' },
      'order-usd': { type: 'string' },
      'margin-bps': { type: 'string' },
      'cancel-edge-bps': { type: 'string' },
      pairs: { type: 'string' },
    },
  })
  const cfg: V2Config = {
    ...DEFAULT_V2,
    live: values.live === true,
    durationMs: (values.hours ? Number(values.hours) : 4) * 3_600_000,
    orderUsd: values['order-usd'] ? Math.min(Number(values['order-usd']), 3) : DEFAULT_V2.orderUsd, // hard ceiling $3
    marginBps: values['margin-bps'] ? Number(values['margin-bps']) : DEFAULT_V2.marginBps,
    cancelEdgeBps: values['cancel-edge-bps'] ? Number(values['cancel-edge-bps']) : DEFAULT_V2.cancelEdgeBps,
  }
  const symbols = values.pairs ? values.pairs.split(',').map((s) => s.trim().toUpperCase()) : DEFAULT_V2_SYMBOLS

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const dir = path.join(BOT_ROOT, 'data', 'probes-v2', `${stamp}${cfg.live ? '' : '-dry'}`)
  mkdirSync(dir, { recursive: true })
  const log = (m: string) => {
    const line = `${new Date().toISOString()} ${m}\n`
    process.stderr.write(line)
    appendFileSync(path.join(dir, 'session.log'), line)
  }
  const event = (e: Record<string, unknown>) => appendFileSync(path.join(dir, 'events.ndjson'), `${JSON.stringify({ t: Date.now(), ...e }, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))}\n`)

  const pairs = await loadPairs(fetch, symbols)
  const { offsetMs: serverOffsetMs, rttMs } = await measureServerOffset(fetch)
  let signed: SignedClient | null = null
  if (cfg.live) {
    const envFile = path.join(BOT_ROOT, '.env')
    if (existsSync(envFile)) process.loadEnvFile(envFile)
    const apiKey = process.env.MEXC_API_KEY
    const apiSecret = process.env.MEXC_API_SECRET
    if (!apiKey || !apiSecret) throw new Error('--live requires MEXC_API_KEY and MEXC_API_SECRET in bot/.env')
    signed = new SignedClient({ apiKey, apiSecret, timeOffsetMs: serverOffsetMs })
  }
  const exchange = mexcExchange(fetch, signed)
  const engine = new MakerProbeV2(cfg, pairs, { ex: cfg.live ? exchange : null, marketPublic: exchange, now: Date.now, log, event, serverOffsetMs })
  const channels = engine.channels()
  if (channels.length > 30) throw new Error(`${channels.length} subscriptions > 30 per connection; use fewer pairs`)

  const ws = new MexcWsClient({
    url: 'wss://wbs-api.mexc.com/ws',
    channels,
    pingIntervalMs: 20_000,
    pongTimeoutMs: 10_000,
    rotateAfterMs: (23 * 60 + 50) * 60_000,
    backoffBaseMs: 1_000,
    backoffMaxMs: 30_000,
    log: { debug() {}, info() {}, warn: (o, m) => log(`WARN ws ${m ?? ''} ${JSON.stringify(o)}`), error: (o, m) => log(`ERROR ws ${m ?? ''} ${JSON.stringify(o)}`) },
  })
  ws.onPush((push) => {
    const sym = push.symbol ?? push.channel.split('@').at(-1) ?? ''
    if (push.body.kind === 'aggreBookTicker') engine.onTop(sym, { bid: push.body.bidPrice.toNumber(), ask: push.body.askPrice.toNumber() })
    else if (push.body.kind === 'aggreDeals') for (const dl of push.body.deals) engine.onDeal(sym, { time: dl.time, price: dl.price.toNumber(), qty: dl.qty.toNumber(), side: dl.side })
  })
  ws.onConnState((s, reason) => {
    log(`ws ${s}${reason ? ` (${reason})` : ''}`)
    engine.setMarketDown(s !== 'live' && s !== 'rotating', `ws ${s}`)
  })

  let interrupts = 0
  const onSignal = (sig: string) => {
    interrupts++
    if (interrupts > 1) {
      log('second interrupt: exiting immediately — CHECK OPEN ORDERS ON MEXC')
      process.exit(130)
    }
    engine.requestStop(sig)
  }
  process.on('SIGINT', () => onSignal('SIGINT'))
  process.on('SIGTERM', () => onSignal('SIGTERM'))

  const writeSummary = () => writeFileSync(path.join(dir, 'summary.json'), `${JSON.stringify(engine.summary(), null, 2)}\n`)
  log(
    `maker probe v2 ${cfg.live ? 'LIVE' : 'DRY RUN'}: ${pairs.map((p) => p.symbol).join(', ')} (${channels.length} subscriptions); ` +
      `$${cfg.orderUsd}/order, margin ${cfg.marginBps} bps, cancel below ${cfg.cancelEdgeBps} bps; ${cfg.durationMs / 3_600_000} h → ${dir}`,
  )
  try {
    await engine.start()
    ws.start()
    let lastSummary = Date.now()
    let lastClockSync = Date.now()
    log(`clock offset vs MEXC ${serverOffsetMs.toFixed(0)} ms (rtt ${rttMs.toFixed(0)} ms); re-synced every 5 min and after recvWindow errors`)
    while (!engine.stopping) {
      await new Promise((r) => setTimeout(r, 1_000))
      await engine.tick()
      // The local clock drifts (and Windows may step it); keep signed timestamps inside MEXC's recvWindow.
      if (engine.consumeResyncRequest() || Date.now() - lastClockSync >= CLOCK_RESYNC_MS) {
        lastClockSync = Date.now()
        try {
          const m = await measureServerOffset(fetch)
          const prev = signed?.timeOffsetMs ?? serverOffsetMs
          signed?.setTimeOffset(m.offsetMs)
          engine.setServerOffset(m.offsetMs)
          if (Math.abs(m.offsetMs - prev) >= 50) log(`clock re-sync: offset ${prev.toFixed(0)} → ${m.offsetMs.toFixed(0)} ms (rtt ${m.rttMs.toFixed(0)} ms)`)
        } catch (err) {
          log(`clock re-sync failed (will retry): ${String(err)}`)
        }
      }
      if (Date.now() - lastSummary >= cfg.statusEveryMs) {
        lastSummary = Date.now()
        writeSummary()
      }
    }
  } catch (err) {
    engine.requestStop(`error: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await engine.shutdown()
    ws.stop()
    writeSummary()
    log(engine.statusLine())
    log(`VERDICT: ${engine.summary().verdict}`)
    process.stdout.write(`[maker-probe-v2] ${JSON.stringify(engine.summary())}\n`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`maker-probe-v2 failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
