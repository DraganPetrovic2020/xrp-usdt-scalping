import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AccountFee } from '../tools/fee-check.js'
import type { BookTop, MyTrade, OpenOrder, PlaceReq } from '../tools/maker-probe.js'
import type { V2Pair } from '../tools/maker-probe-v2.js'
import { ServerEventSchema } from '@xrp/shared'
import { toProbeEvent } from '../tools/dashboard-server.js'
import { SignedClient } from '../tools/maker-probe.js'
import { DEFAULT_V3, EARLY_WARNING_ON_BPS, GUARD_ON_BPS, isNetworkError, MakerProbeV3, mexcV3Exchange, parsePairs, scaledToOrderSize, type HedgeSpec, type OwnFill, type V3Config, type V3Exchange } from '../tools/maker-probe-v3.js'

const XRPUSD1: V2Pair = { symbol: 'XRPUSD1', base: 'XRP', quote: 'USD1', baseLeg: 'XRPUSDT', quoteLeg: 'USD1USDT', priceDecimals: 4, qtyDecimals: 2, minNotional: 1 }
const XRPUSDC: V2Pair = { symbol: 'XRPUSDC', base: 'XRP', quote: 'USDC', baseLeg: 'XRPUSDT', quoteLeg: 'USDCUSDT', priceDecimals: 4, qtyDecimals: 2, minNotional: 1 }
const HEDGE: HedgeSpec = { symbol: 'XRPUSDT', qtyDecimals: 2, minNotional: 1 }

class FakeV3 implements V3Exchange {
  placed: PlaceReq[] = []
  hedgesSent: { side: string; quantity: string; clientOrderId: string }[] = []
  cancelled: string[] = []
  open = new Map<string, OpenOrder & { symbol: string }>()
  trades: (MyTrade & { symbol: string })[] = []
  balances: Record<string, number> = { USD1: 10, USDC: 10, XRP: 10, USDT: 10 }
  fees: Record<string, number> = {} // taker bps overrides
  hedgeMode: 'ok' | 'timeout' = 'ok'
  converts: { symbol: string; side: string; quantity: string; clientOrderId: string }[] = []
  convertMode: 'ok' | 'fail' = 'ok'
  status: { status: string; executedQty: number; orderId: string } | null = null
  signed = 0
  /** Simulated outage: every signed request fails with this message (null = up). */
  netDown: string | null = null
  private oid = 1
  private net(): void {
    if (this.netDown) throw new Error(this.netDown)
  }
  async bookTop(): Promise<BookTop> {
    return { bid: 1.3713, ask: 1.3715 }
  }
  async publicTrades() {
    return []
  }
  async placeLimitMaker(r: PlaceReq) {
    this.net()
    this.signed++
    this.placed.push(r)
    const orderId = `q${this.oid++}`
    this.open.set(r.clientOrderId, { orderId, clientOrderId: r.clientOrderId, side: r.side, price: Number(r.price), origQty: Number(r.quantity), symbol: r.symbol })
    return { orderId }
  }
  async placeHedgeMarket(r: { side: 'BUY' | 'SELL'; quantity: string; clientOrderId: string }) {
    this.net()
    this.signed++
    this.hedgesSent.push(r)
    if (this.hedgeMode === 'timeout') throw new Error('The operation was aborted due to timeout')
    return { orderId: `h${this.oid++}` }
  }
  async placeConvertMarket(r: { symbol: string; side: 'BUY' | 'SELL'; quantity: string; clientOrderId: string }) {
    this.signed++
    this.converts.push(r)
    if (this.convertMode === 'fail') throw new Error('HTTP 500 boom')
    // Settle at par: good enough for the balance bookkeeping under test.
    const stable = r.symbol.replace(/USDT$/, '')
    const q = Number(r.quantity)
    const sign = r.side === 'BUY' ? 1 : -1
    this.balances[stable] = (this.balances[stable] ?? 0) + sign * q
    this.balances.USDT = (this.balances.USDT ?? 0) - sign * q
    return { orderId: `c${this.oid++}` }
  }
  async orderStatus() {
    this.signed++
    return this.status
  }
  async tradeFee(symbol: string): Promise<AccountFee> {
    this.signed++
    return { symbol, makerBps: 0, takerBps: this.fees[symbol] ?? 0, rpiTakerBps: null }
  }
  async createListenKey() {
    return 'lk'
  }
  async keepAliveListenKey() {}
  async closeListenKey() {}
  async cancel(_s: string, id: string) {
    this.net()
    this.signed++
    this.cancelled.push(id)
    this.open.delete(id)
  }
  async openOrders(s: string) {
    this.net()
    this.signed++
    return [...this.open.values()].filter((o) => o.symbol === s)
  }
  async myTrades(s: string) {
    this.net()
    this.signed++
    return this.trades.filter((t) => t.symbol === s)
  }
  async freeBalance(a: string) {
    this.signed++
    return this.balances[a] ?? 0
  }
  async freeBalances() {
    this.net()
    this.signed++
    return { ...this.balances }
  }
}

function setup(over: Partial<V3Config> = {}, live = true) {
  const clock = { t: 1_760_000_000_000 }
  const ex = new FakeV3()
  const logs: string[] = []
  // These tests pin the v3 quoting (5 / 2.5 bps, 100 ms feed) and switch off the v3.1 spread rule (XRPUSDC's test
  // spread is 4.4 bps), the momentum guard and the early warning; each of those has its own tests below.
  const V3_BASE = { marginBps: 5, cancelEdgeBps: 2.5, tooFarEdgeBps: 15, minMarketSpreadBps: 0, feedInterval: '100ms' as const, guardMoveBps: 0, leaderGuardBps: 0 }
  const engine = new MakerProbeV3({ ...DEFAULT_V3, live, ...V3_BASE, ...over }, [XRPUSD1, XRPUSDC], HEDGE, {
    ex: live ? ex : null,
    marketPublic: ex,
    now: () => clock.t,
    log: (m) => logs.push(m),
    event: () => {},
    serverOffsetMs: 0,
  })
  const feed = (xrpBid = 1.3713, xrpAsk = 1.3715) => {
    engine.onTop('XRPUSDT', { bid: xrpBid, ask: xrpAsk })
    engine.onTop('USD1USDT', { bid: 1.0002, ask: 1.00021 })
    engine.onTop('USDCUSDT', { bid: 1.00108, ask: 1.00109 })
    engine.onTop('XRPUSD1', { bid: 1.3689, ask: 1.3731 })
    engine.onTop('XRPUSDC', { bid: 1.3698, ask: 1.3704 })
  }
  /** Advance time with fresh data, ticking once per second. */
  const run = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      feed()
      await engine.tick()
      await engine.flush()
      clock.t += 1_000
    }
  }
  const fill = (over: Partial<OwnFill> & Pick<OwnFill, 'symbol' | 'orderId' | 'side' | 'price' | 'qty'>): OwnFill => ({
    fee: 0,
    feeCurrency: '',
    isMaker: true,
    time: clock.t,
    source: 'stream',
    ...over,
  })
  engine.setPrivateUp(true, 'test')
  return { clock, ex, engine, logs, feed, run, fill }
}

