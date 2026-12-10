/**
 * @xrp/shared — wire-level types and the bot ⇄ dashboard protocol, in ONE file on purpose: the package is consumed
 * as TypeScript source by the bot (NodeNext, which needs `.js` import suffixes) and by the Next.js app (Turbopack,
 * which does not map `.js` to `.ts` inside a workspace package). A single module needs no relative imports at all.
 */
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

/** Run bounds for a start command (and the dashboard's fields). */
export const MAX_RUN_HOURS = 7 * 24
export const MAX_ROUND_TRIPS = 10_000

/** The thin pairs the v3 bot can quote. */
export const QuotePairSchema = z.enum(['XRPUSD1', 'XRPUSDC'])
export type QuotePair = z.infer<typeof QuotePairSchema>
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

/* ================= Bot ⇄ dashboard protocol ================= */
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
  /** Why the pair is not quoted right now (e.g. market spread below the minimum). Optional: older bots omit it. */
  pausedReason: z.string().nullable().optional(),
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
  /** `leader` (v3.3): the Binance early-warning price is fresh. Optional: older bots omit it. */
  streams: z.object({ market: z.boolean(), private: z.boolean(), leader: z.boolean().optional() }),
  hedge: z.object({ symbol: z.string(), bid: DecimalStringSchema.nullable(), ask: DecimalStringSchema.nullable() }),
  pairs: z.array(ProbePairSchema),
  exposure: z.object({ xrp: DecimalStringSchema, usd: DecimalStringSchema, maxUsd: DecimalStringSchema, blocked: z.boolean() }),
  /** Momentum guard and early warning. Optional: older bots omit them. */
  guard: z
    .object({
      bidsOffMs: z.number().int().nonnegative(),
      asksOffMs: z.number().int().nonnegative(),
      triggers: z.number().int().nonnegative(),
      /** v3.3 Binance early warnings. Optional: older bots omit it. */
      leaderTriggers: z.number().int().nonnegative().optional(),
      /** The momentum guard switch is on (off by default). Optional: older bots omit it (it was always on). */
      momentumOn: z.boolean().optional(),
      /** The Binance early-warning switch is on (off by default). Optional: older bots omit it (it was always on). */
      leaderOn: z.boolean().optional(),
    })
    .optional(),
  /** Network-outage pause (paused now, for how long, outages so far). Optional: older bots omit it. */
  outage: z.object({ paused: z.boolean(), forMs: z.number().int().nonnegative(), count: z.number().int().nonnegative() }).optional(),
  /** Hourly quiet window (switch on, inside it now, windows so far). Optional: older bots omit it. */
  quiet: z.object({ on: z.boolean(), active: z.boolean(), count: z.number().int().nonnegative() }).optional(),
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
    /** Quotes cancelled so far (edge too thin, too far, stale data, shutdown, …). Optional: older bots omit it. */
    cancels: z.number().int().nonnegative().optional(),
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

/**
 * One action on one of the bot's orders: our post-only quotes on the thin pairs, the MARKET hedges on the liquid pair
 * and the MARKET stablecoin rebalances. `reason` explains it (edge at placement, cancel reason, error, …).
 */
export const ProbeOrderEventSchema = z.object({
  type: z.literal('probeOrder'),
  ts: z.number().int(),
  action: z.enum(['placed', 'cancelled', 'filled', 'rejected', 'failed', 'closed']),
  kind: z.enum(['quote', 'hedge', 'rebalance']),
  symbol: z.string(),
  side: OrderSideSchema,
  orderType: z.enum(['LIMIT_MAKER', 'MARKET']),
  /** Limit price (quotes) or fill price; null for a MARKET order not yet filled. */
  price: DecimalStringSchema.nullable(),
  qty: DecimalStringSchema,
  reason: z.string().nullable(),
  clientOrderId: z.string(),
})

/** One per-second sample of every pair the bot watches, for the dashboard's per-pair charts. */
export const ProbeSampleSchema = z.object({
  ts: z.number().int(),
  hedge: z.object({ bid: DecimalStringSchema.nullable(), ask: DecimalStringSchema.nullable() }),
  pairs: z.array(
    z.object({
      symbol: z.string(),
      bid: DecimalStringSchema.nullable(),
      ask: DecimalStringSchema.nullable(),
      fair: DecimalStringSchema.nullable(),
      /** Our resting buy / sell quote price at that moment (null = none on the book). */
      quoteBid: DecimalStringSchema.nullable(),
      quoteAsk: DecimalStringSchema.nullable(),
    }),
  ),
})

/** Sent once on connect, before live events: recent history so a (re)connected dashboard is not blank. */
export const ProbeHistoryEventSchema = z.object({
  type: z.literal('probeHistory'),
  /** About one point per second: mid of the hedge pair. */
  points: z.array(z.object({ ts: z.number().int(), mid: DecimalStringSchema })),
  roundTrips: z.array(RoundTripEventSchema),
  fills: z.array(OwnFillEventSchema),
  logs: z.array(LogEventSchema),
  /** Optional: older bots do not send order activity. */
  orders: z.array(ProbeOrderEventSchema).optional(),
  /** Optional: per-pair samples (older bots only send `points`). */
  samples: z.array(ProbeSampleSchema).optional(),
})

