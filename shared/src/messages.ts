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

export const ServerEventSchema = z.discriminatedUnion('type', [
  HelloEventSchema,
  SnapshotEventSchema,
  CandleEventSchema,
  OrderEventSchema,
  FillEventSchema,
  StatsEventSchema,
  StatusEventSchema,
  LogEventSchema,
])

export type HelloEvent = z.infer<typeof HelloEventSchema>
export type SnapshotEvent = z.infer<typeof SnapshotEventSchema>
export type CandleEvent = z.infer<typeof CandleEventSchema>
export type OrderEvent = z.infer<typeof OrderEventSchema>
export type FillEvent = z.infer<typeof FillEventSchema>
export type StatsEvent = z.infer<typeof StatsEventSchema>
export type StatusEvent = z.infer<typeof StatusEventSchema>
export type LogEvent = z.infer<typeof LogEventSchema>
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