describe('maker probe v3 — quoting', () => {
  it('quotes both sides on both pairs at fair ± 5 bps, rounded to the tick', async () => {
    const { ex, run } = setup()
    await run(1)
    const by = (s: string, side: string) => ex.placed.find((p) => p.symbol === s && p.side === side)
    // fair XRPUSD1 = 1.3714 / 1.000205 = 1.371119 → bid floor(1.370433) = 1.3704, ask ceil(1.371805) = 1.3719
    expect(by('XRPUSD1', 'BUY')).toMatchObject({ price: '1.3704', quantity: '1.45' })
    expect(by('XRPUSD1', 'SELL')).toMatchObject({ price: '1.3719' })
    expect(ex.placed).toHaveLength(4)
  })

  it('does not quote while the private stream is down', async () => {
    const { ex, engine, run } = setup()
    engine.setPrivateUp(false, 'test')
    await run(3)
    expect(ex.placed).toEqual([])
  })
})

describe('maker probe v3 — hedging', () => {
  it('hedges a buy fill with a MARKET sell of the same quantity on XRPUSDT and realises the round trip', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: ex.open.get(buy.clientOrderId)!.orderId, side: 'BUY', price: 1.3704, qty: 1.45 }))
    await engine.flush()
    expect(ex.hedgesSent).toEqual([expect.objectContaining({ side: 'SELL', quantity: '1.45' })])
    expect(engine.exposureXrp).toBeCloseTo(1.45, 9)
    // The exchange reports the hedge execution (private stream).
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: 'h5', clientOrderId: ex.hedgesSent[0]!.clientOrderId, side: 'SELL', price: 1.3713, qty: 1.45, isMaker: false }))
    expect(engine.exposureXrp).toBeCloseTo(0, 9)
    const rt = engine.roundTrips[0]!
    const thinUsd = 1.3704 * ((1.0002 + 1.00021) / 2)
    expect(rt.pnlUsd).toBeCloseTo(1.45 * (1.3713 - thinUsd), 9)
    expect(rt.pnlBps).toBeCloseTo(((1.3713 - thinUsd) / thinUsd) * 1e4, 6)
  })

  it('waits until exposure reaches the hedge minimum, then hedges the combined amount', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const sell = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'SELL')!
    const oid = ex.open.get(sell.clientOrderId)!.orderId
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: oid, side: 'SELL', price: 1.3719, qty: 0.5 })) // ≈ $0.69 < $1.05
    await engine.flush()
    expect(ex.hedgesSent).toEqual([])
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: oid, side: 'SELL', price: 1.3719, qty: 0.5, time: 1_760_000_000_500 })) // 1.0 XRP ≈ $1.37
    await engine.flush()
    expect(ex.hedgesSent).toEqual([expect.objectContaining({ side: 'BUY', quantity: '1.00' })])
  })

  it('never hedges more than the exposure, nor more than $5 at once', async () => {
    const { ex, engine, feed } = setup()
    feed()
    engine.exposureXrp = 10 // e.g. inherited exposure: $13.7
    engine.maybeHedge()
    await engine.flush()
    expect(ex.hedgesSent).toEqual([expect.objectContaining({ side: 'SELL', quantity: '3.64' })]) // floor(5 / 1.3714, 2)
  })

  it('a timed-out hedge that DID execute is confirmed, not re-sent', async () => {
    const { ex, engine, run, fill, clock } = setup()
    await run(1)
    ex.hedgeMode = 'timeout'
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: ex.open.get(buy.clientOrderId)!.orderId, side: 'BUY', price: 1.3704, qty: 1.45 }))
    await engine.flush()
    expect(ex.hedgesSent).toHaveLength(1)
    // The exchange did fill it; only REST knows (no stream message, order id unknown to us until confirmed).
    ex.status = { status: 'FILLED', executedQty: 1.45, orderId: 'hX' }
    ex.trades.push({ id: 'r1', orderId: 'hX', symbol: 'XRPUSDT', time: clock.t + 300, price: 1.3712, qty: 1.45, isBuyer: false, isMaker: false, commission: 0, commissionAsset: 'USDT' })
    await run(8)
    expect(ex.hedgesSent).toHaveLength(1) // no double hedge
    expect(engine.exposureXrp).toBeCloseTo(0, 9)
    expect(engine.roundTrips).toHaveLength(1)
  })

  it('a hedge the exchange never received is released and retried, after the "unknown" grace period', async () => {
    const { ex, engine, run, fill, logs } = setup()
    await run(1)
    ex.hedgeMode = 'timeout'
    ex.status = null // unknown to the exchange
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: ex.open.get(buy.clientOrderId)!.orderId, side: 'BUY', price: 1.3704, qty: 1.45 }))
    await engine.flush()
    ex.hedgeMode = 'ok'
    await run(12)
    expect(logs.some((l) => /not found on the exchange yet; checking again for 10 s/.test(l))).toBe(true)
    expect(ex.hedgesSent.length).toBe(1) // still within the grace period
    await run(5)
    expect(ex.hedgesSent.length).toBe(2)
    expect(ex.hedgesSent[1]).toMatchObject({ side: 'SELL', quantity: '1.45' })
  })

  it('"unknown" right after a timed-out send, then the hedge fills: no failure, no second hedge (33 h live run)', async () => {
    const { ex, engine, run, fill, logs } = setup()
    await run(1)
    ex.hedgeMode = 'timeout'
    ex.status = null
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: ex.open.get(buy.clientOrderId)!.orderId, side: 'BUY', price: 1.3704, qty: 1.45 }))
    await engine.flush()
    await run(7) // confirmed once: unknown
    const h = ex.hedgesSent[0]!
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: 'hL', tradeId: 'hL', clientOrderId: h.clientOrderId, side: 'SELL', price: 1.3713, qty: 1.45, isMaker: false }))
    await run(20)
    expect(logs.some((l) => l.startsWith('HEDGE FAILED'))).toBe(false)
    expect(ex.hedgesSent).toHaveLength(1)
    expect(engine.exposureXrp).toBeCloseTo(0, 9)
    expect(engine.roundTrips).toHaveLength(1)
  })

  it('a late fill of a hedge already declared failed is booked once and does not distort the next hedge', async () => {
    const { ex, engine, run, fill, logs } = setup({ hedgeMaxRetries: 1000 })
    await run(1)
    ex.hedgeMode = 'timeout'
    ex.status = null
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: ex.open.get(buy.clientOrderId)!.orderId, side: 'BUY', price: 1.3704, qty: 1.45 }))
    await engine.flush()
    await run(17) // the first hedge is declared failed; a retry is out (also timing out)
    expect(logs.some((l) => l.startsWith('HEDGE FAILED'))).toBe(true)
    // The first one did execute after all.
    const first = ex.hedgesSent[0]!
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: 'hLate', tradeId: 'hLate', clientOrderId: first.clientOrderId, side: 'SELL', price: 1.3713, qty: 1.45, isMaker: false }))
    expect(logs.some((l) => /LATE: this hedge had been declared failed/.test(l))).toBe(true)
    expect(engine.exposureXrp).toBeCloseTo(0, 9)
    expect(engine.roundTrips).toHaveLength(1)
    // The retry is declared failed too: nothing is left to hedge (a double release would send another SELL).
    const n = ex.hedgesSent.length
    await run(20)
    expect(ex.hedgesSent).toHaveLength(n)
  })

  it('counts a fill reported twice (stream + REST, different formats) only once', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    const oid = ex.open.get(buy.clientOrderId)!.orderId
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: oid, side: 'BUY', price: 1.3704, qty: 1.45 }))
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: oid, side: 'BUY', price: 1.3704, qty: 1.45, time: 1_760_000_000_007, source: 'rest' }))
    expect(engine.exposureXrp).toBeCloseTo(1.45, 9)
    expect(engine.summary().totals.duplicateFillsIgnored).toBe(1)
  })

  it('dedupes a repeated PARTIAL fill by trade id (the size guard alone would let it through)', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    const oid = ex.open.get(buy.clientOrderId)!.orderId
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: oid, tradeId: '777', side: 'BUY', price: 1.3704, qty: 0.5 }))
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: oid, tradeId: '777', side: 'BUY', price: 1.3704, qty: 0.5, time: 1_760_000_000_007, source: 'rest' }))
    expect(engine.exposureXrp).toBeCloseTo(0.5, 9)
    expect(engine.summary().totals.fillsMissedByStream).toBe(0)
  })
})

