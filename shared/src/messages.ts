/**
 * Bot ⇄ dashboard protocol.
 *
 * Server → UI: Server-Sent Events on `GET /bot/stream`. The SSE `event:` name
 * equals the message `type`; `data:` is the JSON-encoded message. On connect
 * the server sends `hello`, then `status`, then the latest `snapshot`.
 *
 * UI → server: `POST /bot/command` with `Authorization: Bearer <BOT_CONTROL_TOKEN>`,
 * body = Command, response = CommandResult.
 */
import { z } from 'zod'
import {
  BookTopSchema,
  CandleSchema,
  ConnStateSchema,
  DecimalStringSchema,
  FillSchema,
  ModeSchema,
  OrderSideSchema,
  OrderStateSchema,
  SignalSchema,
  TimeframeSchema,
} from './types.js'

export const PROTOCOL_VERSION = 1

/* ---------------- Server → UI events ---------------- */

export const HelloEventSchema = z.object({
  type: z.literal('hello'),
  v: z.literal(PROTOCOL_VERSION),
  botVersion: z.string(),
  mode: ModeSchema,
  halted: z.boolean(),
})

/** Throttled market view, ~5–10 Hz. `seq` increases by 1 per snapshot so the UI can detect drops. */
export const SnapshotEventSchema = z.object({
  type: z.literal('snapshot'),
  seq: z.number().int().nonnegative(),
  ts: z.number().int(),
  conn: ConnStateSchema,
  /** Null until the local order book is synced. */
  mid: DecimalStringSchema.nullable(),
  spread: DecimalStringSchema.nullable(),
  /** Top 10 levels per side. */
  book: BookTopSchema,
  /** Null until indicators are warmed up (always null in milestone 1). */
  signal: SignalSchema.nullable(),
})

export const CandleEventSchema = z.object({
  type: z.literal('candle'),
  tf: TimeframeSchema,
  candle: CandleSchema,
  /** False while the bar is still forming; the same `t` may be sent repeatedly. */
  closed: z.boolean(),
})

export const OrderEventSchema = z.object({
  type: z.literal('order'),
  order: OrderStateSchema,
})

export const FillEventSchema = z.object({
  type: z.literal('fill'),
  fill: FillSchema,
})

export const StatsEventSchema = z.object({
  type: z.literal('stats'),
  pnl: DecimalStringSchema,
  pnlPct: DecimalStringSchema,
  winRate: DecimalStringSchema,
  trades: z.number().int().nonnegative(),
  maxDdPct: DecimalStringSchema,
  uptimeS: z.number().int().nonnegative(),
})

export const StatusEventSchema = z.object({
  type: z.literal('status'),
  running: z.boolean(),
  mode: ModeSchema,
  halted: z.boolean(),
  haltReason: z.string().optional(),
})

export const LogEventSchema = z.object({
  type: z.literal('log'),
  level: z.enum(['info', 'warn', 'error']),
  msg: z.string(),
  ts: z.number().int(),
})

/* ---------------- Probe v3 (cross-pair maker) ---------------- */

/** One of our resting post-only quotes. `edgeBps` = distance from fair value in our favour (null without a fair). */
export const ProbeQuoteSchema = z.object({
  side: OrderSideSchema,
  price: DecimalStringSchema,
  qty: DecimalStringSchema,
  edgeBps: DecimalStringSchema.nullable(),
  state: z.enum(['placing', 'open', 'cancelling']),
})

/** A quoted thin pair: its fair value (from the liquid legs), its top of book, and our quotes on it. */
export const ProbePairSchema = z.object({
  symbol: z.string(),
  quoteAsset: z.string(),
  fair: DecimalStringSchema.nullable(),
  bid: DecimalStringSchema.nullable(),
  ask: DecimalStringSchema.nullable(),
  quotes: z.array(ProbeQuoteSchema),
})

