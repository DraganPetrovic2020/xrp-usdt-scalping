/**
 * Dashboard server for maker probe v3 (TOOL — plain numbers in, DecimalString on the wire).
 *
 *   GET  /bot/stream    Server-Sent Events: `hello`, `probeHistory`, the latest `probe`, then live events
 *                       (`probe` ~4 Hz, `roundTrip`, `ownFill`, `log`). Event name = message type.
 *   POST /bot/command   {"cmd":"stop"} with `Authorization: Bearer <BOT_CONTROL_TOKEN>`. Only `stop` is supported:
 *                       starting live trading from a browser is deliberately impossible.
 *
 * Binds to 127.0.0.1 only. Without a token configured, commands are refused (the stream still works). The bot never
 * depends on this server: if it cannot start (port in use), the probe runs without a dashboard.
 */
import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  CommandSchema,
  PROTOCOL_VERSION,
  type CommandResult,
  type LogEvent,
  type OwnFillEvent,
  type ProbeOrderEvent,
  type ProbeSample,
  type ProbeSnapshotEvent,
  type RoundTripEvent,
  type ServerEvent,
} from '@xrp/shared'
import type { DashboardState, RoundTrip } from './maker-probe-v3.js'

/* ================= number → wire conversion ================= */

/** Fixed-decimal DecimalString; never "-0…", never exponent. */
export function ds(x: number, decimals: number): string {
  if (!Number.isFinite(x)) throw new Error(`not a finite number: ${x}`)
  const s = x.toFixed(decimals)
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s
}
export const dsN = (x: number | null | undefined, decimals: number): string | null => (x === null || x === undefined || !Number.isFinite(x) ? null : ds(x, decimals))

export function toProbeEvent(st: DashboardState, seq: number): ProbeSnapshotEvent {
  const px = 5 // XRPUSDT prices have 4 decimals; one more keeps mids exact
  return {
    type: 'probe',
    seq,
    ts: Math.round(st.ts),
    mode: st.live ? 'live' : 'paper',
    running: st.running,
    stopReason: st.stopReason,
    startedAt: Math.round(st.startedAt),
    durationMs: Math.round(st.durationMs),
    targetRoundTrips: st.targetRoundTrips,
    streams: st.streams,
    hedge: { symbol: st.hedge.symbol, bid: dsN(st.hedge.bid, px), ask: dsN(st.hedge.ask, px) },
    pairs: st.pairs.map((p) => ({
      symbol: p.symbol,
      quoteAsset: p.quoteAsset,
      fair: dsN(p.fair, p.priceDecimals + 2),
      bid: dsN(p.bid, p.priceDecimals),
      ask: dsN(p.ask, p.priceDecimals),
      pausedReason: p.pausedReason,
      quotes: p.quotes.map((q) => ({ side: q.side, price: ds(q.price, p.priceDecimals), qty: ds(q.qty, p.qtyDecimals), edgeBps: dsN(q.edgeBps, 2), state: q.state })),
    })),
    exposure: { xrp: ds(st.exposure.xrp, 4), usd: ds(st.exposure.usd, 4), maxUsd: ds(st.exposure.maxUsd, 4), blocked: st.exposure.blocked },
    guard: { bidsOffMs: Math.round(st.guard.bidsOffMs), asksOffMs: Math.round(st.guard.asksOffMs), triggers: st.guard.triggers, leaderTriggers: st.guard.leaderTriggers, momentumOn: st.guard.momentumOn, leaderOn: st.guard.leaderOn },
    outage: { paused: st.outage.paused, forMs: Math.round(st.outage.forMs), count: st.outage.count },
    quiet: st.quiet,
    balances: Object.fromEntries(Object.entries(st.balances).map(([a, v]) => [a, ds(v, 6)])),
    totals: {
      quoteFills: st.totals.quoteFills,
      roundTrips: st.totals.roundTrips,
      realizedUsd: ds(st.totals.realizedUsd, 6),
      meanPnlBps: dsN(st.totals.meanPnlBps, 2),
      meanEdgeAtFillBps: dsN(st.totals.meanEdgeAtFillBps, 2),
      meanHedgeSlippageBps: dsN(st.totals.meanHedgeSlippageBps, 2),
      hedgeDelayP50Ms: st.totals.hedgeDelayP50Ms === null ? null : Math.round(st.totals.hedgeDelayP50Ms),
      raceLost: st.totals.raceLost,
      hedgeFailures: st.totals.hedgeFailures,
      rebalances: st.totals.rebalances,
      placements: st.totals.placements,
      cancels: st.totals.cancels,
    },
    verdict: st.verdict,
  }
}