describe('maker probe v3 — kill switches', () => {
  it('fee guard: a non-zero taker fee on the route stops the run as FEE REGIME CHANGED', async () => {
    const { ex, engine } = setup()
    ex.fees.XRPUSDT = 5
    await engine.start()
    expect(engine.stopReason).toMatch(/^fee regime changed: XRPUSDT maker 0 \/ taker 5 bps/)
    expect(engine.summary().verdict).toMatch(/^FEE REGIME CHANGED/)
  })

  it('exposure above $3 for more than 10 s cancels quotes and pauses quoting', async () => {
    const { ex, engine, run } = setup()
    await run(1)
    ex.hedgeMode = 'timeout'
    ex.status = { status: 'NEW', executedQty: 0, orderId: 'h?' } // hedge stuck: exposure cannot come down
    engine.exposureXrp = 3 // ≈ $4.11
    await run(13)
    const s = engine.summary()
    expect(s.totals.exposureBreaches).toBe(1)
    expect(s.totals.cancels['exposure over cap']).toBeGreaterThan(0)
  })

  it('realised loss beyond the limit stops the run', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const buy = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: ex.open.get(buy.clientOrderId)!.orderId, side: 'BUY', price: 1.3704, qty: 1.45 }))
    await engine.flush()
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: 'h5', clientOrderId: ex.hedgesSent[0]!.clientOrderId, side: 'SELL', price: 0.6, qty: 1.45 }))
    await run(1)
    expect(engine.stopReason).toMatch(/^loss limit/)
  })
})

describe('maker probe v3 — paper mode and safety', () => {
  it('paper: a public print through our bid fills it and a paper hedge completes the round trip, with no signed calls', async () => {
    const { ex, engine, feed, clock } = setup({}, false)
    feed()
    await engine.tick()
    clock.t += 1_000
    engine.onDeal('XRPUSD1', { time: clock.t, price: 1.37, qty: 5, side: 'sell' }) // sells through our 1.3704 bid
    expect(engine.roundTrips).toHaveLength(1)
    expect(engine.roundTrips[0]!.hedgeDelayMs).toBeGreaterThanOrEqual(0)
    expect(ex.signed).toBe(0)
    expect(engine.summary().verdict).toBe('paper run (no verdict)')
  })

  it('MARKET orders exist only in v3: the hedge (XRPUSDT) and the allowlisted stablecoin conversions', () => {
    const dir = new URL('../tools/', import.meta.url)
    const hits = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) => (readFileSync(new URL(f, dir), 'utf8').match(/type: 'MARKET'/g) ?? []).map(() => f))
    expect(hits).toEqual(['maker-probe-v3.ts', 'maker-probe-v3.ts'])
    const v3 = readFileSync(new URL('maker-probe-v3.ts', dir), 'utf8')
    expect(v3).toMatch(/symbol: HEDGE_SYMBOL,\s*side: r\.side,\s*type: 'MARKET'/)
    expect(v3).toMatch(/export const HEDGE_SYMBOL = 'XRPUSDT'/)
    // The conversion order is guarded by the allowlist check right above it.
    expect(v3).toMatch(/if \(!Object\.values\(REBALANCE_SYMBOLS\)\.includes\(r\.symbol\)\) throw[^\n]*\n\s*const res = await signed\.request[^\n]*\n\s*symbol: r\.symbol,\s*side: r\.side,\s*type: 'MARKET'/)
    expect(v3).toMatch(/REBALANCE_SYMBOLS: Readonly<Record<string, string>> = \{ USD1: 'USD1USDT', USDC: 'USDCUSDT' \}/)
  })
})

