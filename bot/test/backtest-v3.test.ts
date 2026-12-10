import { describe, expect, it } from 'vitest'
import { applyOverrides, combinations, DEFAULT_SIM, LiveBotBook, parseSweep, replay, Scheduler, SimExchange, type SimSettings } from '../tools/backtest-v3.js'
import type { V2Pair } from '../tools/maker-probe-v2.js'
import { DEFAULT_V3, scaledToOrderSize, type HedgeSpec, type OwnFill, type V3Config } from '../tools/maker-probe-v3.js'
import type { RecLine } from '../tools/market-recording.js'

const XRPUSD1: V2Pair = { symbol: 'XRPUSD1', base: 'XRP', quote: 'USD1', baseLeg: 'XRPUSDT', quoteLeg: 'USD1USDT', priceDecimals: 4, qtyDecimals: 2, minNotional: 1 }
const HEDGE: HedgeSpec = { symbol: 'XRPUSDT', qtyDecimals: 2, minNotional: 1 }
const T0 = 1_800_000_000_000
const NO_SNIPER: SimSettings = { ...DEFAULT_SIM, sniper: false }

/** Observe a request's outcome from the moment it is made (its rejection happens while the clock runs). */
const settled = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e: String(e) }))

/** XRPUSDT 1.0000/1.0001, USD1 at par, XRPUSD1 wide (0.99/1.01): fair ≈ 1.00005. */
function market(sim: SimSettings = NO_SNIPER, balances: Record<string, number> = { XRP: 40, USDT: 20, USD1: 20 }) {
  const sched = new Scheduler(T0)
  const ex = new SimExchange(sched, sim, [XRPUSD1], balances)
  const fills: OwnFill[] = []
  ex.onFill = (f) => fills.push(f)
  ex.onTop('XRPUSDT', { bid: 1, ask: 1.0001, bq: 1_000, aq: 1_000 })
  ex.onTop('USD1USDT', { bid: 0.9999, ask: 1.0001, bq: 1_000, aq: 1_000 })
  ex.onTop('XRPUSD1', { bid: 0.99, ask: 1.01, bq: 10, aq: 10 })
  /** Advance the clock by ms, running everything due. */
  const step = async (ms: number) => {
    const target = sched.now + ms
    await sched.runUntil(target)
    sched.now = Math.max(sched.now, target)
  }
  const bid = (price = '0.9990', clientOrderId = 'q1') => ex.placeLimitMaker({ symbol: 'XRPUSD1', side: 'BUY', price, quantity: '5.00', clientOrderId })
  return { sched, ex, fills, step, bid }
}

