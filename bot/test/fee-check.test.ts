import { describe, expect, it } from 'vitest'
import { parseTradeFee, rankByHedgeCost, type AccountFee } from '../tools/fee-check.js'
import type { Triangle, Universe } from '../tools/screen-triangles.js'

describe('parseTradeFee', () => {
  it('parses the documented response, including 0E-18 for zero (JSON number)', () => {
    const body = JSON.parse('{"data":{"makerCommission":0E-18,"takerCommission":0.000500000000000000,"rpiTakerCommission":null},"code":0,"msg":"success","timestamp":1781149594924}')
    expect(parseTradeFee('BNBUSDT', body)).toEqual({ symbol: 'BNBUSDT', makerBps: 0, takerBps: 5, rpiTakerBps: null })
  })

  it('accepts string values and an RPI rate', () => {
    expect(parseTradeFee('XRPUSDT', { data: { makerCommission: '0', takerCommission: '0', rpiTakerCommission: '0.0002' } })).toEqual({
      symbol: 'XRPUSDT',
      makerBps: 0,
      takerBps: 0,
      rpiTakerBps: 2,
    })
  })

  it('rejects an unexpected shape', () => {
    expect(() => parseTradeFee('X', { code: 700002, msg: 'Signature for this request is not valid.' })).toThrow(/unexpected tradeFee response/)
  })
})

describe('rankByHedgeCost', () => {
  const tri = (wide: string, legs: [string, string]): Triangle =>
    ({
      wide,
      base: '',
      quote: '',
      via: 'USDT',
      legs: legs.map((symbol) => ({ symbol, inverted: false, volumeUsd: 1e7, spreadBps: 0, takerFee: 0 })),
      wideVolumeUsd: 400_000,
      wideSpreadBps: 30,
      wideSpreadTicks: 40,
      wideTick: 0.0001,
      wideMakerFee: 0,
      wideTakerFee: 0,
      wideOrderTypes: [],
      score: 0,
      qualifies: true,
      rejectReasons: [],
    }) as unknown as Triangle
  const u = {
    infos: new Map(),
    tickers: new Map(),
    tops: new Map([
      ['XRPUSDT', { symbol: 'XRPUSDT', bid: 1.3999, ask: 1.4001 }], // 1.43 bps spread
      ['BNBUSDT', { symbol: 'BNBUSDT', bid: 741.95, ask: 742.05 }], // 1.35 bps
      ['USD1USDT', { symbol: 'USD1USDT', bid: 0.99995, ask: 1.00005 }], // 1 bps
    ]),
  } as unknown as Universe
  const fees = new Map<string, AccountFee>([
    ['XRPUSDT', { symbol: 'XRPUSDT', makerBps: 0, takerBps: 0, rpiTakerBps: null }],
    ['USD1USDT', { symbol: 'USD1USDT', makerBps: 0, takerBps: 0, rpiTakerBps: null }],
    ['BNBUSDT', { symbol: 'BNBUSDT', makerBps: 0, takerBps: 5, rpiTakerBps: null }],
  ])

  it('uses the ACCOUNT taker fee plus half-spreads and sorts cheapest first', () => {
    const r = rankByHedgeCost([tri('BNBUSD1', ['BNBUSDT', 'USD1USDT']), tri('XRPUSD1', ['XRPUSDT', 'USD1USDT'])], fees, u)
    expect(r.map((c) => c.wide)).toEqual(['XRPUSD1', 'BNBUSD1'])
    expect(r[0]!.hedgeCostBps).toBeCloseTo(1.43 / 2 + 1 / 2, 2) // 0 + 0 taker: spreads only
    expect(r[1]!.hedgeCostBps).toBeCloseTo(5 + 1.35 / 2 + 1 / 2, 2)
  })

  it('leaves the cost unknown when a leg fee was not fetched', () => {
    const r = rankByHedgeCost([tri('SOLUSD1', ['SOLUSDT', 'USD1USDT'])], fees, u)
    expect(r[0]!.hedgeCostBps).toBeNull()
  })
})
