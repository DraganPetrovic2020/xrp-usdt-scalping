/**
 * Exchange-agnostic contracts. Adapters (mexc-spot now, mexc-futures later) implement
 * ExchangeAdapter; strategy/risk/execution code depends only on this file.
 *
 * All monetary values are `Dec` — adapters parse wire strings with dec() at their
 * decode boundary and serialize with toWire() when sending requests.
 */
import type { ConnState, OrderSide, OrderStatus, OrderType, TradeSide } from '@xrp/shared'
import type { Dec } from '../util/decimal.js'

export type { ConnState, OrderSide, OrderStatus, OrderType, TradeSide }

export type Unsubscribe = () => void

export interface SymbolRules {
  symbol: string
  baseAsset: string
  quoteAsset: string
  tickSize: Dec
  stepSize: Dec
  minNotional: Dec
}

export interface BookLevel {
  price: Dec
  /** Zero in an update means "remove this level". */
  qty: Dec
}

/**
 * Incremental depth update. Versions are bigint: they are exchange sequence numbers
 * compared for exact contiguity (from === prevTo + 1n), never used as quantities.
 */
export interface BookUpdate {
  symbol: string
  bids: BookLevel[]
  asks: BookLevel[]
  fromVersion: bigint
  toVersion: bigint
  /** Exchange event time, epoch ms. */
  ts: number
}

export interface BookSnapshot {
  symbol: string
  /** Best (highest) first. */
  bids: BookLevel[]
  /** Best (lowest) first. */
  asks: BookLevel[]
  lastUpdateId: bigint
}

export interface Trade {
  symbol: string
  price: Dec
  qty: Dec
  /** Aggressor side. */
  side: TradeSide
  ts: number
}

export interface PlaceOrderReq {
  symbol: string
  side: OrderSide
  type: OrderType
  qty: Dec
  /** Required for LIMIT / LIMIT_MAKER / IOC / FOK; omitted for MARKET. */
  price?: Dec
  clientOrderId: string
}

export interface OrderState {
  orderId: string
  clientOrderId: string
  symbol: string
  side: OrderSide
  type: OrderType
  status: OrderStatus
  price?: Dec
  qty: Dec
  filledQty: Dec
  avgPrice?: Dec
  ts: number
}

export interface Fill {
  orderId: string
  clientOrderId: string
  symbol: string
  side: OrderSide
  price: Dec
  qty: Dec
  fee: Dec
  feeAsset: string
  isMaker: boolean
  ts: number
}

export interface Balance {
  asset: string
  free: Dec
  locked: Dec
}

/**
 * Exact bytes/text received from the exchange, emitted BEFORE any parsing so the
 * recorder captures undecodable frames too and replay exercises the real decoders.
 */
export interface RawFrame {
  /** Distinguishes overlapping connections during make-before-break rotation. 0 for REST. */
  connId: number
  /** Local receive time, epoch ms. */
  recvTs: number
  source: 'ws' | 'rest'
  kind: 'binary' | 'text'
  data: Uint8Array | string
  /** REST: request path incl. query, e.g. "/api/v3/depth?symbol=XRPUSDT&limit=5000". */
  meta?: { path?: string }
}

export interface MarketData {
  getSymbolRules(symbol: string): Promise<SymbolRules>
  getBookSnapshot(symbol: string, limit: number): Promise<BookSnapshot>
  onBookUpdate(symbol: string, cb: (u: BookUpdate) => void): Unsubscribe
  onTrade(symbol: string, cb: (t: Trade) => void): Unsubscribe
  onConnState(cb: (s: ConnState, reason?: string) => void): Unsubscribe
  /** Recorder hook, fed directly by the ws and rest clients. */
  onRaw(cb: (f: RawFrame) => void): Unsubscribe
}

/** Implemented in milestone 2. */
export interface Trading {
  placeOrder(req: PlaceOrderReq): Promise<OrderState>
  cancelOrder(symbol: string, clientOrderId: string): Promise<OrderState>
  cancelAll(symbol: string): Promise<OrderState[]>
  getOpenOrders(symbol: string): Promise<OrderState[]>
  getBalances(): Promise<Balance[]>
  onOrderUpdate(cb: (o: OrderState) => void): Unsubscribe
  onFill(cb: (f: Fill) => void): Unsubscribe
}

export interface ExchangeCapabilities {
  /** Can open short positions. Spot: false. */
  short: boolean
  /** Exchange-side stop orders available via API. MEXC spot: false (STOP_MARKET_ORDER is query-only). */
  nativeStops: boolean
  leverage: boolean
}

export interface ExchangeAdapter extends MarketData, Trading {
  readonly name: 'mexc-spot' | 'mexc-futures'
  readonly capabilities: ExchangeCapabilities
  start(symbols: string[]): Promise<void>
  stop(): Promise<void>
}