describe('maker probe v3 - stablecoin rebalancing', () => {
  it('refills a low quote currency from USDT with a MARKET buy on its USDT pair', async () => {
    const { ex, run } = setup()
    ex.balances = { USD1: 1.7, USDC: 10, XRP: 10, USDT: 10 }
    await run(1)
    // USD1 $1.70 < $2.50 -> target $4.50: buy 2.8 / 1.00021 = 2.79 USD1
    expect(ex.converts).toEqual([expect.objectContaining({ symbol: 'USD1USDT', side: 'BUY', quantity: '2.79' })])
  })

  it('the rebalance budget is per rolling 24 h: used up, it pauses refills; a day later they resume', async () => {
    const { ex, run, clock } = setup({ rebalanceMaxTotalUsd: 2.8, durationMs: 2 * 86_400_000 })
    ex.balances = { USD1: 1.7, USDC: 10, XRP: 10, USDT: 10 }
    await run(1)
    expect(ex.converts).toHaveLength(1) // $2.79: the whole budget
    ex.balances.USD1 = 0.3 // + ~$2 locked in our open bid: still below the $2.50 floor
    await run(61)
    expect(ex.converts).toHaveLength(1)
    clock.t += 86_400_000
    await run(31)
    expect(ex.converts).toHaveLength(2)
  })

  it('refills USDT by selling the richest stablecoin', async () => {
    const { ex, run } = setup()
    ex.balances = { USD1: 10, USDC: 6, XRP: 10, USDT: 2 }
    await run(1)
    // USDT $2 < $4.50 -> target $5.50: $3.50 from USD1 (spare $6) -> sell floor(3.5 / 1.0002) = 3.49
    expect(ex.converts).toEqual([expect.objectContaining({ symbol: 'USD1USDT', side: 'SELL', quantity: '3.49' })])
  })

  it('stable -> stable goes through USDT in two conversions a few seconds apart', async () => {
    const { ex, run } = setup()
    ex.balances = { USD1: 1, USDC: 10, XRP: 10, USDT: 5.5 }
    await run(1)
    expect(ex.converts).toEqual([expect.objectContaining({ symbol: 'USDCUSDT', side: 'SELL' })])
    await run(5)
    expect(ex.converts).toHaveLength(2)
    expect(ex.converts[1]).toMatchObject({ symbol: 'USD1USDT', side: 'BUY' })
    expect(ex.balances.USD1).toBeGreaterThan(4.4)
  })

  it('does nothing when every stablecoin is above its floor, and counts resting bids as held', async () => {
    const { ex, run } = setup()
    // free USD1 1.0 + a resting ~$2 bid = ~$3 >= $2.50
    ex.balances = { USD1: 3, USDC: 10, XRP: 10, USDT: 10 }
    await run(1)
    ex.balances.USD1 = 1.0
    await run(40)
    expect(ex.converts).toEqual([])
  })

  it('logs and skips when no stablecoin can spare enough', async () => {
    const { ex, run, logs } = setup()
    ex.balances = { USD1: 1, USDC: 2, XRP: 10, USDT: 4.6 }
    await run(1)
    expect(ex.converts).toEqual([])
    expect(logs.some((l) => /cannot rebalance USD1/.test(l))).toBe(true)
  })

  it('pauses when the conversion pair is off its peg', async () => {
    const { ex, engine, logs } = setup()
    ex.balances = { USD1: 1, USDC: 10, XRP: 10, USDT: 10 }
    engine.onTop('XRPUSDT', { bid: 1.3713, ask: 1.3715 })
    engine.onTop('USD1USDT', { bid: 0.98, ask: 0.9801 })
    engine.onTop('USDCUSDT', { bid: 1.00108, ask: 1.00109 })
    engine.onTop('XRPUSD1', { bid: 1.39, ask: 1.4 })
    engine.onTop('XRPUSDC', { bid: 1.3698, ask: 1.3704 })
    await engine.tick()
    await engine.flush()
    expect(ex.converts).toEqual([])
    expect(logs.some((l) => /rebalance paused: USD1USDT/.test(l))).toBe(true)
  })

  it('switches itself off after 3 failed conversions; the run keeps going', async () => {
    const { ex, engine, run, logs } = setup()
    ex.balances = { USD1: 1, USDC: 10, XRP: 10, USDT: 10 }
    ex.convertMode = 'fail'
    await run(200)
    expect(ex.converts).toHaveLength(3)
    expect(logs.some((l) => /REBALANCING DISABLED/.test(l))).toBe(true)
    expect(engine.stopping).toBe(false)
    expect(engine.summary().totals.rebalance).toMatchObject({ conversions: 0, failures: 3, disabled: true })
  })

  it('is off with rebalance: false and in paper mode', async () => {
    const a = setup({ rebalance: false })
    a.ex.balances = { USD1: 1, USDC: 10, XRP: 10, USDT: 10 }
    await a.run(5)
    expect(a.ex.converts).toEqual([])
    const b = setup({}, false)
    await b.run(5)
    expect(b.ex.converts).toEqual([])
  })

  it('the live adapter refuses a conversion on any other symbol before sending anything', async () => {
    let calls = 0
    const fetchFn = (async () => {
      calls++
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    const ex = mexcV3Exchange(fetchFn, new SignedClient({ apiKey: 'k', apiSecret: 's', fetchFn }))
    await expect(ex.placeConvertMarket({ symbol: 'XRPUSDT', side: 'SELL', quantity: '1', clientOrderId: 'x' })).rejects.toThrow(/not a rebalance pair/)
    expect(calls).toBe(0)
  })
})

describe('maker probe v3 - stopping rule', () => {
  const roundTrip = async (h: ReturnType<typeof setup>, i: number) => {
    const { ex, engine, run, fill } = h
    const sym = i % 2 ? 'XRPUSD1' : 'XRPUSDC' // the filled quote is only replaced after the next reconcile
    const buy = [...ex.open.values()].find((o) => o.symbol === sym && o.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: sym, orderId: buy.orderId, tradeId: `q${i}`, side: 'BUY', price: buy.price, qty: buy.origQty }))
    ex.open.delete(buy.clientOrderId)
    await engine.flush()
    const hedge = ex.hedgesSent.at(-1)!
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: `h${i}`, tradeId: `h${i}`, clientOrderId: hedge.clientOrderId, side: 'SELL', price: 1.3713, qty: Number(hedge.quantity), isMaker: false }))
    await run(3)
  }

  it('stops as soon as the round-trip target is reached and counts that as a complete run', async () => {
    const h = setup({ targetRoundTrips: 2 })
    await h.run(1)
    await roundTrip(h, 1)
    expect(h.engine.stopping).toBe(false)
    await roundTrip(h, 2)
    expect(h.engine.stopReason).toBe('round-trip target reached (2)')
    expect(h.engine.summary().complete).toBe(true)
  })

  it('targetRoundTrips: 0 runs the full duration', async () => {
    const h = setup({ targetRoundTrips: 0 })
    await h.run(1)
    await roundTrip(h, 1)
    await roundTrip(h, 2)
    expect(h.engine.stopping).toBe(false)
  })
})

describe('maker probe v3 - funding check and hedge-failure streak', () => {
  it('refuses to start with less XRP than three $2 sell quotes, and says how much to buy', async () => {
    const { ex, engine } = setup()
    ex.balances = { USD1: 10, USDC: 10, XRP: 2.3, USDT: 10 }
    await engine.start()
    // 3 x $2 / 1.3714 x 1.01 = 4.42 XRP
    expect(engine.stopReason).toMatch(/not enough XRP: have 2\.30, need >= 4\.42 .* buy 2\.17 XRP on XRPUSDT/)
  })

  it('starts with enough XRP and logs the funding', async () => {
    const { ex, engine, logs } = setup()
    ex.balances = { USD1: 4.5, USDC: 4.5, XRP: 4.5, USDT: 5.5 }
    await engine.start()
    expect(engine.stopping).toBe(false)
    expect(logs.some((l) => /^funding: XRP 4\.50 \(need >= 4\.42\), USDT 5\.50, USD1 4\.50, USDC 4\.50$/.test(l))).toBe(true)
  })

  it('only a streak of hedge failures stops the run; a filled hedge resets it', async () => {
    const { ex, engine, run, fill, logs } = setup()
    await run(1)
    const failures = () => logs.filter((l) => l.startsWith('HEDGE FAILED')).length
    /** Fill our resting bid on `symbol` while every hedge times out unseen, until `n` failures in total. */
    const failTo = async (symbol: string, n: number) => {
      ex.hedgeMode = 'timeout'
      ex.status = null // unknown to the exchange -> failure, then a retry
      const buy = ex.placed.find((p) => p.symbol === symbol && p.side === 'BUY')!
      engine.onOwnFill(fill({ symbol, orderId: ex.open.get(buy.clientOrderId)!.orderId, tradeId: symbol, side: 'BUY', price: Number(buy.price), qty: Number(buy.quantity) }))
      await engine.flush()
      for (let i = 0; i < 60 && failures() < n; i++) await run(1)
    }
    const fillLastHedge = async () => {
      const h = ex.hedgesSent.at(-1)!
      engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: `h-${h.clientOrderId}`, tradeId: h.clientOrderId, clientOrderId: h.clientOrderId, side: 'SELL', price: 1.3713, qty: Number(h.quantity), isMaker: false }))
      await engine.flush()
    }
    await failTo('XRPUSD1', 2)
    await fillLastHedge() // the third attempt goes through
    expect(engine.stopping).toBe(false)
    await failTo('XRPUSDC', 4) // two more: 4 in total, but only 2 in a row
    expect(engine.stopping).toBe(false)
    expect(engine.summary().totals.hedgeFailures).toBe(4)
    await failTo('XRPUSDC', 5) // the third in a row stops the run
    expect(engine.stopReason).toMatch(/hedge failed 3 times in a row/)
  })
})

