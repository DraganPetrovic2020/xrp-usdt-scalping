/**
 * Decoder tests. Fixture frames are encoded from the FULL upstream schema via protobufjs
 * reflection (independent of the generated subset code under test), plus one frame
 * assembled by hand so no encoder is involved at all.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import protobuf from 'protobufjs'
import { describe, expect, it } from 'vitest'
import { decodePush, DecodeError, type AggreDealsBody, type AggreDepthBody } from '../src/exchange/mexc-spot/proto/decode.js'
import { toWire } from '../src/util/decimal.js'

const UPSTREAM = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/exchange/mexc-spot/proto/upstream/PushDataV3ApiWrapper.proto',
)
const Wrapper = protobuf.loadSync(UPSTREAM).lookupType('PushDataV3ApiWrapper')

const DEPTH_CH = 'spot@public.aggre.depth.v3.api.pb@100ms@XRPUSDT'
const DEALS_CH = 'spot@public.aggre.deals.v3.api.pb@100ms@XRPUSDT'

function encodeUpstream(msg: Record<string, unknown>): Uint8Array {
  const m = Wrapper.fromObject(msg) // accepts int64 as decimal strings
  const err = Wrapper.verify(m)
  if (err) throw new Error(`fixture does not match upstream schema: ${err}`)
  return Wrapper.encode(m).finish()
}

/** Append a length-delimited field the schema has never heard of (simulates a future MEXC addition). */
function withUnknownField(frame: Uint8Array, fieldNo: number, value: string): Uint8Array {
  const extra = protobuf.Writer.create().uint32((fieldNo << 3) | 2).string(value).finish()
  const out = new Uint8Array(frame.length + extra.length)
  out.set(frame, 0)
  out.set(extra, frame.length)
  return out
}

const levels = (ls: { price: { toFixed(): string }; qty: { toFixed(): string } }[]) =>
  ls.map((l) => [l.price.toFixed(), l.qty.toFixed()])

