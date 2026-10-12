import { describe, expect, it } from 'vitest'
import { mergeRaw, metrics, PREREGISTERED, simulate, type CarryConfig, type CoinSeries } from '../tools/funding-carry-backtest.js'
import { evaluate, FORWARD_RULES, type ForwardState } from '../tools/funding-carry-forward.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const T0 = Date.UTC(2026, 0, 1)
const NO_COST: CarryConfig = { ...PREREGISTERED, minHalfSpread: 0 }

function coin(symbol: string, days: number, rate: number, lastDay = days): CoinSeries {
  const hours: number[] = []
  for (let t = T0 + HOUR; t <= T0 + lastDay * DAY; t += HOUR) hours.push(t)
  const funding = []
  for (let t = T0; t <= T0 + days * DAY; t += 8 * HOUR) funding.push({ t, rate })
  return {
    symbol,
    funding,
    hours,
    perpClose: hours.map(() => 100),
    perpHigh: hours.map(() => 100),
    indexClose: hours.map(() => 100),
    spotTakerFee: 0,
    perpTakerFee: 0,
    maintenanceMargin: 0.005,
    spotHalfSpread: 0,
    perpHalfSpread: 0,
  }
}

function state(over: Partial<ForwardState> = {}): ForwardState {
  return {
    version: 1,
    startedAt: T0 + 10 * DAY,
    createdAt: '',
    config: NO_COST,
    rules: FORWARD_RULES,
    universe: [{ symbol: 'A', spotSymbol: 'AUSDT', spotTakerFee: 0, perpTakerFee: 0, maintenanceMargin: 0.005, spotHalfSpread: 0.0001, perpHalfSpread: 0.0001 }],
    ...over,
  }
}

describe('funding-carry forward — simulation from a start time', () => {
  it('does not trade before `from`, but uses earlier funding to warm up the signal', () => {
    const r = simulate([coin('A', 40, 0.0003)], NO_COST, { from: T0 + 10 * DAY })
    expect(r.start).toBe(T0 + 10 * DAY)
    expect(r.trades).toHaveLength(1)
    // warmed up already: enters in the very first forward hour
    expect(r.trades[0]!.enteredAt).toBe(T0 + 10 * DAY)
    expect(r.equity[0]![0]).toBeGreaterThanOrEqual(T0 + 10 * DAY)
  })

  it('closes a held coin whose candles stop for 24 h (delisted) at its last prices', () => {
    const r = simulate([coin('A', 40, 0.0003, 20), coin('B', 40, 0)], NO_COST, { from: T0 + 10 * DAY, delistAfterH: 24 })
    const a = r.trades.find((t) => t.symbol === 'A')!
    expect(a.reason).toBe('delisted')
    expect(a.exitedAt).toBe(T0 + 21 * DAY)
  })

  it('without delistAfterH (the backtest) a stale coin simply stays open to the end', () => {
    const r = simulate([coin('A', 40, 0.0003, 20), coin('B', 40, 0)], NO_COST, { from: T0 + 10 * DAY })
    expect(r.trades.find((t) => t.symbol === 'A')!.reason).toBe('end')
  })
})

describe('funding-carry forward — evaluation', () => {
  it('is INTERIM before 90 days, whatever the numbers', () => {
    const r = simulate([coin('A', 40, 0.0003)], NO_COST, { from: T0 + 10 * DAY })
    const ev = evaluate(state(), r, metrics(r, NO_COST), [])
    expect(ev.status).toBe('INTERIM')
    expect(ev.spreadCheck).toBeNull()
  })

  it('after 90 days: KILL below 8 % APR (one slot of five ≈ 4.4 %), with the reasons', () => {
    const r = simulate([coin('A', 130, 0.0003)], NO_COST, { from: T0 + 10 * DAY })
    const ev = evaluate(state(), r, metrics(r, NO_COST), [])
    expect(ev.days).toBeGreaterThanOrEqual(90)
    expect(ev.status).toBe('KILL')
    expect(ev.reasons.join()).toMatch(/APR 4\.\d % < 8 %/)
  })

  it('after 90 days: CONTINUE when every rule holds (5 coins fill all 5 slots ≈ 22 % APR)', () => {
    const coins = ['A', 'B', 'C', 'D', 'E'].map((s) => coin(s, 130, 0.0003))
    const r = simulate(coins, NO_COST, { from: T0 + 10 * DAY })
    const ev = evaluate(state(), r, metrics(r, NO_COST), [])
    expect(ev.status).toBe('CONTINUE')
  })

  it('flags live spreads wider than assumed (assumed = max(2 × init spread, 2 bps))', () => {
    const coins = ['A', 'B', 'C', 'D', 'E'].map((s) => coin(s, 130, 0.0003))
    const r = simulate(coins, NO_COST, { from: T0 + 10 * DAY })
    const st = state({ config: PREREGISTERED }) // assumed half-spread = max(2 × 1 bp, 2 bps) = 2 bps
    const ev = evaluate(st, r, metrics(r, NO_COST), [{ t: 0, s: { A: [0.0005, 0.0001] } }])
    expect(ev.spreadCheck).toMatchObject({ logs: 1, spotObservedMedian: 0.0005, spotAssumedMedian: 0.0002 })
    expect(ev.status).toBe('KILL')
    expect(ev.reasons.join()).toMatch(/live spot spreads wider than assumed \(5\.0 > 2\.0 bps\)/)
  })

  it('flags a single trade losing more than 1 % of capital', () => {
    const c = coin('A', 130, 0.0003)
    const i = c.hours.indexOf(T0 + 20 * DAY)
    c.perpHigh[i] = 200 // liquidation: the whole short margin (≈ 50 % of notional ≈ 6.7 % of capital) is lost
    const r = simulate([c], NO_COST, { from: T0 + 10 * DAY })
    const ev = evaluate(state(), r, metrics(r, NO_COST), [])
    expect(ev.worstTradeOfCapital).toBeLessThan(-0.06)
    expect(ev.reasons.join()).toMatch(/worst trade -6\.\d+ % of capital < -1 %/)
  })
})

describe('funding-carry forward — cache merge', () => {
  it('merges new downloads into the cache, newest values winning, sorted', () => {
    const a = { funding: [{ t: 1, rate: 1 }, { t: 2, rate: 2 }], perp: [[10, 1, 1] as [number, number, number]], index: [[10, 1] as [number, number]] }
    const b = { funding: [{ t: 2, rate: 9 }, { t: 3, rate: 3 }], perp: [[10, 2, 2] as [number, number, number], [11, 3, 3] as [number, number, number]], index: [[11, 3] as [number, number]] }
    expect(mergeRaw(a, b)).toEqual({
      funding: [{ t: 1, rate: 1 }, { t: 2, rate: 9 }, { t: 3, rate: 3 }],
      perp: [[10, 2, 2], [11, 3, 3]],
      index: [[10, 1], [11, 3]],
    })
  })
})