describe('simulated exchange — quotes', () => {
  it('a quote is live only after the order latency, and a trade through its price fills it at our price', async () => {
    const { sched, ex, fills, step, bid } = market()
    const placed = bid()
    ex.onDeal('XRPUSD1', 0.98, 10, 'sell') // before the order reached the exchange
    await step(40)
    await expect(placed).resolves.toEqual({ orderId: expect.any(String) })
    ex.onDeal('XRPUSD1', 0.98, 10, 'buy') // wrong side: an aggressive buyer does not hit bids
    ex.onDeal('XRPUSD1', 0.98, 3, 'sell')
    await step(20)
    expect(fills).toEqual([expect.objectContaining({ symbol: 'XRPUSD1', side: 'BUY', price: 0.999, qty: 3, clientOrderId: 'q1', isMaker: true, time: T0 + 40, source: 'stream' })])
    expect(ex.stats.flowFills).toBe(1)
    expect(sched.now).toBe(T0 + 60)
  })

  it('at exactly our price, the quantity others had there first trades before us', async () => {
    const { ex, fills, step, bid } = market()
    ex.onTop('XRPUSD1', { bid: 0.999, ask: 1.01, bq: 100, aq: 10 })
    void bid()
    await step(40)
    ex.onDeal('XRPUSD1', 0.999, 50, 'sell')
    await step(20)
    expect(fills).toEqual([])
    ex.onTop('XRPUSD1', { bid: 0.999, ask: 1.01, bq: 30, aq: 10 }) // others cancelled: at most 30 left ahead of us
    ex.onDeal('XRPUSD1', 0.999, 32, 'sell')
    await step(20)
    expect(fills.map((f) => f.qty)).toEqual([2])
  })

  it('a quote behind a better price waits until that price is gone', async () => {
    const { ex, fills, step, bid } = market()
    ex.onTop('XRPUSD1', { bid: 0.9995, ask: 1.01, bq: 7, aq: 10 })
    void bid()
    await step(40)
    ex.onDeal('XRPUSD1', 0.9995, 7, 'sell')
    ex.onTop('XRPUSD1', { bid: 0.998, ask: 1.01, bq: 7, aq: 10 }) // the better bid and ours are the only ones left: ours is best
    ex.onDeal('XRPUSD1', 0.999, 4, 'sell')
    await step(20)
    expect(fills.map((f) => f.qty)).toEqual([4])
  })

  it('a resting order that crosses our quote trades with it once', async () => {
    const { ex, fills, step, bid } = market()
    void bid()
    await step(40)
    ex.onTop('XRPUSD1', { bid: 0.99, ask: 0.9988, bq: 10, aq: 3 })
    ex.onTop('XRPUSD1', { bid: 0.99, ask: 0.9988, bq: 10, aq: 3 }) // the same order: not again
    ex.onTop('XRPUSD1', { bid: 0.99, ask: 0.9988, bq: 10, aq: 4 }) // one more arrived
    await step(20)
    expect(fills.map((f) => f.qty)).toEqual([3, 1])
    expect(ex.stats.crossFills).toBe(2)
  })

  it('post-only: an order that would trade when it arrives is rejected', async () => {
    const { ex, step, bid } = market()
    const placed = settled(bid())
    ex.onTop('XRPUSD1', { bid: 0.99, ask: 0.999, bq: 10, aq: 10 }) // the ask came down before our order arrived
    await step(40)
    expect(await placed).toEqual({ ok: false, e: expect.stringMatching(/post-only/) })
    expect(ex.stats.postOnlyRejects).toBe(1)
  })

  it('rejects a quote the balance cannot pay for', async () => {
    const { step, bid } = market(NO_SNIPER, { XRP: 40, USDT: 20, USD1: 2 })
    const placed = settled(bid())
    await step(40)
    expect(await placed).toEqual({ ok: false, e: expect.stringMatching(/Insufficient/) })
  })

  it('the cancel race: a trade before the cancel takes effect fills the quote; after it, nothing', async () => {
    const { sched, ex, fills, step, bid } = market()
    void bid()
    void bid('0.9990', 'q2')
    await step(40)
    const t = sched.now
    const c1 = settled(ex.cancel('XRPUSD1', 'q1'))
    sched.at(t + 20, () => ex.onDeal('XRPUSD1', 0.98, 5, 'sell')) // fills q1 (cancel still on its way), then nothing left
    await step(40)
    expect(await c1).toEqual({ ok: false, e: expect.stringMatching(/Unknown order/) }) // MEXC answers "unknown" for a filled order
    expect(fills.map((f) => f.clientOrderId)).toEqual(['q1'])
    const c2 = settled(ex.cancel('XRPUSD1', 'q2'))
    sched.at(sched.now + 60, () => ex.onDeal('XRPUSD1', 0.98, 5, 'sell'))
    await step(100)
    expect(await c2).toEqual({ ok: true, v: undefined })
    expect(fills.map((f) => f.clientOrderId)).toEqual(['q1'])
    expect(ex.balance('USD1')).toBeCloseTo(20 - 0.999 * 5, 9)
  })

  it('sniper model: a quote left mispriced after a jump is taken before our cancel lands', async () => {
    const { ex, fills, step, bid } = market({ ...DEFAULT_SIM, sniper: true, sniperEdgeBps: 1, sniperMs: 5 })
    void bid()
    await step(40)
    ex.onTop('XRPUSDT', { bid: 0.997, ask: 0.9971, bq: 1_000, aq: 1_000 }) // fair −20 bps: our bid is 10 bps rich
    const cancelled = ex.cancel('XRPUSD1', 'q1').catch((e: unknown) => String(e)) // the bot reacts at once; takes effect 40 ms later
    await step(60)
    expect(fills.map((f) => [f.clientOrderId, f.qty])).toEqual([['q1', 5]])
    expect(ex.stats.sniperFills).toBe(1)
    await expect(cancelled).resolves.toMatch(/Unknown order/)
  })

  it('sniper model: a small move (quote still not through fair) is not sniped; prob 0 never is', async () => {
    const a = market({ ...DEFAULT_SIM, sniper: true })
    void a.bid()
    await a.step(40)
    a.ex.onTop('XRPUSDT', { bid: 0.9993, ask: 0.9994, bq: 1_000, aq: 1_000 }) // fair 0.99935: our bid 0.9990 still 3.5 bps below
    await a.step(60)
    expect(a.fills).toEqual([])
    const b = market({ ...DEFAULT_SIM, sniper: true, sniperProb: 0 })
    void b.bid()
    await b.step(40)
    b.ex.onTop('XRPUSDT', { bid: 0.997, ask: 0.9971, bq: 1_000, aq: 1_000 })
    await b.step(60)
    expect(b.fills).toEqual([])
  })

  it('shows the bot its own quote in the thin pair’s best bid/ask', async () => {
    const { ex, step, bid } = market()
    const seen: { bid: number; ask: number }[] = []
    ex.onOwnTop = (_s, t) => seen.push(t)
    void bid()
    await step(50)
    expect(seen).toEqual([{ bid: 0.999, ask: 1.01 }])
    expect(ex.deliverTop('XRPUSD1')).toEqual({ bid: 0.999, ask: 1.01 })
  })
})