describe('decodePush — fixture frames', () => {
  it('frame 1: hand-assembled aggregated deals frame (no encoder involved)', () => {
    // 0a 01 61                channel = "a"
    // d2 13 12                field 314 (publicAggreDeals), len 18
    //   0a 0d                   deals[0], len 13
    //     0a 01 31                price = "1"
    //     12 01 32                quantity = "2"
    //     18 02                   tradeType = 2 (sell)
    //     20 05                   time = 5
    //     2a 01 78                tradeId = "x"
    //   12 01 65                eventType = "e"
    const frame = Uint8Array.from([
      0x0a, 0x01, 0x61, 0xd2, 0x13, 0x12, 0x0a, 0x0d, 0x0a, 0x01, 0x31, 0x12, 0x01, 0x32, 0x18, 0x02, 0x20, 0x05,
      0x2a, 0x01, 0x78, 0x12, 0x01, 0x65,
    ])
    const p = decodePush(frame)
    expect(p.channel).toBe('a')
    expect(p.symbol).toBeUndefined()
    const body = p.body as AggreDealsBody
    expect(body.kind).toBe('aggreDeals')
    expect(body.eventType).toBe('e')
    expect(body.deals).toHaveLength(1)
    expect(toWire(body.deals[0]!.price)).toBe('1')
    expect(toWire(body.deals[0]!.qty)).toBe('2')
    expect(body.deals[0]!.side).toBe('sell')
    expect(body.deals[0]!.time).toBe(5)
    expect(body.deals[0]!.tradeId).toBe('x')
  })

  it('frame 2: aggregated depth diff with versions beyond 2^53 and int64 timestamps', () => {
    const frame = encodeUpstream({
      channel: DEPTH_CH,
      symbol: 'XRPUSDT',
      symbolId: 'abc123',
      createTime: '1760000000123',
      sendTime: '1760000000130',
      publicAggreDepths: {
        asks: [
          { price: '2.5346', quantity: '880.00' },
          { price: '2.5347', quantity: '12034.5' },
        ],
        bids: [{ price: '2.5345', quantity: '1200.5' }],
        eventType: DEPTH_CH,
        fromVersion: '90071992547409930',
        toVersion: '90071992547409934',
      },
    })
    const p = decodePush(frame)
    expect(p).toMatchObject({ channel: DEPTH_CH, symbol: 'XRPUSDT', createTime: 1_760_000_000_123, sendTime: 1_760_000_000_130 })
    const body = p.body as AggreDepthBody
    expect(body.kind).toBe('aggreDepth')
    expect(body.eventType).toBe(DEPTH_CH)
    expect(body.fromVersion).toBe(90071992547409930n)
    expect(body.toVersion).toBe(90071992547409934n)
    expect(levels(body.asks)).toEqual([['2.5346', '880'], ['2.5347', '12034.5']])
    expect(levels(body.bids)).toEqual([['2.5345', '1200.5']])
  })

  it('frame 3: depth diff that removes a level (qty "0") with one empty side', () => {
    const frame = encodeUpstream({
      channel: DEPTH_CH,
      symbol: 'XRPUSDT',
      sendTime: '1760000000230',
      publicAggreDepths: {
        asks: [],
        bids: [
          { price: '2.5345', quantity: '0' },
          { price: '2.5343', quantity: '310' },
        ],
        eventType: DEPTH_CH,
        fromVersion: '90071992547409935',
        toVersion: '90071992547409935',
      },
    })
    const body = decodePush(frame).body as AggreDepthBody
    expect(body.asks).toEqual([])
    expect(levels(body.bids)).toEqual([['2.5345', '0'], ['2.5343', '310']])
    expect(body.bids[0]!.qty.isZero()).toBe(true)
    expect(body.fromVersion).toBe(body.toVersion)
  })

  it('frame 4: aggregated deals with both aggressor sides', () => {
    const frame = encodeUpstream({
      channel: DEALS_CH,
      symbol: 'XRPUSDT',
      sendTime: '1760000000301',
      publicAggreDeals: {
        deals: [
          { price: '2.5346', quantity: '150.25', tradeType: 1, time: '1760000000299' },
          { price: '2.5345', quantity: '9.75', tradeType: 2, time: '1760000000300', tradeId: 't-77' },
        ],
        eventType: DEALS_CH,
      },
    })
    const body = decodePush(frame).body as AggreDealsBody
    expect(body.kind).toBe('aggreDeals')
    expect(body.deals.map((d) => [toWire(d.price), toWire(d.qty), d.side, d.time, d.tradeId])).toEqual([
      ['2.5346', '150.25', 'buy', 1_760_000_000_299, undefined],
      ['2.5345', '9.75', 'sell', 1_760_000_000_300, 't-77'],
    ])
  })

  it('frame 5: unsupported body (publicIncreaseDepths) plus an unknown field decodes as unsupported', () => {
    const frame = withUnknownField(
      encodeUpstream({
        channel: 'spot@public.increase.depth.v3.api.pb@XRPUSDT',
        symbol: 'XRPUSDT',
        publicIncreaseDepths: { asks: [{ price: '2.5', quantity: '1' }], bids: [], eventType: 'x', version: '42' },
      }),
      99,
      'a field MEXC adds next year',
    )
    const p = decodePush(frame)
    expect(p.channel).toBe('spot@public.increase.depth.v3.api.pb@XRPUSDT')
    expect(p.symbol).toBe('XRPUSDT')
    expect(p.body).toEqual({ kind: 'unsupported' })
  })
})

describe('decodePush — aggregated book ticker (body 315)', () => {
  const CH = 'spot@public.aggre.bookTicker.v3.api.pb@100ms@SOLUSD1'

  it('decodes best bid/ask as Dec and the version as bigint', () => {
    const p = decodePush(
      encodeUpstream({
        channel: CH,
        symbol: 'SOLUSD1',
        sendTime: '1760000000500',
        publicAggreBookTicker: { bidPrice: '110.24', bidQuantity: '0.20', askPrice: '111.10', askQuantity: '0.02', version: '987654321', lastOrderCreateTime: '1760000000400' },
      }),
    )
    expect(p).toMatchObject({ channel: CH, symbol: 'SOLUSD1', sendTime: 1_760_000_000_500 })
    expect(p.body.kind).toBe('aggreBookTicker')
    if (p.body.kind !== 'aggreBookTicker') return
    expect([p.body.bidPrice, p.body.bidQty, p.body.askPrice, p.body.askQty].map(toWire)).toEqual(['110.24', '0.2', '111.1', '0.02'])
    expect(p.body.version).toBe(987654321n)
  })

  it('rejects a non-decimal price', () => {
    const frame = encodeUpstream({ channel: CH, publicAggreBookTicker: { bidPrice: 'x', bidQuantity: '1', askPrice: '2', askQuantity: '1' } })
    expect(() => decodePush(frame)).toThrow(DecodeError)
  })
})

