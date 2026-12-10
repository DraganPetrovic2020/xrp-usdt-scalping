import { describe, expect, it } from 'vitest'
import { buildLines, fetchTrades, TradeBook, type HistTrade } from '../tools/history-to-recording.js'

const S = 1_800_000_000_000

describe('history → recording', () => {
  it('fetches all trades oldest first, splitting windows that hit the 1000-trade cap', async () => {
    const all = Array.from({ length: 2500 }, (_, i) => ({ T: S + Math.floor(i / 2) * 1_000, p: String(1 + i / 1e4), q: '1', m: i % 2 === 0 }))
    const calls: string[] = []
    const get = async (p: string) => {
      calls.push(p)
      const q = new URLSearchParams(p.split('?')[1])
      const a = Number(q.get('startTime'))
      const b = Number(q.get('endTime'))
      return all.filter((x) => x.T >= a && x.T <= b).reverse().slice(0, 1000) // newest first, capped
    }
    const got = await fetchTrades(get, 'XRPUSDT', S, S + 1_250_000 - 1)
    expect(got).toHaveLength(2500)
    expect(got.map((x) => x.price)).toEqual(all.map((x) => Number(x.p)))
    expect(got[0]).toEqual({ t: S, price: 1, qty: 1, side: 'sell' })
    expect(calls.length).toBeGreaterThan(3)
  })

  it('rebuilds a best bid/ask from trades: sales set the bid, purchases the ask, never crossed', () => {
    const b = new TradeBook(0.0001)
    b.apply({ t: S, price: 1.0, qty: 1, side: 'sell' })
    expect([b.bid, b.ask]).toEqual([1.0, 1.0001])
    b.apply({ t: S, price: 1.0003, qty: 1, side: 'buy' })
    expect([b.bid, b.ask]).toEqual([1.0, 1.0003])
    b.apply({ t: S, price: 1.0005, qty: 1, side: 'sell' })
    expect(b.bid).toBe(1.0005)
    expect(b.ask).toBeCloseTo(1.0006, 9)
  })

  it('orders a second as asked: trades before or after the price update, and puts the quoted pair ±h around fair', () => {
    const t = (dt: number, price: number, side: 'buy' | 'sell'): HistTrade => ({ t: S + dt, price, qty: 1, side })
    const spec = {
      from: S,
      to: S + 1_000,
      thinHalfSpreadBps: 50,
      legs: [
        { symbol: 'XRPUSDT', tick: 0.0001, trades: [t(0, 1, 'sell'), t(0, 1.0001, 'buy'), t(1_000, 0.999, 'sell')] },
        { symbol: 'USD1USDT', tick: 0.0001, trades: [t(0, 0.9999, 'sell'), t(0, 1.0001, 'buy')] },
      ],
      pairs: [{ symbol: 'XRPUSD1', baseLeg: 'XRPUSDT', quoteLeg: 'USD1USDT', priceDecimals: 4, trades: [t(1_000, 0.99, 'sell'), t(1_000, 0.995, 'buy')] }],
    }
    const pess = [...buildLines({ ...spec, order: 'trades-first' })].filter((l) => l.r >= S + 1_000)
    expect(pess.map((l) => (l.k === 'd' ? `d${l.price}` : l.k === 't' ? l.sym : l.k))).toEqual(['d0.99', 'd0.995', 'XRPUSDT', 'USD1USDT', 'XRPUSD1'])
    expect(pess.map((l) => Math.round((l.r - S - 1_000) * 10) / 10)).toEqual([0, 0.1, 10, 10, 11])
    const opt = [...buildLines({ ...spec, order: 'book-first' })].filter((l) => l.r >= S + 1_000)
    expect(opt.map((l) => (l.k === 'd' ? `d${l.price}` : l.k === 't' ? l.sym : l.k))).toEqual(['XRPUSDT', 'USD1USDT', 'XRPUSD1', 'd0.99', 'd0.995'])
    const thin = [...buildLines({ ...spec, order: 'trades-first' })].find((l) => l.k === 't' && l.sym === 'XRPUSD1' && l.r < S + 1_000)!
    // fair 1.00005 / 1.0 = 1.00005, ± 50 bps → 0.99505 / 1.00505, rounded to the pair's 4 decimals
    expect(thin.k === 't' && thin.bid).toBeCloseTo(0.995, 3)
    expect(thin.k === 't' && thin.ask).toBeCloseTo(1.005, 3)
  })
})
