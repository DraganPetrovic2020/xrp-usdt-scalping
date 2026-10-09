import { describe, expect, it } from 'vitest'
import { fetchUniverse, findTriangles, sampleCandidates, spreadBps } from '../tools/screen-triangles.js'

describe('spreadBps', () => {
  // Tick 0.0001 around a mid of 1.0000: one tick = 1 bp.
  it.each([
    [0.5, 0.99995, 1.00005, 1],
    [2, 0.9999, 1.0001, 2],
    [5, 0.99975, 1.00025, 5],
  ])('%s-tick spread → correct bps', (_ticks, bid, ask, expected) => {
    expect(spreadBps(bid, ask)).toBeCloseTo(expected, 9)
  })

  it('uses the mid, not the bid, as denominator', () => {
    expect(spreadBps(99, 101)).toBeCloseTo(200, 9) // 2 / 100 × 1e4
  })
})

describe('findTriangles (fake MEXC REST)', () => {
  // Universe: XRP/USDC and FOO/USDC are "wide" pairs priced via USDT.
  //   XRP/USDC  wide, $300k volume, 30 bps        → triangle via USDT, QUALIFIES
  //   FOO/USDC  wide, $20k volume                 → excluded by the $50k volume threshold
  //   XRP/USDT, FOO/USDT, USDC/USDT              → liquid legs (USDC/USDT is used inverted)
  // (Two triangles need at least five symbols; three symbols can only form one.)
  const exchangeInfo = {
    symbols: [
      sym('XRPUSDC', 'XRP', 'USDC', 4, '0', '0'),
      sym('FOOUSDC', 'FOO', 'USDC', 4, '0', '0.0005'),
      sym('XRPUSDT', 'XRP', 'USDT', 4, '0', '0.0005'),
      sym('FOOUSDT', 'FOO', 'USDT', 4, '0', '0.0005'),
      sym('USDCUSDT', 'USDC', 'USDT', 4, '0', '0'),
    ],
  }
  const t24 = [
    { symbol: 'XRPUSDC', lastPrice: '1.4', quoteVolume: '300000' },
    { symbol: 'FOOUSDC', lastPrice: '2.0', quoteVolume: '20000' },
    { symbol: 'XRPUSDT', lastPrice: '1.4', quoteVolume: '80000000' },
    { symbol: 'FOOUSDT', lastPrice: '2.0', quoteVolume: '9000000' },
    { symbol: 'USDCUSDT', lastPrice: '1.0', quoteVolume: '50000000' },
  ]
  const book = [
    { symbol: 'XRPUSDC', bidPrice: '1.3979', askPrice: '1.4021' }, // 30 bps
    { symbol: 'FOOUSDC', bidPrice: '1.9900', askPrice: '2.0100' }, // 100 bps but tiny volume
    { symbol: 'XRPUSDT', bidPrice: '1.3999', askPrice: '1.4001' },
    { symbol: 'FOOUSDT', bidPrice: '1.9999', askPrice: '2.0001' },
    { symbol: 'USDCUSDT', bidPrice: '0.9999', askPrice: '1.0001' },
  ]
  const fakeFetch = (async (url: string) => {
    const u = String(url)
    const body = u.endsWith('/exchangeInfo') ? exchangeInfo : u.endsWith('/ticker/24hr') ? t24 : u.endsWith('/ticker/bookTicker') ? book : null
    return new Response(JSON.stringify(body), { status: body ? 200 : 404 })
  }) as unknown as typeof fetch

  it('identifies the XRP/USDC triangle via USDT and rejects the low-volume FOO/USDC', async () => {
    const u = await fetchUniverse(fakeFetch)
    const triangles = findTriangles(u)

    expect(triangles.map((t) => t.wide)).toEqual(['XRPUSDC'])
    const t = triangles[0]!
    expect(t).toMatchObject({ base: 'XRP', quote: 'USDC', via: 'USDT', qualifies: true, wideSpreadTicks: 42 })
    expect(t.wideSpreadBps).toBeCloseTo(30, 6)
    expect(t.legs.map((l) => [l.symbol, l.inverted])).toEqual([
      ['XRPUSDT', false],
      ['USDCUSDT', true], // need USDT→USDC; listed as USDC/USDT
    ])
    expect(t.score).toBeCloseTo(30 * Math.log10(300_001), 6)
    expect(sampleCandidates(triangles).map((c) => c.wide)).toEqual(['XRPUSDC'])
  })

  it('rejects a triangle whose pricing leg is not liquid enough', async () => {
    const thin = t24.map((t) => (t.symbol === 'XRPUSDT' ? { ...t, quoteVolume: '1000000' } : t)) // $1M < $5M
    const thinFetch = (async (url: string) => {
      const u = String(url)
      const body = u.endsWith('/exchangeInfo') ? exchangeInfo : u.endsWith('/ticker/24hr') ? thin : book
      return new Response(JSON.stringify(body), { status: 200 })
    }) as unknown as typeof fetch
    expect(findTriangles(await fetchUniverse(thinFetch))).toEqual([])
  })
})

function sym(symbol: string, base: string, quote: string, quotePrecision: number, maker: string, taker: string) {
  return {
    symbol,
    status: '1',
    baseAsset: base,
    quoteAsset: quote,
    quotePrecision,
    quoteAmountPrecision: '1',
    makerCommission: maker,
    takerCommission: taker,
    orderTypes: ['LIMIT', 'LIMIT_MAKER'],
    isSpotTradingAllowed: true,
  }
}