describe('decodePush — private deals (body 306, user data stream)', () => {
  const CH = 'spot@private.deals.v3.api.pb'

  it('decodes our fill with Dec amounts, side, ids and time', () => {
    const p = decodePush(
      encodeUpstream({
        channel: CH,
        symbol: 'XRPUSD1',
        sendTime: '1760000000900',
        privateDeals: {
          price: '1.3689',
          quantity: '1.45',
          amount: '1.984905',
          tradeType: 1,
          isMaker: true,
          isSelfTrade: false,
          tradeId: 't-1',
          clientOrderId: 'probe3qabc',
          orderId: 'C02__1',
          feeAmount: '0',
          feeCurrency: 'XRP',
          time: '1760000000850',
        },
      }),
    )
    expect(p.symbol).toBe('XRPUSD1')
    expect(p.body.kind).toBe('privateDeal')
    if (p.body.kind !== 'privateDeal') return
    expect([p.body.price, p.body.qty, p.body.amount, p.body.fee].map(toWire)).toEqual(['1.3689', '1.45', '1.984905', '0'])
    expect(p.body).toMatchObject({ side: 'buy', isMaker: true, isSelfTrade: false, tradeId: 't-1', clientOrderId: 'probe3qabc', orderId: 'C02__1', feeCurrency: 'XRP', time: 1_760_000_000_850 })
  })

  it('maps tradeType 2 to sell and defaults a missing fee to 0', () => {
    const p = decodePush(encodeUpstream({ channel: CH, privateDeals: { price: '1.4', quantity: '1', amount: '1.4', tradeType: 2, time: '1' } }))
    if (p.body.kind !== 'privateDeal') throw new Error('wrong kind')
    expect(p.body.side).toBe('sell')
    expect(toWire(p.body.fee)).toBe('0')
  })

  it('rejects a deal without a time', () => {
    expect(() => decodePush(encodeUpstream({ channel: CH, privateDeals: { price: '1', quantity: '1', amount: '1', tradeType: 1 } }))).toThrow(/time/)
  })
})

describe('decodePush — unknown fields', () => {
  it('ignores unknown fields on a supported frame without changing decoded values', () => {
    const base = encodeUpstream({
      channel: DEPTH_CH,
      publicAggreDepths: { asks: [{ price: '2.5', quantity: '1' }], bids: [], eventType: 'x', fromVersion: '1', toVersion: '1' },
    })
    expect(decodePush(withUnknownField(base, 250, 'zzz'))).toEqual(decodePush(base))
  })

  it('does not retain unknown bytes ($unknowns) — protobufjs 8 discardUnknown defaults to true', () => {
    expect(protobuf.Reader.discardUnknown).toBe(true)
    const p = decodePush(withUnknownField(encodeUpstream({ channel: DEPTH_CH }), 77, 'u'))
    expect(JSON.stringify(p)).not.toContain('unknowns')
  })
})

describe('decodePush — errors', () => {
  it('rejects truncated bytes', () => {
    const frame = encodeUpstream({
      channel: DEPTH_CH,
      publicAggreDepths: { asks: [{ price: '2.5', quantity: '1' }], bids: [], eventType: 'x', fromVersion: '1', toVersion: '2' },
    })
    expect(() => decodePush(frame.subarray(0, frame.length - 3))).toThrow(DecodeError)
  })

  it.each([
    ['non-decimal price', { asks: [{ price: 'NaN', quantity: '1' }], fromVersion: '1', toVersion: '1' }, /not a decimal/],
    ['empty quantity', { asks: [{ price: '1', quantity: '' }], fromVersion: '1', toVersion: '1' }, /not a decimal/],
    ['non-numeric version', { asks: [], fromVersion: 'v1', toVersion: '1' }, /fromVersion/],
    ['missing version', { asks: [], toVersion: '1' }, /fromVersion/],
  ])('rejects %s', (_name, depths, msg) => {
    const frame = encodeUpstream({ channel: DEPTH_CH, publicAggreDepths: { bids: [], eventType: 'x', ...depths } })
    expect(() => decodePush(frame)).toThrow(DecodeError)
    expect(() => decodePush(frame)).toThrow(msg)
  })

  it('rejects an unexpected tradeType', () => {
    const frame = encodeUpstream({
      channel: DEALS_CH,
      publicAggreDeals: { deals: [{ price: '1', quantity: '1', tradeType: 3, time: '1' }], eventType: 'x' },
    })
    expect(() => decodePush(frame)).toThrow(/tradeType 3/)
  })

  it('rejects int64 timestamps outside the safe-integer range', () => {
    const frame = encodeUpstream({ channel: DEPTH_CH, sendTime: '9007199254740993' })
    expect(() => decodePush(frame)).toThrow(/sendTime is not a safe int64/)
  })

  it('prefixes errors with the channel for log context', () => {
    const frame = encodeUpstream({ channel: DEPTH_CH, publicAggreDepths: { asks: [], bids: [], eventType: 'x', toVersion: '1' } })
    expect(() => decodePush(frame)).toThrow(new RegExp(`^${DEPTH_CH.replaceAll('.', '\\.')}: `))
  })
})