describe('maker probe v3 - dashboard state', () => {
  it('exposes pairs, our quotes with their edge, exposure and totals, and converts to a valid wire snapshot', async () => {
    const { engine, run } = setup()
    await run(1)
    const st = engine.dashboardState()
    expect(st.live).toBe(true)
    expect(st.running).toBe(true)
    expect(st.pairs.map((p) => p.symbol)).toEqual(['XRPUSD1', 'XRPUSDC'])
    const q = st.pairs[0]!.quotes
    expect(q.map((x) => x.side).sort()).toEqual(['BUY', 'SELL'])
    for (const x of q) expect(x.edgeBps!).toBeGreaterThanOrEqual(DEFAULT_V3.cancelEdgeBps)
    expect(st.balances).toMatchObject({ USDT: 10, XRP: 10, USD1: 10, USDC: 10 })
    const ev = toProbeEvent(st, 0)
    expect(ServerEventSchema.parse(ev)).toEqual(ev)
    engine.requestStop('test')
    expect(engine.dashboardState()).toMatchObject({ running: false, stopReason: 'test' })
  })
})

describe('maker probe v3.1 - spread rule', () => {
  it('quotes only pairs whose market spread is at least 8 bps', async () => {
    // test book: XRPUSD1 1.3689 / 1.3731 (≈ 30.6 bps), XRPUSDC 1.3698 / 1.3704 (≈ 4.4 bps)
    const { ex, run, logs } = setup({ minMarketSpreadBps: 8 })
    await run(3)
    expect(new Set(ex.placed.map((p) => p.symbol))).toEqual(new Set(['XRPUSD1']))
    expect(logs.filter((l) => l.startsWith('PAUSE XRPUSDC'))).toHaveLength(1) // logged once, not every tick
  })

  it('cancels a pair\'s quotes when its spread narrows, and resumes when it widens again', async () => {
    const { ex, engine, run, logs } = setup({ minMarketSpreadBps: 8 })
    await run(1)
    const usd1 = ex.placed.filter((p) => p.symbol === 'XRPUSD1').map((p) => p.clientOrderId)
    expect(usd1).toHaveLength(2)
    // someone quotes XRPUSD1 tightly: 1.3709 / 1.3711 ≈ 1.5 bps
    engine.onTop('XRPUSD1', { bid: 1.3709, ask: 1.3711 })
    await engine.flush()
    expect(ex.cancelled).toEqual(expect.arrayContaining(usd1))
    expect(engine.dashboardState().pairs.find((p) => p.symbol === 'XRPUSD1')!.pausedReason).toMatch(/market spread 1\.5 bps < 8 bps/)
    // back to wide (the run helper feeds the wide book again)
    const before = ex.placed.length
    await run(3)
    expect(ex.placed.filter((p) => p.symbol === 'XRPUSD1').length).toBeGreaterThan(2)
    expect(ex.placed.length).toBeGreaterThan(before)
    expect(logs.some((l) => l.startsWith('RESUME XRPUSD1'))).toBe(true)
    expect(engine.dashboardState().pairs.find((p) => p.symbol === 'XRPUSD1')!.pausedReason).toBeNull()
  })

  it('does not pause when the narrow spread is formed by our own quote (no cancel / re-quote churn)', async () => {
    const { ex, engine, run, logs } = setup({ minMarketSpreadBps: 8 })
    await run(1)
    const bid = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    // our bid is now the best bid; another trader posts an ask 3 ticks above it (≈ 2.2 bps)
    engine.onTop('XRPUSD1', { bid: Number(bid.price), ask: Number(bid.price) + 0.0003 })
    await engine.flush()
    expect(logs.some((l) => l.startsWith('PAUSE XRPUSD1'))).toBe(false)
    expect(ex.cancelled).not.toContain(bid.clientOrderId)
  })

    it('0 turns the rule off', async () => {
    const { ex, run } = setup({ minMarketSpreadBps: 0 })
    await run(1)
    expect(new Set(ex.placed.map((p) => p.symbol))).toEqual(new Set(['XRPUSD1', 'XRPUSDC']))
  })
})

describe('maker probe - 10 ms prices and momentum guard', () => {
  /** Advance `n` seconds with XRPUSDT at bid/ask (everything else as in the default feed). */
  const stepper = (h: ReturnType<typeof setup>) => async (n: number, bid = 1.3713, ask = 1.3715) => {
    for (let i = 0; i < n; i++) {
      h.feed(bid, ask)
      await h.engine.tick()
      await h.engine.flush()
      h.clock.t += 1_000
    }
  }
  const count = (h: ReturnType<typeof setup>, side: 'BUY' | 'SELL') => h.ex.placed.filter((p) => p.side === side).length

  it('current settings: 10 ms prices, 10 bps quotes (cancel < 5), spread rule 8 bps; momentum guard OFF, switch = 2 bps / 1 s / 2 s', () => {
    expect(DEFAULT_V3).toMatchObject({
      feedInterval: '10ms',
      marginBps: 10,
      cancelEdgeBps: 5,
      tooFarEdgeBps: 20,
      guardMoveBps: 0,
      guardWindowMs: 1_000,
      guardPauseMs: 2_000,
      minMarketSpreadBps: 8,
    })
    expect(GUARD_ON_BPS).toBe(2)
  })

  it('guard off (default): a fast XRP move triggers no guard', async () => {
    const h = setup({ guardMoveBps: DEFAULT_V3.guardMoveBps })
    const step = stepper(h)
    await step(3)
    await step(1, 1.3683, 1.3685) // −22 bps
    expect(h.logs.some((l) => l.startsWith('GUARD:'))).toBe(false)
    expect(h.engine.summary().totals.guardTriggers).toBe(0)
    expect(h.engine.dashboardState().guard.momentumOn).toBe(false)
  })

  it('subscribes to the 10 ms streams', () => {
    const h = setup({ feedInterval: '10ms' })
    expect(h.engine.channels().every((c) => c.includes('@10ms@'))).toBe(true)
  })

  it('guard on: XRP falling ≥ 2 bps in 1 s pulls our bids at once and keeps them off 2 s; asks keep quoting', async () => {
    const h = setup({ guardMoveBps: GUARD_ON_BPS, guardPauseMs: DEFAULT_V3.guardPauseMs })
    const step = stepper(h)
    await step(3)
    const openBids = [...h.ex.open.values()].filter((o) => o.side === 'BUY').map((o) => o.clientOrderId)
    expect(openBids).toHaveLength(2)
    const sellsBefore = count(h, 'SELL')
    await step(1, 1.3683, 1.3685) // −22 bps
    expect(h.logs.filter((l) => l.startsWith('GUARD: XRP falling'))).toHaveLength(1)
    expect(h.ex.cancelled).toEqual(expect.arrayContaining(openBids))
    const bidsAfterDrop = count(h, 'BUY')
    expect(h.engine.dashboardState().guard.momentumOn).toBe(true)
    await step(1, 1.3683, 1.3685) // still inside the 2 s pause
    expect(count(h, 'BUY')).toBe(bidsAfterDrop)
    expect(count(h, 'SELL')).toBeGreaterThan(sellsBefore) // asks re-quoted at the new fair
    await step(2, 1.3683, 1.3685) // pause over
    expect(count(h, 'BUY')).toBeGreaterThan(bidsAfterDrop)
    expect(h.engine.summary().totals.guardTriggers).toBe(1)
  })

})

