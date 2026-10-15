import { describe, expect, it } from 'vitest'
import type { OpenOrder, PlaceReq } from '../tools/maker-probe.js'
import { runCancelSpeed, stats } from '../tools/cancel-speed.js'

const PAIR = { symbol: 'XRPUSD1', priceDecimals: 4, qtyDecimals: 2, minNotional: 1 }

class Fake {
  placed: PlaceReq[] = []
  cancelled: string[] = []
  open = new Map<string, OpenOrder>()
  bid = 1.36
  failCancelAt = -1
  async bookTop() {
    return { bid: this.bid, ask: this.bid + 0.0001 }
  }
  async placeLimitMaker(r: PlaceReq) {
    this.placed.push(r)
    this.open.set(r.clientOrderId, { orderId: `o${this.placed.length}`, clientOrderId: r.clientOrderId, side: r.side, price: Number(r.price), origQty: Number(r.quantity) })
    return { orderId: `o${this.placed.length}` }
  }
  async cancel(_s: string, id: string) {
    if (this.placed.length - 1 === this.failCancelAt && !this.cancelled.includes(id)) {
      this.failCancelAt = -1
      throw new Error('HTTP 500')
    }
    this.cancelled.push(id)
    this.open.delete(id)
  }
  async openOrders() {
    return [...this.open.values()]
  }
}

describe('cancel-speed', () => {
  it('places post-only BUYs ~5 % below the bid (≈ $2) and cancels each one', async () => {
    const ex = new Fake()
    let t = 0
    const r = await runCancelSpeed(ex, PAIR, { count: 3, pauseMs: 0, now: () => (t += 7), sleep: async () => {}, log: () => {} })
    expect(ex.placed).toHaveLength(3)
    for (const p of ex.placed) {
      expect(p.side).toBe('BUY')
      expect(Number(p.price)).toBeLessThanOrEqual(1.36 * 0.95)
      expect(Number(p.price) * Number(p.quantity)).toBeGreaterThan(1.9)
    }
    expect(ex.cancelled).toEqual(ex.placed.map((p) => p.clientOrderId))
    expect(r.rounds).toEqual([
      { placeMs: 7, cancelMs: 7 },
      { placeMs: 7, cancelMs: 7 },
      { placeMs: 7, cancelMs: 7 },
    ])
    expect(r.errors).toEqual([])
    expect(ex.open.size).toBe(0)
  })

  it('stops on an unexpected reply and still cancels what it left on the book', async () => {
    const ex = new Fake()
    ex.failCancelAt = 1 // the 2nd cancel fails
    const r = await runCancelSpeed(ex, PAIR, { count: 5, pauseMs: 0, sleep: async () => {}, log: () => {} })
    expect(ex.placed).toHaveLength(2)
    expect(r.errors[0]).toMatch(/HTTP 500/)
    expect(r.leftoversCancelled).toBe(1)
    expect(ex.open.size).toBe(0)
  })

  it('never cancels orders that are not its own', async () => {
    const ex = new Fake()
    ex.open.set('probe3qX', { orderId: 'x', clientOrderId: 'probe3qX', side: 'BUY', price: 1.3, origQty: 1 })
    await runCancelSpeed(ex, PAIR, { count: 1, pauseMs: 0, sleep: async () => {}, log: () => {} })
    expect(ex.open.has('probe3qX')).toBe(true)
    expect(ex.cancelled).not.toContain('probe3qX')
  })

  it('stats: percentiles', () => {
    expect(stats([5, 1, 3, 2, 4])).toEqual({ n: 5, p10: 1, p50: 3, p90: 4, max: 5 })
    expect(stats([])).toBeNull()
  })
})