describe('simulated exchange — hedges and conversions', () => {
  it('a market hedge fills at the best bid/ask when it takes effect, and is reported on the private stream', async () => {
    const { ex, fills, step } = market()
    const h = ex.placeHedgeMarket({ side: 'SELL', quantity: '5.00', clientOrderId: 'h1' })
    ex.onTop('XRPUSDT', { bid: 0.9995, ask: 0.9996, bq: 1_000, aq: 1_000 }) // moved before the order arrived
    await step(60)
    await expect(h).resolves.toEqual({ orderId: expect.any(String) })
    expect(fills).toEqual([expect.objectContaining({ symbol: 'XRPUSDT', side: 'SELL', price: 0.9995, qty: 5, clientOrderId: 'h1', isMaker: false })])
    expect(ex.balance('XRP')).toBe(35)
    expect(ex.balance('USDT')).toBeCloseTo(20 + 5 * 0.9995, 9)
  })

  it('refuses conversions outside the stablecoin pairs, and an oversold hedge', async () => {
    const { step, ex } = market(NO_SNIPER, { XRP: 1, USDT: 20, USD1: 20 })
    await expect(ex.placeConvertMarket({ symbol: 'XRPUSDT', side: 'BUY', quantity: '1', clientOrderId: 'c' })).rejects.toThrow(/not a rebalance pair/)
    const h = settled(ex.placeHedgeMarket({ side: 'SELL', quantity: '5.00', clientOrderId: 'h1' }))
    await step(60)
    expect(await h).toEqual({ ok: false, e: expect.stringMatching(/Oversold/) })
  })
})

describe('validation: the live bot’s own quotes', () => {
  it('reads place / fill / close events and reports what was still resting at a level', () => {
    const ev = [
      { type: 'place', clientOrderId: 'a', symbol: 'XRPUSD1', side: 'BUY', price: '0.9990', quantity: '5.00', at: 100 },
      { type: 'quoteFill', clientOrderId: 'a', qty: 2, t: 150 },
      { type: 'closed', clientOrderId: 'a', at: 200 },
      { type: 'place', clientOrderId: 'b', symbol: 'XRPUSD1', side: 'SELL', price: '1.0011', quantity: '5.00', at: 100 },
    ].map((e) => JSON.stringify(e))
    const book = LiveBotBook.fromEvents([...ev, '{"partial'])
    expect(book.qtyAt('XRPUSD1', 'BUY', 0.999, 99)).toBe(0)
    expect(book.qtyAt('XRPUSD1', 'BUY', 0.999, 120)).toBe(5)
    expect(book.qtyAt('XRPUSD1', 'BUY', 0.999, 160)).toBe(3)
    expect(book.qtyAt('XRPUSD1', 'BUY', 0.999, 200)).toBe(0)
    expect(book.qtyAt('XRPUSD1', 'SELL', 1.0011, 10_000)).toBe(5)
  })

  it('removes the live bot’s quantity from the queue ahead, so the trades that filled it fill the simulated quote', async () => {
    const sched = new Scheduler(T0)
    const book = LiveBotBook.fromEvents([JSON.stringify({ type: 'place', clientOrderId: 'live', symbol: 'XRPUSD1', side: 'BUY', price: '0.9990', quantity: '5.00', at: T0 - 1_000 })])
    const ex = new SimExchange(sched, NO_SNIPER, [XRPUSD1], { XRP: 40, USDT: 20, USD1: 20 }, book)
    const fills: OwnFill[] = []
    ex.onFill = (f) => fills.push(f)
    ex.onTop('XRPUSDT', { bid: 1, ask: 1.0001, bq: 1_000, aq: 1_000 })
    ex.onTop('USD1USDT', { bid: 0.9999, ask: 1.0001, bq: 1_000, aq: 1_000 })
    ex.onTop('XRPUSD1', { bid: 0.999, ask: 1.01, bq: 7, aq: 10 }) // 2 from others + the live bot's 5
    void ex.placeLimitMaker({ symbol: 'XRPUSD1', side: 'BUY', price: '0.9990', quantity: '5.00', clientOrderId: 'q1' })
    await sched.runUntil(T0 + 40)
    ex.onDeal('XRPUSD1', 0.999, 7, 'sell') // what filled the live bot
    await sched.runUntil(T0 + 100)
    expect(fills.map((f) => f.qty)).toEqual([5])
  })
})

