import { describe, expect, it } from 'vitest'
import { ServerEventSchema, type ProbeOrderEvent } from '@xrp/shared'
import { dec, OrderFeed } from '../tools/order-feed.js'

const place = (cid: string, over: Record<string, unknown> = {}) => ({
  type: 'place',
  symbol: 'XRPUSD1',
  side: 'BUY',
  price: '1.3600',
  quantity: '1.47',
  clientOrderId: cid,
  orderId: `C02__${cid}`,
  fair: 1.3607,
  edgeBps: 5.0991,
  at: 1,
  ...over,
})

function run(feed: OrderFeed, events: Record<string, unknown>[]): ProbeOrderEvent[] {
  const out = events.flatMap((e, i) => feed.fromEvent(e, 1_000 + i))
  for (const ev of out) expect(ServerEventSchema.parse(JSON.parse(JSON.stringify(ev)))).toEqual(ev)
  return out
}

describe('order feed', () => {
  it('reports a quote placed with its edge, then cancelled with the reason and the original price/size', () => {
    const out = run(new OrderFeed('XRPUSDT'), [place('q1'), { type: 'closed', clientOrderId: 'q1', symbol: 'XRPUSD1', side: 'BUY', reason: 'edge below threshold', at: 2 }])
    expect(out).toEqual([
      expect.objectContaining({ action: 'placed', kind: 'quote', orderType: 'LIMIT_MAKER', symbol: 'XRPUSD1', side: 'BUY', price: '1.3600', qty: '1.47', reason: 'edge 5.10 bps from fair', clientOrderId: 'q1' }),
      expect.objectContaining({ action: 'cancelled', price: '1.3600', qty: '1.47', reason: 'edge below threshold', clientOrderId: 'q1' }),
    ])
  })

  it('a filled quote is reported once as filled (matched by order id) and its later close is not shown as a cancel', () => {
    const out = run(new OrderFeed('XRPUSDT'), [
      place('q2'),
      { type: 'quoteFill', symbol: 'XRPUSD1', orderId: 'C02__q2', side: 'BUY', price: 1.36, qty: 1.47, raceLost: true, source: 'rest' },
      { type: 'closed', clientOrderId: 'q2', symbol: 'XRPUSD1', side: 'BUY', reason: 'edge below threshold' },
    ])
    expect(out.map((e) => e.action)).toEqual(['placed', 'filled'])
    expect(out[1]).toMatchObject({ clientOrderId: 'q2', price: '1.36', qty: '1.47', reason: expect.stringMatching(/race lost/) })
  })

  it('paper fills close the quote silently (the fill itself is the report); vanished quotes are "closed"', () => {
    const out = run(new OrderFeed('XRPUSDT'), [
      { ...place('p1'), type: 'paperPlace' },
      { type: 'closed', clientOrderId: 'p1', reason: 'paper fill' },
      place('q3'),
      { type: 'closed', clientOrderId: 'q3', reason: 'exchange' },
    ])
    expect(out.map((e) => `${e.clientOrderId}:${e.action}`)).toEqual(['p1:placed', 'q3:placed', 'q3:closed'])
    expect(out[2]!.reason).toBe('no longer open on the exchange')
  })

  it('rejections keep the exchange error (clipped)', () => {
    const out = run(new OrderFeed('XRPUSDT'), [{ type: 'placeRejected', symbol: 'XRPUSDC', side: 'SELL', price: '1.3614', quantity: '1.46', clientOrderId: 'r1', error: `MexcApiError: insufficient balance ${'x'.repeat(300)}` }])
    expect(out[0]).toMatchObject({ action: 'rejected', side: 'SELL', symbol: 'XRPUSDC' })
    expect(out[0]!.reason!.length).toBeLessThanOrEqual(160)
  })

  it('hedges: placed (MARKET, no price yet), filled with its price, failed with the hedge side and size', () => {
    const out = run(new OrderFeed('XRPUSDT'), [
      { type: 'hedgeSend', clientOrderId: 'h1', side: 'SELL', qty: 1.46, mid: 1.36165, at: 3 },
      { type: 'hedgeFill', symbol: 'XRPUSDT', orderId: 'C02__h1', clientOrderId: 'h1', side: 'SELL', price: 1.361, qty: 1.46, source: 'stream' },
      { type: 'hedgeSend', clientOrderId: 'h2', side: 'BUY', qty: 0.8, mid: 1.36, at: 4 },
      { type: 'hedgeFailed', clientOrderId: 'h2', why: 'MexcApiError: POST /api/v3/order: HTTP 400 Oversold' },
    ])
    expect(out).toEqual([
      expect.objectContaining({ action: 'placed', kind: 'hedge', orderType: 'MARKET', symbol: 'XRPUSDT', side: 'SELL', price: null, qty: '1.46' }),
      expect.objectContaining({ action: 'filled', kind: 'hedge', price: '1.361', qty: '1.46', clientOrderId: 'h1' }),
      expect.objectContaining({ action: 'placed', kind: 'hedge', side: 'BUY', qty: '0.8' }),
      expect.objectContaining({ action: 'failed', kind: 'hedge', side: 'BUY', qty: '0.8', reason: expect.stringMatching(/Oversold/) }),
    ])
  })

  it('rebalances show the route', () => {
    const out = run(new OrderFeed('XRPUSDT'), [
      { type: 'rebalance', clientOrderId: 'b1', symbol: 'USD1USDT', side: 'BUY', qty: 2.3, to: 'USD1', from: 'USDT', usd: 2.3, estCostUsd: 0 },
      { type: 'rebalanceFailed', clientOrderId: 'b2', symbol: 'USDCUSDT', side: 'SELL', qty: 3.49, to: 'USDT', from: 'USDC', error: 'HTTP 500 boom' },
    ])
    expect(out[0]).toMatchObject({ action: 'placed', kind: 'rebalance', orderType: 'MARKET', symbol: 'USD1USDT', qty: '2.3', reason: 'USDT → USD1' })
    expect(out[1]).toMatchObject({ action: 'failed', reason: 'USDC → USDT: HTTP 500 boom' })
  })

  it('ignores everything else and formats numbers plainly', () => {
    expect(new OrderFeed('XRPUSDT').fromEvent({ type: 'feeGuard', ok: true }, 1)).toEqual([])
    expect(new OrderFeed('XRPUSDT').fromEvent({ type: 'closed', clientOrderId: 'unknown', reason: 'shutdown' }, 1)).toEqual([])
    expect([dec(1.47), dec(100), dec(0.00000001), dec(-0.0000000001), dec('1.3600')]).toEqual(['1.47', '100', '0.00000001', '0', '1.3600'])
  })
})
