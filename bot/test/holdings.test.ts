import { describe, expect, it } from 'vitest'
import { HoldingsEventSchema } from '@xrp/shared'
import { toHoldingsEvent, type AccountRead } from '../tools/holdings.js'

const read = (ts: number, xrp: [number, number], usdt: number, usd1: [number, number], usdc: number, xrpPrice = 1.4): AccountRead => ({
  ts,
  balances: { XRP: { free: xrp[0], locked: xrp[1] }, USDT: { free: usdt, locked: 0 }, USD1: { free: usd1[0], locked: usd1[1] }, USDC: { free: usdc, locked: 0 }, BTC: { free: 1, locked: 0 } },
  prices: { XRP: xrpPrice, USDT: 1, USD1: 1.0002, USDC: 1.001 },
})

describe('holdings', () => {
  it('free + locked = total, valued in USD; no change without a baseline', () => {
    const ev = HoldingsEventSchema.parse(toHoldingsEvent(read(1_000, [3, 1.5], 5, [2, 2], 4.5), null, null))
    expect(ev.assets.map((a) => a.asset)).toEqual(['XRP', 'USDT', 'USD1', 'USDC']) // other coins are left out
    expect(ev.assets[0]).toMatchObject({ free: '3.000000', locked: '1.500000', total: '4.500000', usd: '6.3000', change: null })
    expect(Number(ev.totalUsd)).toBeCloseTo(4.5 * 1.4 + 5 + 4 * 1.0002 + 4.5 * 1.001, 4)
    expect(ev).toMatchObject({ changeUsd: null, since: null, error: null })
  })

  it('change = coins gained or lost since the baseline, valued at current prices (XRP price moves left out)', () => {
    const start = read(1_000, [4.5, 0], 5, [4, 0], 4.5, 1.4)
    const now = read(9_000, [3, 1.5], 5.02, [2.5, 1.5], 4.5, 1.5) // XRP up 7 %: no effect on the change
    const ev = toHoldingsEvent(now, start, null)
    expect(ev.since).toBe(1_000)
    expect(ev.assets.map((a) => a.change)).toEqual(['0.000000', '0.020000', '0.000000', '0.000000'])
    expect(Number(ev.changeUsd)).toBeCloseTo(0.02, 6)
  })

  it('no reading yet: an empty table with the reason', () => {
    expect(toHoldingsEvent(null, null, 'no MEXC API keys in bot/.env: holdings are not read')).toMatchObject({ ts: 0, assets: [], error: expect.stringContaining('no MEXC API keys') })
  })

  it('a missing price leaves the USD totals open instead of guessing', () => {
    const r = read(1_000, [1, 0], 1, [1, 0], 1)
    r.prices.USD1 = null
    const ev = toHoldingsEvent(r, r, null)
    expect(ev.assets[2]!.usd).toBeNull()
    expect(ev).toMatchObject({ totalUsd: null, changeUsd: null })
  })
})