/* ---------- the real engine on a synthetic recording ---------- */

function cfgOf(over: Partial<V3Config> = {}): V3Config {
  const c = scaledToOrderSize({ ...DEFAULT_V3, rebalance: false }, 5)
  return { ...c, durationMs: Number.POSITIVE_INFINITY, targetRoundTrips: 0, lossLimitUsd: Number.POSITIVE_INFINITY, ...over }
}

/** Every 250 ms for `seconds`: the three books, unchanged; plus the given extra lines. */
function recording(seconds: number, extra: RecLine[] = [], xrp = (_t: number) => ({ bid: 1, ask: 1.0001 })): RecLine[] {
  const out: RecLine[] = [{ k: 'c', r: T0, src: 'mexc', up: true, reason: 'live' }]
  for (let t = T0; t <= T0 + seconds * 1_000; t += 250) {
    out.push({ k: 't', r: t, src: 'mexc', sym: 'XRPUSDT', ...xrp(t), bq: 1_000, aq: 1_000, x: null })
    out.push({ k: 't', r: t, src: 'mexc', sym: 'USD1USDT', bid: 0.9999, ask: 1.0001, bq: 1_000, aq: 1_000, x: null })
    out.push({ k: 't', r: t, src: 'mexc', sym: 'XRPUSD1', bid: 0.99, ask: 1.01, bq: 10, aq: 10, x: null })
  }
  return [...out, ...extra].sort((a, b) => a.r - b.r)
}

async function* stream(lines: RecLine[]): AsyncGenerator<RecLine> {
  for (const l of lines) yield l
}

const spec = (label: string, cfg: V3Config, sim: SimSettings = NO_SNIPER) => ({ label, cfg, sim, lossLimitUsd: 1, balances: { XRP: 40, USDT: 20, USD1: 20 }, pairs: [XRPUSD1] })