describe('maker probe v3.3 - Binance early warning', () => {
  const V33 = { leaderGuardBps: 2 }
  /** Advance `n` seconds; the leader (Binance spot) quotes at lbid/lask every 100 ms unless `leader` is false. */
  const stepper = (h: ReturnType<typeof setup>) => async (n: number, lbid = 1.3714, lask = 1.3716, leader = true) => {
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 10; k++) {
        if (leader) h.engine.onLeaderTop({ bid: lbid, ask: lask })
        h.clock.t += 100
      }
      h.feed()
      await h.engine.tick()
      await h.engine.flush()
    }
  }

  it('v3.3 defaults: early warning from Binance spot, 2 bps in 200 ms, 5 s pause, stale after 10 s', () => {
    expect(DEFAULT_V3).toMatchObject({ leaderGuardBps: 0, leaderWindowMs: 200, leaderPauseMs: 5_000, leaderStaleMs: 10_000, leaderFeed: 'binance-spot' })
    expect(EARLY_WARNING_ON_BPS).toBe(2)
  })

  it('does not quote until a Binance price has arrived', async () => {
    const h = setup(V33)
    await stepper(h)(3, 1.3714, 1.3716, false)
    expect(h.ex.placed).toEqual([])
    await stepper(h)(2)
    expect(h.ex.placed.length).toBeGreaterThan(0)
  })

  it('a Binance drop ≥ 2 bps within 200 ms pulls our bids at once (before MEXC moves), for 5 s; asks stay', async () => {
    const h = setup(V33)
    const step = stepper(h)
    await step(3)
    const bids = [...h.ex.open.values()].filter((o) => o.side === 'BUY').map((o) => o.clientOrderId)
    const asks = [...h.ex.open.values()].filter((o) => o.side === 'SELL').map((o) => o.clientOrderId)
    expect(bids).toHaveLength(2)
    // Binance falls 3.6 bps within 100 ms; MEXC spot has not moved
    h.engine.onLeaderTop({ bid: 1.3709, ask: 1.3711 })
    await h.engine.flush()
    expect(h.ex.cancelled).toEqual(expect.arrayContaining(bids))
    expect(h.ex.cancelled).not.toEqual(expect.arrayContaining(asks))
    expect(h.logs.filter((l) => l.startsWith('EARLY WARNING: Binance spot falling'))).toHaveLength(1)
    const placedBids = h.ex.placed.filter((p) => p.side === 'BUY').length
    await step(3, 1.3709, 1.3711) // still inside the 5 s pause
    expect(h.ex.placed.filter((p) => p.side === 'BUY').length).toBe(placedBids)
    await step(3, 1.3709, 1.3711)
    expect(h.ex.placed.filter((p) => p.side === 'BUY').length).toBeGreaterThan(placedBids)
    expect(h.engine.summary().totals).toMatchObject({ leaderGuardTriggers: 1 })
    expect(h.engine.dashboardState().guard.leaderTriggers).toBe(1)
  })

  it('a stale Binance price cancels everything and stops quoting until it is back', async () => {
    const h = setup(V33)
    const step = stepper(h)
    await step(3)
    const open = [...h.ex.open.values()].map((o) => o.clientOrderId)
    expect(open.length).toBe(4)
    await step(3, 1.3714, 1.3716, false) // 3 s without a Binance update: a quiet market, not a dead feed
    expect(h.ex.cancelled).not.toEqual(expect.arrayContaining(open))
    await step(8, 1.3714, 1.3716, false) // > 10 s: stale
    expect(h.ex.cancelled).toEqual(expect.arrayContaining(open))
    expect(h.logs.some((l) => l.startsWith('Binance price stale'))).toBe(true)
    expect(h.engine.dashboardState().streams.leader).toBe(false)
    const placed = h.ex.placed.length
    await step(1, 1.3714, 1.3716, false)
    expect(h.ex.placed.length).toBe(placed)
    await step(3)
    expect(h.ex.placed.length).toBeGreaterThan(placed)
    expect(h.engine.dashboardState().streams.leader).toBe(true)
  })

  it('a dropped Binance connection cancels everything at once; quoting resumes with the next Binance price', async () => {
    const h = setup(V33)
    const step = stepper(h)
    await step(3)
    const open = [...h.ex.open.values()].map((o) => o.clientOrderId)
    h.engine.onLeaderDisconnected()
    await h.engine.flush()
    expect(h.ex.cancelled).toEqual(expect.arrayContaining(open))
    expect(h.logs.some((l) => l.startsWith('Binance price stale or disconnected'))).toBe(true)
    const placed = h.ex.placed.length
    await step(1, 1.3714, 1.3716, false)
    expect(h.ex.placed.length).toBe(placed)
    await step(3)
    expect(h.ex.placed.length).toBeGreaterThan(placed)
  })

  it('counts quote fills that come within 1 s of an early warning', async () => {
    const h = setup(V33)
    await stepper(h)(3)
    const ask = [...h.ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'SELL')!
    h.engine.onLeaderTop({ bid: 1.3709, ask: 1.3711 }) // warning pulls bids; our ask is still up
    h.engine.onOwnFill(h.fill({ symbol: 'XRPUSD1', orderId: ask.orderId, tradeId: 'w1', side: 'SELL', price: ask.price, qty: ask.origQty }))
    expect(h.engine.summary().totals).toMatchObject({ fillsWithin1sOfWarning: 1 })
  })
})

describe('quote size', () => {
  it('$2 keeps every limit exactly as before', () => {
    expect(scaledToOrderSize(DEFAULT_V3, 2)).toEqual(DEFAULT_V3)
  })

  it('size-based limits scale with the quote size; the loss limit stays fixed', () => {
    const c = scaledToOrderSize(DEFAULT_V3, 10)
    expect(c).toMatchObject({
      orderUsd: 10,
      maxExposureUsd: 15,
      maxHedgeUsd: 25,
      rebalanceLowUsd: 12.5,
      rebalanceTargetUsd: 22.5,
      usdtLowUsd: 22.5,
      usdtTargetUsd: 27.5,
      rebalanceMaxOrderUsd: 30,
      rebalanceMaxTotalUsd: 300,
      lossLimitUsd: DEFAULT_V3.lossLimitUsd,
    })
    // small sizes never go below the original floors
    expect(scaledToOrderSize(DEFAULT_V3, 1.5)).toMatchObject({ maxExposureUsd: 3, maxHedgeUsd: 5, rebalanceMaxOrderUsd: 6, rebalanceMaxTotalUsd: 60 })
  })

  it('refuses sizes outside $1.5-$50', () => {
    expect(() => scaledToOrderSize(DEFAULT_V3, 1)).toThrow(/1.5-\$50/)
    expect(() => scaledToOrderSize(DEFAULT_V3, 60)).toThrow()
  })

  it('quotes at the chosen size: $10 ≈ 7.29 XRP on XRPUSD1', async () => {
    const { orderUsd, maxExposureUsd, maxHedgeUsd, rebalanceLowUsd, rebalanceTargetUsd, usdtLowUsd, usdtTargetUsd } = scaledToOrderSize(DEFAULT_V3, 10)
    const { ex, run } = setup({ orderUsd, maxExposureUsd, maxHedgeUsd, rebalanceLowUsd, rebalanceTargetUsd, usdtLowUsd, usdtTargetUsd })
    ex.balances = { USD1: 40, USDC: 40, XRP: 40, USDT: 40 }
    await run(1)
    const bid = ex.placed.find((p) => p.symbol === 'XRPUSD1' && p.side === 'BUY')!
    expect(Number(bid.price) * Number(bid.quantity)).toBeGreaterThan(9.9)
    expect(Number(bid.price) * Number(bid.quantity)).toBeLessThanOrEqual(10.01)
  })
})

