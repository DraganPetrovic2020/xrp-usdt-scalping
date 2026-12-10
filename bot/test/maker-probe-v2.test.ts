import { describe, expect, it } from 'vitest'
import { DEFAULT_V2, edgeBps, MakerProbeV2, type V2Config, type V2Pair } from '../tools/maker-probe-v2.js'
import type { BookTop, MyTrade, OpenOrder, PlaceReq, ProbeExchange } from '../tools/maker-probe.js'

const SOL: V2Pair = { symbol: 'SOLUSD1', base: 'SOL', quote: 'USD1', baseLeg: 'SOLUSDT', quoteLeg: 'USD1USDT', priceDecimals: 2, qtyDecimals: 2, minNotional: 1 }
const OFFSET = 200 // exchange clock is 200 ms ahead of ours

class FakeEx implements ProbeExchange {
  placed: PlaceReq[] = []
  cancelled: string[] = []
  open = new Map<string, OpenOrder & { symbol: string }>()
  trades: (MyTrade & { symbol: string })[] = []
  balances: Record<string, number> = { USD1: 1000 }
  signed = 0
  accountCalls = 0
  /** Reject every placement with this message (e.g. MEXC's "Insufficient position"). */
  rejectWith: string | null = null
  private oid = 1
  async bookTop(): Promise<BookTop> {
    return { bid: 110.4, ask: 110.42 }
  }
  async publicTrades() {
    return []
  }
  async placeLimitMaker(r: PlaceReq) {
    this.signed++
    this.placed.push(r)
    if (this.rejectWith) throw new Error(`POST /api/v3/order: HTTP 400 ${this.rejectWith}`)
    const orderId = String(this.oid++)
    this.open.set(r.clientOrderId, { orderId, clientOrderId: r.clientOrderId, side: r.side, price: Number(r.price), origQty: Number(r.quantity), symbol: r.symbol })
    return { orderId }
  }
  async cancel(_s: string, id: string) {
    this.signed++
    this.cancelled.push(id)
    this.open.delete(id)
  }
  async openOrders(s: string) {
    this.signed++
    return [...this.open.values()].filter((o) => o.symbol === s)
  }
  /** Make myTrades fail (e.g. MEXC's recvWindow error). */
  myTradesError: string | null = null
  async myTrades(s: string) {
    this.signed++
    if (this.myTradesError) throw new Error(this.myTradesError)
    return this.trades.filter((t) => t.symbol === s)
  }
  async freeBalance(a: string) {
    this.signed++
    this.accountCalls++
    return this.balances[a] ?? 0
  }
  async freeBalances() {
    this.signed++
    this.accountCalls++
    return { ...this.balances }
  }
}

const BNB: V2Pair = { symbol: 'BNBUSD1', base: 'BNB', quote: 'USD1', baseLeg: 'BNBUSDT', quoteLeg: 'USD1USDT', priceDecimals: 2, qtyDecimals: 4, minNotional: 1 }

function setup(over: Partial<V2Config> = {}, live = true, pairs: V2Pair[] = [SOL]) {
  const clock = { t: 1_760_000_000_000 }
  const ex = new FakeEx()
  const logs: string[] = []
  const engine = new MakerProbeV2({ ...DEFAULT_V2, live, ...over }, pairs, {
    ex: live ? ex : null,
    marketPublic: ex,
    now: () => clock.t,
    log: (m) => logs.push(m),
    event: () => {},
    serverOffsetMs: OFFSET,
  })
  /** Push all three books at the current time. SOLUSDT mid sets fair (USD1USDT = 1). */
  const feed = (solMid: number, thin: BookTop = { bid: 110.0, ask: 111.0 }) => {
    engine.onTop('SOLUSDT', { bid: solMid - 0.01, ask: solMid + 0.01 })
    engine.onTop('USD1USDT', { bid: 0.9999, ask: 1.0001 })
    engine.onTop('SOLUSD1', thin)
  }
  return { clock, ex, engine, logs, feed }
}

