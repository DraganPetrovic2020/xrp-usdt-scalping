/** Light tests for the passive-fill analysis tool, on hand-built event sequences (prices in ticks of 0.0001). */
import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS, simulate, summarize, type SimEvent, type SimParams } from '../tools/passive-fill-sim.js'

// OBI +1 → decile 10 (index 9, buy signal); OBI −1 → decile 1 (index 0, sell signal).
const CUTS = [-0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8]
const P: SimParams = { ...DEFAULT_PARAMS, obiCuts: CUTS }

const snap = (bids: [number, number][], asks: [number, number][]): SimEvent => ({ kind: 'snapshot', t: 0, lastUpdateId: 100n, bids, asks })
let v = 100n
const depth = (t: number, bids: [number, number][] = [], asks: [number, number][] = []): SimEvent => {
  v += 1n
  return { kind: 'depth', t, from: v, to: v, bids, asks }
}
const trade = (t: number, tick: number, qty: number, side: 'buy' | 'sell'): SimEvent => ({ kind: 'trade', t, tick, qty, side })

describe('passive-fill-sim', () => {
  it('guaranteed fill: improves the bid into an empty level, is hit, exits maker one tick higher', () => {
    v = 100n
    const r = simulate(
      [
        snap([[10000, 1000]], [[10003, 10]]), // OBI ≈ +0.98 → buy signal; 3-tick spread
        depth(1_000), // grid tick at 1 s: buy placed at 10001 (best bid + 1), queue 0
        trade(1_100, 10000, 500, 'sell'), // sell aggressor trades through our better bid → filled
        trade(1_200, 10003, 500, 'buy'), // buy aggressor lifts through our exit at 10002 → filled
        depth(1_900), // ends before the 2 s grid tick, so no second signal
      ],
      P,
    )
    expect(r.entries).toMatchObject({ placed: 1, filled: 1, expired: 0, levelRemoved: 0 })
    expect(r.roundTrips).toHaveLength(1)
    const rt = r.roundTrips[0]!
    expect(rt).toMatchObject({ side: 'buy', entryTick: 10001, exitTick: 10002, exitType: 'maker', entryQueueAtPlace: 0, entryFillBy: 'trade' })
    expect(rt.pnlBps).toBeCloseTo((1 / 10001) * 1e4, 10) // +1 tick, 0 maker fees both legs
  })

  it('level removed before any trade: entry cancelled, no round trip, no PnL', () => {
    v = 100n
    const r = simulate(
      [
        snap([[10000, 1000]], [[10001, 10]]), // 1-tick spread → cannot improve; join best bid behind 1000
        depth(1_000), // grid: buy placed at 10000 with queue ahead 1000
        depth(1_500, [
          [10000, 0],
          [9999, 500],
        ]), // our level disappears before any trade
        depth(1_900), // ends before the 2 s grid tick, so no second signal
      ],
      P,
    )
    expect(r.entries).toMatchObject({ placed: 1, filled: 0, levelRemoved: 1 })
    expect(r.roundTrips).toEqual([])
    expect(summarize('t', r).roundTrips.all.n).toBe(0)
  })

  it('adverse move after fill is reported as negative markout', () => {
    v = 100n
    const r = simulate(
      [
        snap([[10000, 1000]], [[10003, 10]]),
        depth(1_000), // buy at 10001
        trade(1_100, 10000, 500, 'sell'), // filled at 10001
        depth(
          1_200,
          [
            [10000, 0],
            [9990, 1000],
          ],
          [
            [10003, 0],
            [9995, 10],
          ],
        ), // market drops: mid 9992.5
        depth(12_000), // keep the mid line alive past the 10 s horizon
      ],
      P,
    )
    expect(r.entries.filled).toBe(1)
    expect(r.entryFills).toHaveLength(1) // counted although the round trip never completes
    const expected1s = ((9992.5 - 10001) / 10001) * 1e4
    expect(r.entryFills[0]!.markoutBps[0]).toBeCloseTo(expected1s, 6)
    const s = summarize('t', r)
    expect(s.adverseSelection.fillMarkoutVsFillPx['1s']).toBeLessThan(0)
    expect(s.adverseSelection.fillMarkoutVsFillPx['10s']).toBeLessThan(0)
    expect(s.enoughData).toBe(false)
  })
})