/** The per-second chart sample carried in the connect history (the dashboard builds the same from live snapshots). */
export function toSample(snap: ProbeSnapshotEvent): ProbeSample {
  const quote = (p: ProbeSnapshotEvent['pairs'][number], side: 'BUY' | 'SELL') => p.quotes.find((q) => q.side === side && q.state === 'open')?.price ?? null
  return {
    ts: snap.ts,
    hedge: { bid: snap.hedge.bid, ask: snap.hedge.ask },
    pairs: snap.pairs.map((p) => ({ symbol: p.symbol, bid: p.bid, ask: p.ask, fair: p.fair, quoteBid: quote(p, 'BUY'), quoteAsk: quote(p, 'SELL') })),
  }
}

export function toRoundTripEvent(r: RoundTrip, ts: number): RoundTripEvent {
  return {
    type: 'roundTrip',
    ts: Math.round(ts),
    symbol: r.symbol,
    side: r.side,
    usd: ds(r.usd, 4),
    pnlUsd: ds(r.pnlUsd, 6),
    pnlBps: ds(r.pnlBps, 2),
    edgeAtFillBps: dsN(r.edgeAtFillBps, 2),
    hedgeSlippageBps: dsN(r.hedgeSlippageBps, 2),
    hedgeDelayMs: Math.round(r.hedgeDelayMs),
    raceLost: r.raceLost,
  }
}

export function toOwnFillEvent(f: { kind: 'quote' | 'hedge'; symbol: string; side: 'BUY' | 'SELL'; price: number; qty: number; ts: number }): OwnFillEvent {
  return { type: 'ownFill', ts: Math.round(f.ts), kind: f.kind, symbol: f.symbol, side: f.side, price: ds(f.price, 8).replace(/\.?0+$/, '') || '0', qty: ds(f.qty, 8).replace(/\.?0+$/, '') || '0' }
}

/* ================= server ================= */

export interface DashboardServerOptions {
  port: number
  /** null = commands disabled. */
  token: string | null
  botVersion: string
  getState: () => DashboardState
  onStop: () => void
  log: (msg: string) => void
  snapshotEveryMs?: number
  historyMinutes?: number
}

const MAX_ROUND_TRIPS = 500
const MAX_FILLS = 500
const MAX_LOGS = 200
const MAX_ORDERS = 500

export class DashboardServer {
  private server: Server | null = null
  private readonly clients = new Set<ServerResponse>()
  private readonly points: { ts: number; mid: string }[] = []
  private readonly samples: ProbeSample[] = []
  private readonly roundTrips: RoundTripEvent[] = []
  private readonly fills: OwnFillEvent[] = []
  private readonly logs: LogEvent[] = []
  private readonly orders: ProbeOrderEvent[] = []
  private seq = 0
  private lastPointAt = 0
  private timer: NodeJS.Timeout | null = null
  private heartbeat: NodeJS.Timeout | null = null

  constructor(private readonly o: DashboardServerOptions) {}

