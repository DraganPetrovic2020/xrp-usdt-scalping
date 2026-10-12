/**
 * MEXC push-frame decoder — the inbound parse boundary for market data.
 *
 * Takes one binary WebSocket frame and returns a fully typed, validated value:
 * prices/quantities as Dec, versions as bigint, timestamps as safe-integer numbers.
 * Nothing from the generated protobuf code leaks past this module (its .d.ts claims
 * int64 fields are `number`, but at runtime protobufjs returns Long objects).
 *
 * Unknown fields and unsupported `body` variants are skipped by protobufjs
 * (Reader.discardUnknown defaults to true in protobufjs 8); they surface here
 * as `body.kind === 'unsupported'` rather than as an error.
 */
import type { TradeSide } from '@xrp/shared'
import { dec, type Dec } from '../../../util/decimal.js'
import { PushDataV3ApiWrapper } from './generated/mexc-push.js'

export interface DepthLevel {
  price: Dec
  /** "0" means remove the level. */
  qty: Dec
}

export interface AggreDepthBody {
  kind: 'aggreDepth'
  asks: DepthLevel[]
  bids: DepthLevel[]
  eventType: string
  fromVersion: bigint
  toVersion: bigint
}

export interface AggreDeal {
  price: Dec
  qty: Dec
  /** Aggressor side: MEXC tradeType 1 = buy, 2 = sell. */
  side: TradeSide
  /** Trade time, epoch ms. */
  time: number
  /** Not present on every aggregated deal. */
  tradeId?: string
}

export interface AggreDealsBody {
  kind: 'aggreDeals'
  deals: AggreDeal[]
  eventType: string
}

/** Best bid/ask, aggregated (spot@public.aggre.bookTicker.v3.api.pb@100ms@SYMBOL). */
export interface AggreBookTickerBody {
  kind: 'aggreBookTicker'
  bidPrice: Dec
  bidQty: Dec
  askPrice: Dec
  askQty: Dec
  /** Book version, when the exchange provides one. */
  version?: bigint
}

/** One of OUR fills, from the user data stream (spot@private.deals.v3.api.pb). */
export interface PrivateDealBody {
  kind: 'privateDeal'
  price: Dec
  qty: Dec
  /** Quote amount (price × qty). */
  amount: Dec
  /** Our side: MEXC tradeType 1 = buy, 2 = sell. */
  side: TradeSide
  isMaker: boolean
  isSelfTrade: boolean
  tradeId: string
  orderId: string
  clientOrderId: string
  fee: Dec
  feeCurrency: string
  /** Trade time, epoch ms (exchange clock). */
  time: number
}

/** A body this bot does not generate code for (e.g. publicIncreaseDepths), or no body at all. */
export interface UnsupportedBody {
  kind: 'unsupported'
}

export type PushBody = AggreDepthBody | AggreDealsBody | AggreBookTickerBody | PrivateDealBody | UnsupportedBody

export interface DecodedPush {
  channel: string
  symbol?: string
  /** Message creation time on the exchange, epoch ms. */
  createTime?: number
  /** Message push time on the exchange, epoch ms. */
  sendTime?: number
  body: PushBody
}

export class DecodeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'DecodeError'
  }
}

/** Decode one binary push frame. Throws DecodeError on malformed bytes or invalid field values. */
export function decodePush(frame: Uint8Array): DecodedPush {
  let w: PushDataV3ApiWrapper
  try {
    w = PushDataV3ApiWrapper.decode(frame)
  } catch (cause) {
    throw new DecodeError(`malformed protobuf frame (${frame.byteLength} bytes)`, { cause })
  }

  const channel = w.channel
  try {
    const out: DecodedPush = { channel, body: decodeBody(w) }
    if (w.symbol != null) out.symbol = w.symbol
    const createTime = int64(w.createTime, 'createTime')
    if (createTime !== undefined) out.createTime = createTime
    const sendTime = int64(w.sendTime, 'sendTime')
    if (sendTime !== undefined) out.sendTime = sendTime
    return out
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    throw new DecodeError(`${channel}: ${reason}`, { cause })
  }
}

