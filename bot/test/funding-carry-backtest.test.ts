import { describe, expect, it } from 'vitest'
import { metrics, PREREGISTERED, signalApr, simulate, verdict, type CarryConfig, type CoinSeries } from '../tools/funding-carry-backtest.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const T0 = Date.UTC(2026, 0, 1)

/** A coin with flat prices and a funding rate per 8 h settlement given by `rate(t)`. */
function coin(symbol: string, days: number, rate: (t: number) => number, over: Partial<CoinSeries> = {}): CoinSeries {
  const hours: number[] = []
  for (let t = T0 + HOUR; t <= T0 + days * DAY; t += HOUR) hours.push(t)
  const funding = []
  for (let t = T0; t <= T0 + days * DAY; t += 8 * HOUR) funding.push({ t, rate: rate(t) })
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
    ...over,
  }
}

const NO_COST: CarryConfig = { ...PREREGISTERED, minHalfSpread: 0 }

describe('funding-carry backtest — signal', () => {
  it('annualises the trailing 72 h of settlements and uses nothing from the future', () => {
    const c = coin('A', 10, (t) => (t >= T0 + 5 * DAY ? 0.001 : 0.0001))
    // 9 settlements of 0.0001 in the 72 h window → 0.0009 × 365/3
    expect(signalApr(c, T0 + 4 * DAY, PREREGISTERED)).toBeCloseTo((0.0009 * 365) / 3, 9)
    // At exactly T0 + 5 d the first 0.001 settlement is included, later ones are not.
    expect(signalApr(c, T0 + 5 * DAY, PREREGISTERED)).toBeCloseTo(((0.0008 + 0.001) * 365) / 3, 9)
  })

  it('needs a full window of history', () => {
    const c = coin('A', 10, () => 0.001)
    expect(signalApr(c, T0 + DAY, PREREGISTERED)).toBeNull()
  })
})

describe('funding-carry backtest — simulation', () => {
  it('earns the funding on a flat market with no costs: 1 slot of 5, notional = capital / 7.5', () => {
    // 0.01 % per 8 h ≈ 11 % APR → below the 20 % entry: nothing happens
    const quiet = simulate([coin('A', 30, () => 0.0001)], NO_COST)
    expect(quiet.trades).toEqual([])
    // 0.03 % per 8 h ≈ 33 % APR → enters once the window is full (day 3) and holds to the end
    const r = simulate([coin('A', 30, () => 0.0003)], NO_COST)
    expect(r.trades).toHaveLength(1)
    const t = r.trades[0]!
    expect(t.reason).toBe('end')
    const settlements = Math.round((t.exitedAt - t.enteredAt) / (8 * HOUR))
    expect(t.funding).toBeCloseTo(settlements * 0.0003, 9)
    expect(r.equity.at(-1)![1]).toBeCloseTo(1 + (settlements * 0.0003) / 7.5, 9)
  })

  it('exits when the signal fades below 5 %', () => {
    const r = simulate([coin('A', 30, (t) => (t < T0 + 10 * DAY ? 0.0003 : 0))], NO_COST)
    expect(r.trades).toHaveLength(1)
    expect(r.trades[0]!.reason).toBe('signal')
    expect(r.trades[0]!.exitedAt).toBeLessThan(T0 + 14 * DAY)
  })

  it('charges fees and doubled half-spreads (floored at 2 bps) on both legs, both ways', () => {
    const r = simulate([coin('A', 30, () => 0.0003, { spotTakerFee: 0.0005, perpTakerFee: 0.0004, spotHalfSpread: 0.00005, perpHalfSpread: 0.0002 })], PREREGISTERED)
    const t = r.trades[0]!
    expect(t.fees).toBeCloseTo(2 * (0.0005 + 0.0004), 12)
    // spot half-spread max(2 × 0.5 bps, 2 bps) = 2 bps; perp max(2 × 2 bps, 2 bps) = 4 bps; paid on entry and exit
    const spotLeg = 0.9998 / 1.0002 - 1 // bought 2 bps over, sold 2 bps under
    const perpLeg = 1 - 1.0004 / 0.9996 // shorted 4 bps under, covered 4 bps over
    expect(t.basis).toBeCloseTo(spotLeg + perpLeg, 12)
  })

  it('liquidates the short at 2× when the price spikes ~49 % and sells the spot leg', () => {
    const spike = coin('A', 30, () => 0.0003)
    const i = spike.hours.indexOf(T0 + 10 * DAY)
    spike.perpHigh[i] = 160
    const r = simulate([spike], NO_COST)
    expect(r.trades[0]!.reason).toBe('liquidation')
    // the whole margin (half the notional) is lost; the spot leg (flat close) gives nothing back
    expect(r.trades[0]!.basis - r.trades[0]!.fees).toBeLessThan(-0.49)
  })

  it('fills slots with the strongest signals first', () => {
    const cfg = { ...NO_COST, slots: 1 }
    const r = simulate([coin('WEAK', 20, () => 0.0003), coin('STRONG', 20, () => 0.001)], cfg)
    expect(r.trades.map((t) => t.symbol)).toEqual(['STRONG'])
  })
})

describe('funding-carry backtest — metrics and verdict', () => {
  it('reports APR, worst month and the pre-registered verdict', () => {
    const r = simulate([coin('A', 200, () => 0.0003)], NO_COST)
    const m = metrics(r, NO_COST)
    // ≈ 32.85 % APR on notional, / 7.5 for capital (one of 5 slots, 2× leverage) ≈ 4.4 %
    expect(m.apr).toBeGreaterThan(0.04)
    expect(m.apr).toBeLessThan(0.045)
    expect(m.liquidations).toBe(0)
    const v = verdict(m, m.apr)
    expect(v.pass).toBe(false)
    expect(v.reasons[0]).toMatch(/APR 4\.\d % < 8 %/)
  })
})