/* ---------------- Bot service (starts / stops probe runs) ---------------- */

export const ServiceRunSchema = z.object({
  mode: ModeSchema,
  hours: z.number(),
  roundTrips: z.number().int(),
  startedAt: z.number().int(),
  /** null when the run was found already running after a service restart (adopted). */
  pid: z.number().int().nullable(),
  adopted: z.boolean(),
  /** USD per quote (optional: older services omit it). */
  orderUsd: z.number().optional(),
  /** Momentum guard switch (optional: older services omit it). */
  guard: z.boolean().optional(),
  /** Quoted pairs (optional: older services omit it). */
  pairs: z.array(z.string()).optional(),
  /** Binance early-warning switch (optional: older services omit it). */
  earlyWarning: z.boolean().optional(),
  /** Hourly quiet-window switch (optional: older services omit it). */
  quietHourly: z.boolean().optional(),
})

export const ServiceLastRunSchema = z.object({
  mode: ModeSchema,
  startedAt: z.number().int(),
  endedAt: z.number().int(),
  exitCode: z.number().int().nullable(),
  verdict: z.string().nullable(),
  /** Last error output when the run failed. */
  error: z.string().nullable(),
})

/** State of the always-on bot service. Sent on connect and whenever it changes (and every few seconds). */
export const ServiceEventSchema = z.object({
  type: z.literal('service'),
  state: z.enum(['idle', 'starting', 'running', 'stopping']),
  /** ALLOW_LIVE=true in bot/.env: live starts are permitted. */
  allowLive: z.boolean(),
  /** A BOT_CONTROL_TOKEN is configured: start/stop commands are accepted. */
  commandsEnabled: z.boolean(),
  run: ServiceRunSchema.nullable(),
  lastRun: ServiceLastRunSchema.nullable(),
})

/** One coin in the MEXC account. `change`: total now minus total at the baseline (null without one). */
export const HoldingSchema = z.object({
  asset: z.string(),
  free: DecimalStringSchema,
  /** Locked in open orders (the bot's resting quotes). */
  locked: DecimalStringSchema,
  total: DecimalStringSchema,
  /** ≈ USD value of the total (USDT counted as $1; null when no price). */
  usd: DecimalStringSchema.nullable(),
  change: DecimalStringSchema.nullable(),
})

/**
 * What the account holds, read by the bot service every few seconds, with or without a run (read-only). The baseline
 * is the reading taken when the latest run started; `changeUsd` values the coin changes at current prices, so XRP's
 * own price moves are left out.
 */
export const HoldingsEventSchema = z.object({
  type: z.literal('holdings'),
  /** When the balances were read (0 = never). */
  ts: z.number().int(),
  assets: z.array(HoldingSchema),
  totalUsd: DecimalStringSchema.nullable(),
  changeUsd: DecimalStringSchema.nullable(),
  /** When the baseline was read (null = no run started yet). */
  since: z.number().int().nullable(),
  /** Why the latest reading failed (the last good values stay), or why there are no readings. */
  error: z.string().nullable(),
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
  ServiceEventSchema,
  ProbeOrderEventSchema,
  HoldingsEventSchema,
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
export type ProbeOrderEvent = z.infer<typeof ProbeOrderEventSchema>
export type ProbeSample = z.infer<typeof ProbeSampleSchema>
export type ServiceRun = z.infer<typeof ServiceRunSchema>
export type ServiceLastRun = z.infer<typeof ServiceLastRunSchema>
export type ServiceEvent = z.infer<typeof ServiceEventSchema>
export type Holding = z.infer<typeof HoldingSchema>
export type HoldingsEvent = z.infer<typeof HoldingsEventSchema>
export type ServerEvent = z.infer<typeof ServerEventSchema>
export type ServerEventType = ServerEvent['type']

/* ---------------- UI → server commands ---------------- */

export const CommandSchema = z.discriminatedUnion('cmd', [
  /**
   * Start a probe run (bot service only). Live needs ALLOW_LIVE=true in bot/.env. Bounded: ≤ 168 h (7 days), ≤ 10000 round trips
   * (0 = no target, run the full duration).
   */
  z.object({
    cmd: z.literal('start'),
    mode: ModeSchema,
    hours: z.number().positive().max(MAX_RUN_HOURS).optional(),
    roundTrips: z.number().int().min(0).max(MAX_ROUND_TRIPS).optional(),
    /** USD per quote ($1.5-$50; default $2). Size-based limits scale with it; the loss limit does not. */
    orderUsd: z.number().min(1.5).max(50).optional(),
    /** Momentum guard switch (2 bps / 2 s); default off. */
    guard: z.boolean().optional(),
    /** Pairs to quote (default both). */
    pairs: z.array(QuotePairSchema).min(1).optional(),
    /** Binance early-warning switch (2 bps / 200 ms); default off. */
    earlyWarning: z.boolean().optional(),
    /** Hourly quiet window (no quotes HH:59:30-HH:09:00); default off. */
    quietHourly: z.boolean().optional(),
  }),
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
