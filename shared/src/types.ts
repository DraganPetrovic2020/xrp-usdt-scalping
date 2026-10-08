/**
 * Wire-level domain types shared by the bot and the dashboard.
 *
 * Every price, quantity, fee, PnL and indicator value crosses the wire as a
 * DecimalString (plain notation, never exponent). The bot converts to/from
 * its internal `Dec` type only at its parse boundaries; the UI converts to
 * `number` only for display formatting.
 */
import { z } from 'zod'

/** Plain-notation decimal: "-0.0001", "12", "0.5231". No exponent, no leading '+', no NaN. */
export const DecimalStringSchema = z.string().regex(/^-?\d+(\.\d+)?$/, 'expected plain-notation decimal string')
export type DecimalString = z.infer<typeof DecimalStringSchema>

export const ModeSchema = z.enum(['paper', 'live'])
export type Mode = z.infer<typeof ModeSchema>

/**
 * Transport states (connecting, live, rotating, reconnecting, closed) come from the ws client;
 * 'syncing' is set by the order-book layer while it rebuilds from a REST snapshot.
 */
export const ConnStateSchema = z.enum(['connecting', 'syncing', 'live', 'rotating', 'reconnecting', 'closed'])
export type ConnState = z.infer<typeof ConnStateSchema>

export const OrderSideSchema = z.enum(['BUY', 'SELL'])
export type OrderSide = z.infer<typeof OrderSideSchema>

/** Aggressor side of a public trade. */
export const TradeSideSchema = z.enum(['buy', 'sell'])
export type TradeSide = z.infer<typeof TradeSideSchema>

export const TimeframeSchema = z.enum(['1s', '5s', '15s', '1m'])
export type Timeframe = z.infer<typeof TimeframeSchema>

export const BookLevelSchema = z.object({
  price: DecimalStringSchema,
  qty: DecimalStringSchema,
})
export type BookLevel = z.infer<typeof BookLevelSchema>

/** Bids sorted best (highest) first, asks sorted best (lowest) first. */
export const BookTopSchema = z.object({
  bids: z.array(BookLevelSchema),
  asks: z.array(BookLevelSchema),
})
export type BookTop = z.infer<typeof BookTopSchema>

export const SignalSchema = z.object({
  obi: DecimalStringSchema,
  rsi7: DecimalStringSchema,
  emaFast: DecimalStringSchema,
  emaSlow: DecimalStringSchema,
  confidence: DecimalStringSchema,
  side: TradeSideSchema.nullable(),
})
export type Signal = z.infer<typeof SignalSchema>

export const CandleSchema = z.object({
  /** Bar open time, epoch ms. */
  t: z.number().int(),
  o: DecimalStringSchema,
  h: DecimalStringSchema,
  l: DecimalStringSchema,
  c: DecimalStringSchema,
  v: DecimalStringSchema,
  obi: DecimalStringSchema,
})
export type Candle = z.infer<typeof CandleSchema>

export const OrderTypeSchema = z.enum(['LIMIT', 'LIMIT_MAKER', 'MARKET', 'IOC', 'FOK'])
export type OrderType = z.infer<typeof OrderTypeSchema>

export const OrderStatusSchema = z.enum(['NEW', 'PARTIALLY_FILLED', 'FILLED', 'CANCELED', 'REJECTED'])
export type OrderStatus = z.infer<typeof OrderStatusSchema>

export const OrderStateSchema = z.object({
  orderId: z.string(),
  clientOrderId: z.string(),
  symbol: z.string(),
  side: OrderSideSchema,
  type: OrderTypeSchema,
  status: OrderStatusSchema,
  /** Absent for MARKET orders. */
  price: DecimalStringSchema.optional(),
  qty: DecimalStringSchema,
  filledQty: DecimalStringSchema,
  avgPrice: DecimalStringSchema.optional(),
  ts: z.number().int(),
})
export type OrderState = z.infer<typeof OrderStateSchema>

export const FillSchema = z.object({
  orderId: z.string(),
  clientOrderId: z.string(),
  symbol: z.string(),
  side: OrderSideSchema,
  price: DecimalStringSchema,
  qty: DecimalStringSchema,
  fee: DecimalStringSchema,
  feeAsset: z.string(),
  isMaker: z.boolean(),
  ts: z.number().int(),
})
export type Fill = z.infer<typeof FillSchema>