describe('pair choice', () => {
  it('--pairs: default both; a subset in the fixed order; unknown or empty refused', () => {
    expect(parsePairs(undefined)).toEqual(['XRPUSD1', 'XRPUSDC'])
    expect(parsePairs('XRPUSD1')).toEqual(['XRPUSD1'])
    expect(parsePairs('xrpusdc, XRPUSD1')).toEqual(['XRPUSD1', 'XRPUSDC'])
    expect(() => parsePairs('XRPEUR')).toThrow(/unknown: XRPEUR/)
    expect(() => parsePairs('')).toThrow(/one or more/)
  })

  it('XRPUSD1 only: quotes only that pair and never rebalances into USDC', async () => {
    const clock = { t: 1_760_000_000_000 }
    const ex = new FakeV3()
    ex.balances = { USD1: 10, USDC: 0, XRP: 10, USDT: 10 }
    const engine = new MakerProbeV3({ ...DEFAULT_V3, live: true, minMarketSpreadBps: 0, leaderGuardBps: 0, marginBps: 5, cancelEdgeBps: 2.5, feedInterval: '100ms' }, [XRPUSD1], HEDGE, {
      ex,
      marketPublic: ex,
      now: () => clock.t,
      log: () => {},
      event: () => {},
      serverOffsetMs: 0,
    })
    engine.setPrivateUp(true, 'test')
    for (let i = 0; i < 40; i++) {
      engine.onTop('XRPUSDT', { bid: 1.3713, ask: 1.3715 })
      engine.onTop('USD1USDT', { bid: 1.0002, ask: 1.00021 })
      engine.onTop('USDCUSDT', { bid: 1.00108, ask: 1.00109 })
      engine.onTop('XRPUSD1', { bid: 1.3689, ask: 1.3731 })
      await engine.tick()
      await engine.flush()
      clock.t += 1_000
    }
    expect(ex.placed.length).toBeGreaterThan(0)
    expect(ex.placed.every((p) => p.symbol === 'XRPUSD1')).toBe(true)
    expect(ex.converts.filter((c) => c.symbol === 'USDCUSDT')).toEqual([])
  })
})

describe('network outages', () => {
  const TIMEOUT = 'The operation was aborted due to timeout'

  it('classifies network errors (pause) vs other errors (old 180 s rule)', () => {
    expect(isNetworkError(TIMEOUT)).toBe(true)
    expect(isNetworkError('fetch failed')).toBe(true)
    expect(isNetworkError('GET /api/v3/myTrades: HTTP 503 Service Unavailable')).toBe(true)
    expect(isNetworkError('connect ECONNREFUSED 1.2.3.4:443')).toBe(true)
    expect(isNetworkError('GET /api/v3/myTrades: HTTP 400 Timestamp for this request is outside of the recvWindow.')).toBe(true)
    expect(isNetworkError('GET /api/v3/myTrades: HTTP 401 Unauthorized')).toBe(false)
    expect(isNetworkError('POST /api/v3/order: HTTP 400 Insufficient balance')).toBe(false)
  })

  it('no open position: pauses after 30 s, keeps running, reconciles and resumes when MEXC answers again', async () => {
    const { ex, engine, run, logs } = setup()
    await run(3)
    const resting = [...ex.open.keys()]
    expect(resting.length).toBeGreaterThan(0)
    ex.netDown = TIMEOUT
    await run(40)
    expect(logs.some((l) => l.startsWith('OUTAGE: MEXC unreachable'))).toBe(true)
    expect(engine.dashboardState().outage).toMatchObject({ paused: true, count: 1 })
    const placedDuring = ex.placed.length
    await run(200) // well past the old 180 s stop
    expect(engine.stopping).toBe(false)
    expect(ex.placed.length).toBe(placedDuring) // nothing new while paused
    ex.netDown = null
    await run(3)
    expect(logs.some((l) => l.startsWith('network back: resumed after'))).toBe(true)
    // Quotes whose cancels failed during the outage were still resting: reconciled as strays and cancelled.
    expect(ex.cancelled).toEqual(expect.arrayContaining(resting))
    expect(ex.placed.length).toBeGreaterThan(placedDuring) // quoting again
    expect(engine.summary().totals.outages).toMatchObject({ count: 1 })
    expect(engine.summary().totals.outages.longestMs).toBeGreaterThanOrEqual(230_000)
  })

  it('a fill made during the outage is picked up and hedged on recovery', async () => {
    const { ex, engine, run, clock } = setup()
    await run(3)
    const buy = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'BUY')!
    ex.netDown = TIMEOUT
    await run(40)
    ex.trades.push({ symbol: 'XRPUSD1', id: 'x1', orderId: buy.orderId, time: clock.t, price: buy.price, qty: buy.origQty, isBuyer: true, isMaker: true, commission: 0, commissionAsset: 'USD1' })
    ex.netDown = null
    await run(3)
    expect(ex.hedgesSent).toEqual([expect.objectContaining({ side: 'SELL', quantity: buy.origQty.toFixed(2) })])
    expect(engine.stopping).toBe(false)
  })

  it('an outage longer than maxOutageMs stops the run', async () => {
    const { ex, engine, run } = setup({ maxOutageMs: 120_000 })
    await run(3)
    ex.netDown = TIMEOUT
    await run(125)
    expect(engine.stopReason).toMatch(/^network outage over 2 min/)
  })

  it('not a network error (e.g. a revoked key): the old rule, stop after 180 s', async () => {
    const { ex, engine, run, logs } = setup()
    await run(3)
    ex.netDown = 'GET /api/v3/myTrades: HTTP 401 Unauthorized'
    await run(185)
    expect(logs.some((l) => l.startsWith('OUTAGE'))).toBe(false)
    expect(engine.stopReason).toMatch(/^errors persisted 18\d s: .*401/)
  })

  it('with an open position: pauses too (no 180 s stop), and hedges it as soon as MEXC answers', async () => {
    const { ex, engine, run, fill, logs } = setup({ hedgeMaxRetries: 1000 })
    await run(3)
    const buy = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'BUY')!
    ex.netDown = TIMEOUT
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: buy.orderId, side: 'BUY', price: buy.price, qty: buy.origQty }))
    await run(240)
    expect(logs.some((l) => /^OUTAGE: .*open position or unconfirmed hedge/.test(l))).toBe(true)
    expect(engine.stopping).toBe(false)
    ex.netDown = null
    ex.status = null
    await run(20)
    expect(logs.some((l) => l.startsWith('network back'))).toBe(true)
    expect(ex.hedgesSent.at(-1)).toMatchObject({ side: 'SELL', quantity: buy.origQty.toFixed(2) })
  })
})

