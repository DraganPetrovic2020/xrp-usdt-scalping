import { describe, expect, it } from 'vitest'
import { Screen, type PairDef } from '../tools/opportunity-screen.js'

const PAIR: PairDef = { symbol: 'XRPEUR', leg: 'EURUSDT', takerFeeBps: 0 }
const T0 = 1_760_000_000_000

/** XRPUSDT 1.3713/1.3715 (mid 1.3714, half-spread ≈ 0.73 bps), EUR at 1.10 → fair XRPEUR ≈ 1.246727. */
function base(s: Screen, t: number) {
  s.onTop('XRPUSDT', { bid: 1.3713, ask: 1.3715, bidQty: 1000, askQty: 1000 }, t)
  s.onTop('EURUSDT', { bid: 1.0999, ask: 1.1001, bidQty: 1000, askQty: 1000 }, t)
}

describe('opportunity screen', () => {
  it('fair value = XRPUSDT mid / pricing-leg mid', () => {
    const s = new Screen([PAIR], T0)
    base(s, T0)
    expect(s.fair(PAIR)).toBeCloseTo(1.3714 / 1.1, 9)
  })

  it('sniping: a best bid ≥ 5 bps net above fair is an episode with its duration, edge and size', () => {
    const s = new Screen([PAIR], T0)
    base(s, T0)
    const fair = 1.3714 / 1.1
    s.onTop('XRPEUR', { bid: fair * 0.999, ask: fair * 1.001, bidQty: 10, askQty: 10 }, T0) // normal: no episode
    s.onTop('XRPEUR', { bid: fair * 1.0008, ask: fair * 1.0012, bidQty: 5, askQty: 10 }, T0 + 1_000) // bid +8 bps → ≈ 7.3 net
    s.onTop('XRPEUR', { bid: fair * 0.999, ask: fair * 1.001, bidQty: 10, askQty: 10 }, T0 + 1_400) // gone after 400 ms
    const r = s.report(T0 + 3_600_000)
    const five = r.pairs[0]!.snipes['5bps'] as Record<string, number>
    const ten = r.pairs[0]!.snipes['10bps'] as Record<string, number>
    expect(five.perHour).toBeCloseTo(1, 6)
    expect(five.lasting300msPerHour).toBeCloseTo(1, 6)
    expect(five.medianMs).toBe(400)
    expect(five.medianUsd).toBeGreaterThan(5 * fair * 1.0008 * 1.1 - 0.01) // 5 XRP at the bid, in USD
    expect(ten.perHour).toBe(0)
  })

  it('maker estimate: a sell through fair·(1 − 10 bps) fills our bid, marked to fair 1 s / 5 s later minus the hedge half-spread', () => {
    const s = new Screen([PAIR], T0)
    base(s, T0)
    const fair = 1.3714 / 1.1
    s.onTop('XRPEUR', { bid: fair * 0.998, ask: fair * 1.002, bidQty: 10, askQty: 10 }, T0)
    s.onDeal('XRPEUR', { price: fair * 0.9985, qty: 2, side: 'sell' }, T0 + 10) // through our 10 bps bid (and the 3 bps one)
    s.onDeal('XRPEUR', { price: fair * 0.9995, qty: 2, side: 'sell' }, T0 + 20) // only through the 3 bps bid
    base(s, T0 + 6_000) // fair unchanged: settle both markouts
    const r = s.report(T0 + 3_600_000)
    const m10 = r.pairs[0]!.maker['10bps'] as Record<string, number>
    const m3 = r.pairs[0]!.maker['3bps'] as Record<string, number>
    expect(m10.fillsPerHour).toBeCloseTo(1, 6)
    const half = (0.0002 / 2 / 1.3714) * 1e4
    expect(m10.mean5s).toBeCloseTo((1 / (1 - 0.001) - 1) * 1e4 - half, 6)
    expect(m3.fillsPerHour).toBeCloseTo(2, 6)
    expect(r.pairs[0]!.tradesPerHour).toBeCloseTo(2, 6)
  })

  it('applies the pre-registered rules', () => {
    const s = new Screen([PAIR], T0)
    base(s, T0)
    const r = s.report(T0 + 3_600_000)
    expect(r.verdicts).toEqual([{ symbol: 'XRPEUR', sniping: 'FAIL', maker: 'FAIL' }])
  })
})