describe('replay: the unchanged engine against the simulated exchange', () => {
  it('quotes, is filled by a recorded trade, hedges on XRPUSDT, and books the round trip', async () => {
    const deal: RecLine = { k: 'd', r: T0 + 6_000, sym: 'XRPUSD1', time: T0 + 6_000, price: 0.99, qty: 10, side: 'sell' }
    const res = await replay(stream(recording(20, [deal])), [spec('base', cfgOf())], HEDGE)
    const w = res.worlds[0]!
    // fair 1.00005: bid floor(0.99905) = 0.9990 for 5.00 XRP; hedge SELL 5 at the XRPUSDT bid 1.0000.
    expect(w.roundTrips).toHaveLength(1)
    const rt = w.roundTrips[0]!
    expect(rt).toMatchObject({ symbol: 'XRPUSD1', side: 'BUY', raceLost: false, netted: false })
    expect(rt.pnlUsd).toBeCloseTo(5 * (1 - 0.999), 9)
    expect(rt.pnlBps).toBeCloseTo((0.001 / 0.999) * 1e4, 6)
    expect(rt.hedgeDelayMs).toBe(DEFAULT_SIM.fillReportMs + DEFAULT_SIM.orderLatencyMs)
    expect(w.ex.stats).toMatchObject({ flowFills: 1, hedges: 1, postOnlyRejects: 0 })
    expect(w.ex.balance('XRP')).toBeCloseTo(40, 9)
    const r = w.result()
    expect(r.totals.roundTrips).toBe(1)
    // Both sides, then the bid again: as live, a filled quote frees its side only at the next open-orders check (15 s).
    expect(r.totals.placements).toBe(3)
    expect(r.ruleCheck).toMatch(/^FAIL .*1 round trips/)
  })

  it('the cancel race through the engine: XRP drops, the bot cancels, a trade lands first and is flagged race lost', async () => {
    const drop = T0 + 6_000
    const xrp = (t: number) => (t >= drop ? { bid: 0.9993, ask: 0.9994 } : { bid: 1, ask: 1.0001 }) // fair −7 bps: edge 3.5 < 5
    const deal: RecLine = { k: 'd', r: drop + 20, sym: 'XRPUSD1', time: drop + 20, price: 0.99, qty: 10, side: 'sell' }
    const res = await replay(stream(recording(10, [deal], xrp)), [spec('base', cfgOf())], HEDGE)
    const rt = res.worlds[0]!.roundTrips[0]!
    expect(rt.raceLost).toBe(true)
    expect(rt.pnlUsd).toBeCloseTo(5 * (0.9993 - 0.999), 9)
  })

  it('runs several settings side by side in one pass, each exactly as it would run alone', async () => {
    const deal: RecLine = { k: 'd', r: T0 + 6_000, sym: 'XRPUSD1', time: T0 + 6_000, price: 0.99, qty: 10, side: 'sell' }
    const lines = recording(10, [deal])
    const a = spec('m10', cfgOf({ marginBps: 10 }))
    const b = spec('m15', cfgOf({ marginBps: 15 }))
    const both = await replay(stream(lines), [a, b], HEDGE)
    const alone = await replay(stream(lines), [b], HEDGE)
    expect(both.worlds[1]!.roundTrips).toEqual(alone.worlds[0]!.roundTrips)
    expect(both.worlds[0]!.roundTrips[0]!.pnlBps).toBeCloseTo(10.01, 1)
    expect(both.worlds[1]!.roundTrips[0]!.pnlBps).toBeCloseTo(15.02, 1) // bid floor(0.99855) = 0.9985
  })

  it('does not quote in the hourly quiet window when the switch is on', async () => {
    const top = Math.ceil(T0 / 3_600_000) * 3_600_000 // next full hour
    const base = top - 10_000
    const shift = (l: RecLine): RecLine => ({ ...l, r: l.r - T0 + base })
    const deal: RecLine = { k: 'd', r: top + 20_000, sym: 'XRPUSD1', time: top + 20_000, price: 0.99, qty: 10, side: 'sell' }
    const lines = [...recording(40).map(shift), deal].sort((x, y) => x.r - y.r)
    const res = await replay(stream(lines), [spec('off', cfgOf()), spec('on', cfgOf({ quietHourly: true }))], HEDGE)
    expect(res.worlds[0]!.roundTrips).toHaveLength(1)
    expect(res.worlds[1]!.roundTrips).toHaveLength(0)
  })
})

describe('sweeps', () => {
  it('expands every combination and applies probe, pair and simulator settings', () => {
    const sw = parseSweep('marginBps=8,12; pairs=XRPUSD1,XRPUSD1+XRPUSDC ;sim.orderLatencyMs=90;earlyWarning=on')
    const combos = combinations(sw)
    expect(combos).toHaveLength(4)
    const base = { cfg: cfgOf(), sim: NO_SNIPER, pairs: ['XRPUSD1'] }
    const v = applyOverrides(base, combos[3]!)
    expect(v.cfg.marginBps).toBe(12)
    expect(v.pairs).toEqual(['XRPUSD1', 'XRPUSDC'])
    expect(v.sim.orderLatencyMs).toBe(90)
    expect(v.cfg.leaderGuardBps).toBe(2)
    expect(applyOverrides(base, [{ key: 'orderUsd', value: '10' }]).cfg.maxExposureUsd).toBe(15)
    expect(() => applyOverrides(base, [{ key: 'nope', value: '1' }])).toThrow(/unknown setting/)
  })
})