function decodeBody(w: PushDataV3ApiWrapper): PushBody {
  switch (w.body) {
    case 'publicAggreDepths': {
      const d = w.publicAggreDepths
      if (!d) throw new DecodeError('publicAggreDepths body missing')
      return {
        kind: 'aggreDepth',
        asks: (d.asks ?? []).map(level),
        bids: (d.bids ?? []).map(level),
        eventType: d.eventType ?? '',
        fromVersion: version(d.fromVersion, 'fromVersion'),
        toVersion: version(d.toVersion, 'toVersion'),
      }
    }
    case 'publicAggreDeals': {
      const d = w.publicAggreDeals
      if (!d) throw new DecodeError('publicAggreDeals body missing')
      return {
        kind: 'aggreDeals',
        deals: (d.deals ?? []).map(deal),
        eventType: d.eventType ?? '',
      }
    }
    case 'privateDeals': {
      const d = w.privateDeals
      if (!d) throw new DecodeError('privateDeals body missing')
      // proto3 non-optional int64: an absent time decodes as 0, so 0 means "missing" too.
      const time = int64(d.time, 'privateDeals.time')
      if (time === undefined || time <= 0) throw new DecodeError('privateDeals.time missing')
      return {
        kind: 'privateDeal',
        price: dec(d.price ?? ''),
        qty: dec(d.quantity ?? ''),
        amount: dec(d.amount ?? ''),
        side: tradeSide(d.tradeType),
        isMaker: d.isMaker === true,
        isSelfTrade: d.isSelfTrade === true,
        tradeId: d.tradeId ?? '',
        orderId: d.orderId ?? '',
        clientOrderId: d.clientOrderId ?? '',
        fee: dec(d.feeAmount || '0'),
        feeCurrency: d.feeCurrency ?? '',
        time,
      }
    }
    case 'publicAggreBookTicker': {
      const b = w.publicAggreBookTicker
      if (!b) throw new DecodeError('publicAggreBookTicker body missing')
      const out: AggreBookTickerBody = {
        kind: 'aggreBookTicker',
        bidPrice: dec(b.bidPrice ?? ''),
        bidQty: dec(b.bidQuantity ?? ''),
        askPrice: dec(b.askPrice ?? ''),
        askQty: dec(b.askQuantity ?? ''),
      }
      if (b.version) out.version = version(b.version, 'version')
      return out
    }
    default:
      return { kind: 'unsupported' }
  }
}

function level(l: { price?: string | null; quantity?: string | null }): DepthLevel {
  return { price: dec(l.price ?? ''), qty: dec(l.quantity ?? '') }
}

function deal(d: {
  price?: string | null
  quantity?: string | null
  tradeType?: number | null
  time?: unknown
  tradeId?: string | null
}): AggreDeal {
  const time = int64(d.time, 'deal.time')
  if (time === undefined) throw new DecodeError('deal.time missing')
  const out: AggreDeal = {
    price: dec(d.price ?? ''),
    qty: dec(d.quantity ?? ''),
    side: tradeSide(d.tradeType),
    time,
  }
  if (d.tradeId) out.tradeId = d.tradeId
  return out
}

function tradeSide(t: number | null | undefined): TradeSide {
  if (t === 1) return 'buy'
  if (t === 2) return 'sell'
  throw new DecodeError(`unexpected tradeType ${String(t)}`)
}

const UNSIGNED_INT = /^\d+$/

function version(v: string | null | undefined, field: string): bigint {
  if (v == null || !UNSIGNED_INT.test(v)) throw new DecodeError(`${field} is not an unsigned integer: ${JSON.stringify(v)}`)
  return BigInt(v)
}

/** protobufjs Long shape (signed: value = high * 2^32 + unsigned(low)). */
interface LongLike {
  high: number
  low: number
}

function isLongLike(v: unknown): v is LongLike {
  return typeof v === 'object' && v !== null && typeof (v as LongLike).high === 'number' && typeof (v as LongLike).low === 'number'
}

/**
 * int64 → safe-integer number. Accepts the Long objects protobufjs returns when the
 * `long` package is present, or plain numbers otherwise. null/undefined → undefined.
 */
function int64(v: unknown, field: string): number | undefined {
  if (v == null) return undefined
  const n = typeof v === 'number' ? v : isLongLike(v) ? v.high * 4_294_967_296 + (v.low >>> 0) : undefined
  if (n === undefined || !Number.isSafeInteger(n)) {
    throw new DecodeError(`${field} is not a safe int64: ${String(v)}`)
  }
  return n
}