describe('maker probe v2', () => {
  it('places a post-only buy at fair − margin inside the spread', async () => {
    const { engine, ex, feed } = setup()
    feed(110.41)
    await engine.tick()
    await engine.flush()
    // fair 110.41 → min(110.41 × 0.9985 = 110.2444, 111.00 − 0.01) floored → 110.24; qty floor(2 / 110.24, 2) = 0.01
    expect(ex.placed).toEqual([expect.objectContaining({ symbol: 'SOLUSD1', side: 'BUY', price: '110.24', quantity: '0.01' })])
    expect(edgeBps('BUY', 110.24, 110.41)).toBeCloseTo(15.4, 1)
  })

  it('cancels IMMEDIATELY on a price update that drops the edge below the threshold (no tick needed)', async () => {
    const { engine, ex, feed, clock } = setup()
    feed(110.41)
    await engine.tick()
    await engine.flush()
    clock.t += 300
    engine.onTop('SOLUSDT', { bid: 110.3, ask: 110.32 }) // fair 110.31 → edge (110.31 − 110.24) / 110.31 = 6.3 bps < 10
    await engine.flush()
    expect(ex.cancelled).toHaveLength(1)
    expect(engine.summary().totals.cancels).toEqual({ 'edge below threshold': 1 })
  })

  it('cancels when fair moves so far away that the order is unlikely to fill', async () => {
    const { engine, ex, feed, clock } = setup()
    feed(110.41)
    await engine.tick()
    await engine.flush()
    clock.t += 300
    engine.onTop('SOLUSDT', { bid: 110.57, ask: 110.59 }) // fair 110.58 → edge 30.7 bps > 25
    await engine.flush()
    expect(engine.summary().totals.cancels).toEqual({ 'too far from fair': 1 })
    expect(ex.open.size).toBe(0)
  })

  it('cancels when market data goes stale, and when the stream drops', async () => {
    const a = setup()
    a.feed(110.41)
    await a.engine.tick()
    await a.engine.flush()
    a.clock.t += 3_500 // no updates for > 3 s
    await a.engine.tick()
    await a.engine.flush()
    expect(a.engine.summary().totals.cancels).toEqual({ 'stale market data': 1 })

    const b = setup()
    b.feed(110.41)
    await b.engine.tick()
    await b.engine.flush()
    b.engine.setMarketDown(true, 'ws reconnecting')
    await b.engine.flush()
    expect(b.engine.summary().totals.cancels).toEqual({ 'market data down': 1 })
  })

  it('records fill diagnostics: rest time, edge at fill, fair jump in the prior second, race lost', async () => {
    const { engine, ex, feed, clock, logs } = setup()
    feed(110.41)
    await engine.tick()
    await engine.flush()
    const placedAt = clock.t
    clock.t += 5_000
    feed(110.41) // keep data fresh
    clock.t += 600
    engine.onTop('SOLUSDT', { bid: 110.33, ask: 110.35 }) // fair 110.34 (−6.3 bps) → edge 9.1 < 10 → cancel sent
    await engine.flush()
    // …but the exchange had already filled us 100 ms after the jump (cancel lost the race).
    const order = [...ex.placed][0]!
    ex.trades.push({ id: 'f1', orderId: '1', symbol: 'SOLUSD1', time: clock.t + 100 + OFFSET, price: Number(order.price), qty: 0.01, isBuyer: true, isMaker: true, commission: 0, commissionAsset: 'USD1' })
    clock.t += 5_000
    feed(110.34)
    await engine.tick()
    const s = engine.summary()
    expect(s.totals.fills).toBe(1)
    expect(s.totals.fillsRaceLost).toBe(1)
    expect(s.totals.fillsAfterJump).toBe(1)
    expect(s.perPair[0]!.meanEdgeBps).toBeCloseTo(edgeBps('BUY', 110.24, 110.34), 6)
    expect(logs.some((l) => /FILL SOLUSD1 BUY 0\.01 @ 110\.24 \(rest 5\.7s, edge 9\.1 bps, fair 1s before -6\.3 bps, RACE LOST\)/.test(l))).toBe(true)
    expect(placedAt).toBeLessThan(clock.t)
  })

  it('counts public prints at or through our resting price as eligible', async () => {
    const { engine, feed, clock } = setup()
    feed(110.41)
    await engine.tick()
    await engine.flush()
    clock.t += 1_000
    engine.onDeal('SOLUSD1', { time: clock.t + OFFSET, price: 110.24, qty: 0.05, side: 'sell' }) // hits bids at our price
    engine.onDeal('SOLUSD1', { time: clock.t + OFFSET, price: 110.5, qty: 0.05, side: 'sell' }) // above us: not eligible
    engine.onDeal('SOLUSD1', { time: clock.t + OFFSET, price: 110.1, qty: 0.05, side: 'buy' }) // buyer aggressor: not for a bid
    expect(engine.summary().perPair[0]!.eligiblePrintUsd).toBeCloseTo(110.24 * 0.05, 6)
  })

  it('dry run simulates orders without any signed call', async () => {
    const { engine, ex, feed, clock } = setup({}, false)
    feed(110.41)
    await engine.tick()
    clock.t += 300
    engine.onTop('SOLUSDT', { bid: 110.3, ask: 110.32 })
    await engine.shutdown()
    expect(ex.signed).toBe(0)
    expect(engine.summary().totals.placements).toBe(1)
    expect(engine.summary().verdict).toBe('dry run (no verdict)')
  })

  it('shutdown cancels everything and verifies none remain', async () => {
    const { engine, ex, feed, logs } = setup()
    feed(110.41)
    await engine.tick()
    await engine.flush()
    expect(ex.open.size).toBe(1)
    await engine.shutdown()
    expect(ex.open.size).toBe(0)
    expect(logs).toContain('cleanup: no probe orders remain open')
  })

  it('skips a buy without sending it when the free quote balance cannot cover it', async () => {
    const { engine, ex, feed, clock, logs } = setup()
    ex.balances = { USD1: 0.5 } // a $2 buy needs ~1.10 USD1 at 0.01 SOL
    for (let i = 0; i < 30; i++) {
      feed(110.41)
      await engine.tick()
      clock.t += 1_000
    }
    await engine.flush()
    expect(ex.placed).toEqual([])
    expect(logs.filter((l) => l.startsWith('skip BUY SOLUSD1: free USD1 0.5'))).toHaveLength(1) // logged once per minute, not every second
    expect(ex.accountCalls).toBeLessThanOrEqual(4) // one snapshot per 10 s
  })

  it('backs off 60 s after an "insufficient" rejection instead of retrying every second', async () => {
    const { engine, ex, feed, clock } = setup()
    ex.rejectWith = 'Insufficient position'
    for (let i = 0; i < 59; i++) {
      feed(110.41)
      await engine.tick()
      await engine.flush()
      clock.t += 1_000
    }
    expect(ex.placed).toHaveLength(1) // one attempt, then 60 s of silence
    for (let i = 0; i < 3; i++) {
      feed(110.41)
      await engine.tick()
      await engine.flush()
      clock.t += 1_000
    }
    expect(ex.placed).toHaveLength(2) // retried once the back-off expired
  })

  it('reserves quote funds for buys sent in the same tick (no second order on the same balance)', async () => {
    const { engine, ex, clock, logs } = setup({}, true, [SOL, BNB])
    ex.balances = { USD1: 3 } // enough for the SOL buy (~1.10) but not also the BNB buy (~1.93)
    const feedBoth = () => {
      engine.onTop('SOLUSDT', { bid: 110.4, ask: 110.42 })
      engine.onTop('BNBUSDT', { bid: 742.0, ask: 742.1 })
      engine.onTop('USD1USDT', { bid: 0.9999, ask: 1.0001 })
      engine.onTop('SOLUSD1', { bid: 110.0, ask: 111.0 })
      engine.onTop('BNBUSD1', { bid: 738.0, ask: 746.0 })
    }
    feedBoth()
    await engine.tick()
    await engine.flush()
    expect(ex.placed.map((p) => p.symbol)).toEqual(['SOLUSD1']) // BNB skipped instead of sent and rejected
    expect(logs.some((l) => /^skip BUY BNBUSD1: free USD1 3 − 1\.1024 reserved < 1\.9/.test(l))).toBe(true)
    clock.t += 1_000
  })

  it('requests a clock re-sync after a recvWindow error', async () => {
    const { engine, ex, feed } = setup()
    ex.myTradesError = 'GET /api/v3/myTrades: HTTP 400 Timestamp for this request is outside of the recvWindow.'
    feed(110.41)
    await engine.tick()
    expect(engine.consumeResyncRequest()).toBe(true)
    expect(engine.consumeResyncRequest()).toBe(false) // reported once
  })

  it('re-cancels an order we closed locally that the exchange still lists', async () => {
    const { engine, ex, feed, clock, logs } = setup()
    feed(110.41)
    await engine.tick()
    await engine.flush()
    const id = [...ex.open.keys()][0]!
    // Simulate a cancel that "succeeded" for us but never reached the exchange.
    const realCancel = ex.cancel.bind(ex)
    ex.cancel = async () => {}
    clock.t += 300
    engine.onTop('SOLUSDT', { bid: 110.3, ask: 110.32 })
    await engine.flush()
    expect(ex.open.has(id)).toBe(true)
    ex.cancel = realCancel
    clock.t += 15_000
    feed(110.31)
    await engine.tick()
    expect(logs.some((l) => l.startsWith(`re-cancelling ${id}`))).toBe(true)
    expect(ex.open.has(id)).toBe(false)
  })
})