  /** Resolves with the bound port, or rejects (e.g. port in use) — the caller carries on without a dashboard. */
  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => this.handle(req, res))
      server.once('error', reject)
      server.listen(this.o.port, '127.0.0.1', () => {
        this.server = server
        this.timer = setInterval(() => this.tick(), this.o.snapshotEveryMs ?? 250)
        this.heartbeat = setInterval(() => this.clients.forEach((c) => c.write(': keep-alive\n\n')), 15_000)
        resolve((server.address() as AddressInfo).port)
      })
    })
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.tick() // one last snapshot so dashboards see the final state
    for (const c of this.clients) c.end()
    this.clients.clear()
    // Without this, close() waits for every open (keep-alive / streaming) connection — a finished run lingered 78 s.
    this.server?.closeAllConnections()
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()))
  }

  roundTrip(ev: RoundTripEvent): void {
    push(this.roundTrips, ev, MAX_ROUND_TRIPS)
    this.broadcast(ev)
  }

  fill(ev: OwnFillEvent): void {
    push(this.fills, ev, MAX_FILLS)
    this.broadcast(ev)
  }

  order(ev: ProbeOrderEvent): void {
    push(this.orders, ev, MAX_ORDERS)
    this.broadcast(ev)
  }

  logLine(level: LogEvent['level'], msg: string): void {
    const ev: LogEvent = { type: 'log', level, msg, ts: Date.now() }
    push(this.logs, ev, MAX_LOGS)
    this.broadcast(ev)
  }

  private snapshot(): ProbeSnapshotEvent | null {
    try {
      return toProbeEvent(this.o.getState(), this.seq++)
    } catch (err) {
      this.o.log(`dashboard snapshot failed: ${String(err)}`)
      return null
    }
  }

  private tick(): void {
    const snap = this.snapshot()
    if (!snap) return
    if (snap.ts - this.lastPointAt >= 1_000) {
      this.lastPointAt = snap.ts
      const keep = (this.o.historyMinutes ?? 30) * 60
      push(this.samples, toSample(snap), keep)
      if (snap.hedge.bid !== null && snap.hedge.ask !== null) {
        const mid = (Number(snap.hedge.bid) + Number(snap.hedge.ask)) / 2
        push(this.points, { ts: snap.ts, mid: ds(mid, 5) }, keep)
      }
    }
    this.broadcast(snap)
  }

  private broadcast(ev: ServerEvent): void {
    if (!this.clients.size) return
    const frame = sse(ev)
    for (const c of this.clients) c.write(frame)
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/bot/stream') return this.openStream(res)
    if (req.method === 'POST' && url.pathname === '/bot/command') return void this.command(req, res)
    json(res, 404, { ok: false, error: 'not found' })
  }

  private openStream(res: ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    const st = this.snapshot()
    res.write(sse({ type: 'hello', v: PROTOCOL_VERSION, botVersion: this.o.botVersion, mode: st?.mode ?? 'paper', halted: false }))
    res.write(sse({ type: 'probeHistory', points: [...this.points], roundTrips: [...this.roundTrips], fills: [...this.fills], logs: [...this.logs], orders: [...this.orders], samples: [...this.samples] }))
    if (st) res.write(sse(st))
    this.clients.add(res)
    res.on('close', () => this.clients.delete(res))
  }

  private async command(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.o.token) return json(res, 403, fail('commands disabled: set BOT_CONTROL_TOKEN in bot/.env'))
    if (!tokenMatches(req.headers.authorization, this.o.token)) return json(res, 401, fail('unauthorized'))
    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch {
      return json(res, 400, fail('invalid JSON'))
    }
    const cmd = CommandSchema.safeParse(body)
    if (!cmd.success) return json(res, 400, fail('invalid command'))
    if (cmd.data.cmd !== 'stop') return json(res, 400, fail(`'${cmd.data.cmd}' is not supported by this bot (view + stop only)`))
    this.o.log('STOP requested from the dashboard')
    this.o.onStop()
    json(res, 200, { ok: true } satisfies CommandResult)
  }
}

function push<T>(arr: T[], x: T, max: number): void {
  arr.push(x)
  if (arr.length > max) arr.splice(0, arr.length - max)
}

export const sse = (ev: ServerEvent) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`
export const fail = (error: string): CommandResult => ({ ok: false, error })

export function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

export function tokenMatches(header: string | undefined, token: string): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? '')
  if (!m) return false
  const a = Buffer.from(m[1]!)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function readBody(req: IncomingMessage, limit = 4_096): Promise<string> {
  return new Promise((resolve, reject) => {
    let s = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      s += chunk
      if (s.length > limit) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(s))
    req.on('error', reject)
  })
}