/** Throttled live state of the probe (~4 Hz). */
export const ProbeSnapshotEventSchema = z.object({
  type: z.literal('probe'),
  seq: z.number().int().nonnegative(),
  ts: z.number().int(),
  mode: ModeSchema,
  /** False once a stop has been requested (the bot is cleaning up or finished). */
  running: z.boolean(),
  stopReason: z.string().nullable(),
  startedAt: z.number().int(),
  durationMs: z.number().int().nonnegative(),
  /** 0 = no round-trip target. */
  targetRoundTrips: z.number().int().nonnegative(),
  streams: z.object({ market: z.boolean(), private: z.boolean() }),
  hedge: z.object({ symbol: z.string(), bid: DecimalStringSchema.nullable(), ask: DecimalStringSchema.nullable() }),
  pairs: z.array(ProbePairSchema),
  exposure: z.object({ xrp: DecimalStringSchema, usd: DecimalStringSchema, maxUsd: DecimalStringSchema, blocked: z.boolean() }),
  /** Free balances by asset as last read from the exchange (empty in paper mode). */
  balances: z.record(z.string(), DecimalStringSchema),
  totals: z.object({
    quoteFills: z.number().int().nonnegative(),
    roundTrips: z.number().int().nonnegative(),
    realizedUsd: DecimalStringSchema,
    meanPnlBps: DecimalStringSchema.nullable(),
    meanEdgeAtFillBps: DecimalStringSchema.nullable(),
    meanHedgeSlippageBps: DecimalStringSchema.nullable(),
    hedgeDelayP50Ms: z.number().int().nullable(),
    raceLost: z.number().int().nonnegative(),
    hedgeFailures: z.number().int().nonnegative(),
    rebalances: z.number().int().nonnegative(),
    placements: z.number().int().nonnegative(),
  }),
  verdict: z.string(),
})

/** One hedged round trip (a quote fill and the hedge that flattened it). */
export const RoundTripEventSchema = z.object({
  type: z.literal('roundTrip'),
  ts: z.number().int(),
  symbol: z.string(),
  side: OrderSideSchema,
  usd: DecimalStringSchema,
  pnlUsd: DecimalStringSchema,
  pnlBps: DecimalStringSchema,
  edgeAtFillBps: DecimalStringSchema.nullable(),
  hedgeSlippageBps: DecimalStringSchema.nullable(),
  hedgeDelayMs: z.number().int(),
  raceLost: z.boolean(),
})

/** One of our fills: a quote fill on a thin pair or a hedge fill on the liquid pair. */
export const OwnFillEventSchema = z.object({
  type: z.literal('ownFill'),
  ts: z.number().int(),
  kind: z.enum(['quote', 'hedge']),
  symbol: z.string(),
  side: OrderSideSchema,
  price: DecimalStringSchema,
  qty: DecimalStringSchema,
})

/** Sent once on connect, before live events: recent history so a (re)connected dashboard is not blank. */
export const ProbeHistoryEventSchema = z.object({
  type: z.literal('probeHistory'),
  /** About one point per second: mid of the hedge pair. */
  points: z.array(z.object({ ts: z.number().int(), mid: DecimalStringSchema })),
  roundTrips: z.array(RoundTripEventSchema),
  fills: z.array(OwnFillEventSchema),
  logs: z.array(LogEventSchema),
})

export const ServerEventSchema = z.discriminatedUnion('type', [
  HelloEventSchema,
  SnapshotEventSchema,
  CandleEventSchema,
  OrderEventSchema,
  FillEventSchema,
  StatsEventSchema,
  StatusEventSchema,
  LogEventSchema,
  ProbeSnapshotEventSchema,
  RoundTripEventSchema,
  OwnFillEventSchema,
  ProbeHistoryEventSchema,
])

export type HelloEvent = z.infer<typeof HelloEventSchema>
export type SnapshotEvent = z.infer<typeof SnapshotEventSchema>
export type CandleEvent = z.infer<typeof CandleEventSchema>
export type OrderEvent = z.infer<typeof OrderEventSchema>
export type FillEvent = z.infer<typeof FillEventSchema>
export type StatsEvent = z.infer<typeof StatsEventSchema>
export type StatusEvent = z.infer<typeof StatusEventSchema>
export type LogEvent = z.infer<typeof LogEventSchema>
export type ProbeQuote = z.infer<typeof ProbeQuoteSchema>
export type ProbePair = z.infer<typeof ProbePairSchema>
export type ProbeSnapshotEvent = z.infer<typeof ProbeSnapshotEventSchema>
export type RoundTripEvent = z.infer<typeof RoundTripEventSchema>
export type OwnFillEvent = z.infer<typeof OwnFillEventSchema>
export type ProbeHistoryEvent = z.infer<typeof ProbeHistoryEventSchema>
export type ServerEvent = z.infer<typeof ServerEventSchema>
export type ServerEventType = ServerEvent['type']

/* ---------------- UI → server commands ---------------- */

export const CommandSchema = z.discriminatedUnion('cmd', [
  z.object({ cmd: z.literal('start') }),
  z.object({ cmd: z.literal('stop') }),
  /** Rejected while a position is open, or when switching to live without ALLOW_LIVE=true. */
  z.object({ cmd: z.literal('setMode'), mode: ModeSchema }),
  z.object({ cmd: z.literal('flatten') }),
  /** Clears the watchdog halt latch. */
  z.object({ cmd: z.literal('resume') }),
])
export type Command = z.infer<typeof CommandSchema>

export const CommandResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.string() }),
])
export type CommandResult = z.infer<typeof CommandResultSchema>