describe('small leftovers', () => {
  it('a partial fill below $1.05 waits for the next fill; that wait is reported apart from hedge speed', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const buy = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'BUY')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: buy.orderId, tradeId: 'p1', side: 'BUY', price: buy.price, qty: 0.5 })) // ≈ $0.69: unhedgeable
    await run(60)
    expect(ex.hedgesSent).toEqual([])
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: buy.orderId, tradeId: 'p2', side: 'BUY', price: buy.price, qty: 0.9 }))
    await engine.flush()
    expect(ex.hedgesSent).toEqual([expect.objectContaining({ side: 'SELL', quantity: '1.40' })])
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: 'h9', tradeId: 'h9', clientOrderId: ex.hedgesSent[0]!.clientOrderId, side: 'SELL', price: 1.3713, qty: 1.4, isMaker: false }))
    expect(engine.roundTrips.map((r) => r.smallLeftoverWait)).toEqual([true, false])
    const s = engine.summary().totals
    expect(s.smallLeftovers.roundTrips).toBe(1)
    expect(s.smallLeftovers.maxWaitMs).toBeGreaterThanOrEqual(60_000)
    expect(s.smallLeftovers.maxUsd).toBeCloseTo(0.5 * 1.3714, 2)
    expect(s.hedgeDelayMs.max).toBeLessThan(60_000) // only the promptly hedged fill
  })
})

describe('netting offsetting quote fills', () => {
  it('a leftover buy and a later sell close against each other instead of waiting for a hedge forever', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const buy = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'BUY')!
    const sell = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'SELL')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: buy.orderId, tradeId: 'b1', side: 'BUY', price: buy.price, qty: 0.5 })) // unhedgeable alone
    await run(30)
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: sell.orderId, tradeId: 's1', side: 'SELL', price: sell.price, qty: 1.4 }))
    await engine.flush()
    expect(engine.roundTrips).toHaveLength(1) // the buy: closed against the sell
    expect(engine.roundTrips[0]).toMatchObject({ side: 'BUY', netted: true, hedgeSlippageBps: null })
    expect(ex.hedgesSent).toEqual([expect.objectContaining({ side: 'BUY', quantity: '0.90' })]) // only the rest
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: 'h1', tradeId: 'h1', clientOrderId: ex.hedgesSent[0]!.clientOrderId, side: 'BUY', price: 1.3715, qty: 0.9, isMaker: false }))
    expect(engine.roundTrips).toHaveLength(2)
    expect(engine.roundTrips[1]).toMatchObject({ side: 'SELL', netted: true })
    // Combined P&L is exact: the mid used for netting cancels out.
    const usd1 = (1.0002 + 1.00021) / 2
    const want = 0.5 * (sell.price - buy.price) * usd1 + 0.9 * (sell.price * usd1 - 1.3715)
    expect(engine.roundTrips.reduce((a, r) => a + r.pnlUsd, 0)).toBeCloseTo(want, 9)
    const t = engine.summary().totals
    expect(t.netted.roundTrips).toBe(2)
    expect(t.hedgeDelayMs.max).toBeNull() // netted waits are not hedge speed
  })

  it('does not net while a hedge is in flight (that hedge belongs to the first fill)', async () => {
    const { ex, engine, run, fill } = setup()
    await run(1)
    const buy = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'BUY')!
    const sell = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'SELL')!
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: buy.orderId, tradeId: 'b1', side: 'BUY', price: buy.price, qty: 1.45 }))
    await engine.flush()
    expect(ex.hedgesSent).toHaveLength(1)
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: sell.orderId, tradeId: 's1', side: 'SELL', price: sell.price, qty: 1.45 }))
    expect(engine.roundTrips).toHaveLength(0)
    engine.onOwnFill(fill({ symbol: 'XRPUSDT', orderId: 'h1', tradeId: 'h1', clientOrderId: ex.hedgesSent[0]!.clientOrderId, side: 'SELL', price: 1.3713, qty: 1.45, isMaker: false }))
    await run(1)
    expect(engine.roundTrips.map((r) => [r.side, r.netted])).toEqual([['BUY', false]])
    expect(ex.hedgesSent.at(-1)).toMatchObject({ side: 'BUY', quantity: '1.45' }) // the sell gets its own hedge
  })
})

describe('hourly quiet window', () => {
  // The test clock starts at :53:20 past the hour.
  it('off by default: quotes straight through the top of the hour', async () => {
    const { engine, run, logs } = setup()
    expect(engine.inQuietWindow(1_760_000_000_000 + 400_000)).toBe(false)
    await run(420)
    expect(logs.some((l) => l.startsWith('QUIET'))).toBe(false)
    expect(engine.dashboardState().quiet).toEqual({ on: false, active: false, count: 0 })
  })

  it('on: cancels every quote from :59:30, places nothing until :09:00, then quotes again', async () => {
    const { ex, engine, run, logs, clock } = setup({ quietHourly: true })
    await run(360) // to :59:20
    expect(engine.dashboardState().quiet.active).toBe(false)
    const resting = [...ex.open.keys()]
    expect(resting.length).toBeGreaterThan(0)
    await run(15) // past :59:30
    expect(logs.some((l) => l.startsWith('QUIET: hourly window :59:30-:09:00'))).toBe(true)
    expect(engine.dashboardState().quiet).toEqual({ on: true, active: true, count: 1 })
    expect(ex.cancelled).toEqual(expect.arrayContaining(resting))
    expect(ex.open.size).toBe(0)
    const placed = ex.placed.length
    await run(500) // to about :08:00
    expect(Math.floor(clock.t / 1000) % 3600).toBeLessThan(540)
    expect(ex.placed.length).toBe(placed)
    await run(70) // past :09:00
    expect(logs.some((l) => l === 'quiet window over: quoting resumes')).toBe(true)
    expect(ex.placed.length).toBeGreaterThan(placed)
    expect(engine.summary().totals.quietWindows).toBe(1)
  })

  it('hedging continues inside the window', async () => {
    const { ex, engine, run, fill } = setup({ quietHourly: true })
    await run(360)
    const buy = [...ex.open.values()].find((o) => o.symbol === 'XRPUSD1' && o.side === 'BUY')!
    await run(15) // quiet now; the fill below raced the cancel
    engine.onOwnFill(fill({ symbol: 'XRPUSD1', orderId: buy.orderId, tradeId: 'q1', side: 'BUY', price: buy.price, qty: buy.origQty }))
    await engine.flush()
    expect(ex.hedgesSent).toEqual([expect.objectContaining({ side: 'SELL', quantity: buy.origQty.toFixed(2) })])
  })
})
