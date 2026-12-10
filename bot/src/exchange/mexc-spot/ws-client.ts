/**
 * MEXC spot market-data WebSocket transport.
 *
 * Responsibilities (transport only — not wired to the order book):
 *   - connect, subscribe, keep alive with app-level PING/PONG
 *   - reconnect with capped exponential backoff + jitter
 *   - 24 h make-before-break rotation
 *   - emit every received frame to onRaw BEFORE any parsing, then decoded pushes to onPush
 *
 * ConnState machine (emitted via onConnState):
 *
 *   closed ──start()──▶ connecting ──all subs acked──▶ live ◀───────────────┐
 *                          ▲   │                        │ │                  │
 *                          │   └─fail──▶ reconnecting ◀─┘ │ socket closed /  │ standby promoted
 *                          └──backoff────────┘   ▲        │ pong timeout     │ (or standby failed:
 *                                                │        ▼                  │  stay on old conn,
 *                                                │     rotating ─────────────┘  retry after backoff)
 *                                                └─ active died before standby was ready
 *   any ──stop()──▶ closed
 *
 * 'syncing' (in the shared ConnState) is owned by the order-book layer and never emitted here.
 *
 * Frame typing: the WHATWG WebSocket (Node's global) delivers text frames as `string` and
 * binary frames as `ArrayBuffer` (binaryType = 'arraybuffer'). Text = JSON control messages
 * (acks, PONG, errors); binary = protobuf pushes.
 */
import type { ConnState } from '@xrp/shared'
import type { RawFrame, Unsubscribe } from '../types.js'
import { backoffDelay } from '../../util/backoff.js'
import { noopLogger, type Logger } from '../../util/logger.js'
import { decodePush, type DecodedPush } from './proto/decode.js'

/* ---------------- Socket abstraction (WHATWG WebSocket subset) ---------------- */

export interface SocketMessageEvent {
  data: unknown
}
export interface SocketCloseEvent {
  code: number
  reason: string
}

export interface SocketLike {
  binaryType: string
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: SocketMessageEvent) => void) | null
  onclose: ((ev: SocketCloseEvent) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export type SocketFactory = (url: string) => SocketLike

const defaultSocketFactory: SocketFactory = (url) => new WebSocket(url) as unknown as SocketLike

/* ---------------- Public types ---------------- */

export type { Logger }

/** 'standby' only during rotation, for the not-yet-promoted connection. */
export type ConnRole = 'active' | 'standby'

export interface PushMeta {
  connId: number
  role: ConnRole
  recvTs: number
}

/** Why a connection became active. */
export type ActivationKind = 'connect' | 'rotation' | 'rotation-timeout' | 'failover'

/**
 * Connection lifecycle, for consumers that keep per-connection state (the book feed).
 * Ordering guarantees:
 *   - on promotion, 'active' for the new conn is emitted BEFORE 'closed' for the old one,
 *     so a consumer can switch over without an empty interval;
 *   - on loss of the active conn without a ready standby, 'closed' is emitted and a later
 *     'active' (kind 'connect') follows when the reconnect is opened.
 */
export type ConnLifecycleEvent =
  | { type: 'active'; connId: number; previousConnId: number | null; kind: ActivationKind; reason: string }
  | { type: 'standby'; connId: number }
  | { type: 'closed'; connId: number; reason: string }

export interface MexcWsClientOptions {
  url: string
  /** At most 30 per connection (MEXC limit). */
  channels: string[]
  pingIntervalMs: number
  pongTimeoutMs: number
  rotateAfterMs: number
  backoffBaseMs: number
  backoffMaxMs: number
  /** ±fraction applied to each backoff delay. Default 0.2. */
  backoffJitter?: number
  /** Socket must open and every channel must be acked within this window. Default 15 s. */
  handshakeTimeoutMs?: number
  /**
   * false (default): promote the standby as soon as it is subscribed and has delivered a push.
   * true: wait for completeRotation() (the order book resyncs on the standby stream first),
   * falling back to auto-promotion after rotationHandoffTimeoutMs.
   */
  awaitRotationHandoff?: boolean
  /** Default 60 s. */
  rotationHandoffTimeoutMs?: number
  createSocket?: SocketFactory
  /** [0, 1). Injectable for deterministic jitter in tests. */
  random?: () => number
  log?: Logger
}

export const MAX_CHANNELS_PER_CONNECTION = 30

export function mexcSpotChannels(symbol: string, interval: '100ms' | '10ms'): string[] {
  return [`spot@public.aggre.depth.v3.api.pb@${interval}@${symbol}`, `spot@public.aggre.deals.v3.api.pb@${interval}@${symbol}`]
}

export const mexcBookTickerChannel = (symbol: string, interval: '100ms' | '10ms' = '100ms') =>
  `spot@public.aggre.bookTicker.v3.api.pb@${interval}@${symbol}`

export const mexcDealsChannel = (symbol: string, interval: '100ms' | '10ms' = '100ms') =>
  `spot@public.aggre.deals.v3.api.pb@${interval}@${symbol}`

export { backoffDelay }

/* ---------------- Connection ---------------- */

type ConnEnd = 'socket-closed' | 'socket-error' | 'pong-timeout' | 'handshake-timeout' | 'subscribe-rejected'

interface ConnHooks {
  onFrame(conn: Conn, raw: RawFrame): void
  onSubscribed(conn: Conn): void
  onDead(conn: Conn, why: ConnEnd, detail?: string): void
}

/** One socket plus its keepalive and subscription bookkeeping. Owned and orchestrated by MexcWsClient. */
class Conn {
  readonly pendingAcks: Set<string>
  subscribed = false
  /** Set once the first binary push arrives after subscription. */
  streaming = false
  private socket: SocketLike | null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private handshakeTimer: ReturnType<typeof setTimeout> | null
  private ended = false

  constructor(
    readonly id: number,
    private readonly opts: Required<Pick<MexcWsClientOptions, 'url' | 'channels' | 'pingIntervalMs' | 'pongTimeoutMs' | 'handshakeTimeoutMs'>>,
    createSocket: SocketFactory,
    private readonly hooks: ConnHooks,
    private readonly log: Logger,
  ) {
    this.pendingAcks = new Set(opts.channels)
    const s = createSocket(opts.url)
    this.socket = s
    s.binaryType = 'arraybuffer'
    s.onopen = () => this.handleOpen()
    s.onmessage = (ev) => this.handleMessage(ev)
    s.onerror = () => this.end('socket-error')
    s.onclose = (ev) => this.end('socket-closed', `code=${ev.code} reason=${ev.reason}`)
    this.handshakeTimer = setTimeout(() => this.end('handshake-timeout'), opts.handshakeTimeoutMs)
  }

  /** Close deliberately (rotation hand-off, stop()). Does not report onDead. */
  close(reason: string): void {
    if (this.ended) return
    this.ended = true
    this.teardown(1000, reason)
  }

  private handleOpen(): void {
    if (this.ended) return
    this.log.debug({ connId: this.id }, 'ws open')
    for (const ch of this.opts.channels) {
      this.send({ method: 'SUBSCRIPTION', params: [ch] })
    }
    this.pingTimer = setInterval(() => this.ping(), this.opts.pingIntervalMs)
  }

  private handleMessage(ev: SocketMessageEvent): void {
    if (this.ended) return
    const recvTs = Date.now()
    const data = ev.data
    let raw: RawFrame
    if (typeof data === 'string') {
      raw = { connId: this.id, recvTs, source: 'ws', kind: 'text', data }
    } else if (data instanceof ArrayBuffer) {
      raw = { connId: this.id, recvTs, source: 'ws', kind: 'binary', data: new Uint8Array(data) }
    } else if (data instanceof Uint8Array) {
      raw = { connId: this.id, recvTs, source: 'ws', kind: 'binary', data }
    } else {
      this.log.error({ connId: this.id, type: Object.prototype.toString.call(data) }, 'unexpected frame type; is binaryType arraybuffer?')
      return
    }

    // ── RAW FIRST ── exact bytes/text as received, before any parsing (recorder hook).
    this.hooks.onFrame(this, raw)

    if (raw.kind === 'text') this.handleControl(raw.data as string)
  }

  /** Called by the client after a binary push decoded successfully on this connection. */
  markStreaming(channel: string): void {
    this.streaming = true
    // A push on a channel proves the subscription even if its ack format was unrecognized.
    if (this.pendingAcks.delete(channel)) this.checkSubscribed()
  }

  private handleControl(text: string): void {
    let msg: { id?: unknown; code?: unknown; msg?: unknown }
    try {
      msg = JSON.parse(text) as typeof msg
    } catch {
      this.log.warn({ connId: this.id, text: text.slice(0, 200) }, 'non-JSON text frame')
      return
    }
    const body = typeof msg.msg === 'string' ? msg.msg : ''
    if (body === 'PONG') {
      if (this.pongTimer) clearTimeout(this.pongTimer)
      this.pongTimer = null
      return
    }
    if (msg.code !== 0) {
      if (!this.subscribed) return this.end('subscribe-rejected', text.slice(0, 200))
      this.log.warn({ connId: this.id, text: text.slice(0, 200) }, 'error control message')
      return
    }
    // Subscription ack: msg echoes the channel(s); accept comma-joined lists too.
    let matched = false
    for (const ch of body.split(',')) matched = this.pendingAcks.delete(ch.trim()) || matched
    if (matched) this.checkSubscribed()
    else this.log.debug({ connId: this.id, text: text.slice(0, 200) }, 'unmatched control message')
  }

  private checkSubscribed(): void {
    if (this.subscribed || this.pendingAcks.size > 0) return
    this.subscribed = true
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    this.handshakeTimer = null
    this.hooks.onSubscribed(this)
  }

  private ping(): void {
    if (this.ended) return
    this.send({ method: 'PING' })
    if (!this.pongTimer) {
      this.pongTimer = setTimeout(() => this.end('pong-timeout'), this.opts.pongTimeoutMs)
    }
  }

  private send(obj: object): void {
    try {
      this.socket?.send(JSON.stringify(obj))
    } catch (err) {
      this.end('socket-error', String(err))
    }
  }

  private end(why: ConnEnd, detail?: string): void {
    if (this.ended) return
    this.ended = true
    this.teardown(4000, why)
    this.hooks.onDead(this, why, detail)
  }

  private teardown(code: number, reason: string): void {
    if (this.pingTimer) clearInterval(this.pingTimer)
    if (this.pongTimer) clearTimeout(this.pongTimer)
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer)
    this.pingTimer = this.pongTimer = this.handshakeTimer = null
    const s = this.socket
    this.socket = null
    if (!s) return
    s.onopen = s.onmessage = s.onerror = s.onclose = null
    try {
      s.close(code, reason.slice(0, 120))
    } catch {
      // already closed / never opened
    }
  }
}

/* ---------------- Client ---------------- */

export class MexcWsClient {
  private readonly opts: Required<Omit<MexcWsClientOptions, 'log' | 'createSocket' | 'random'>>
  private readonly createSocket: SocketFactory
  private readonly random: () => number
  private readonly log: Logger

  private state: ConnState = 'closed'
  private active: Conn | null = null
  private standby: Conn | null = null
  private nextConnId = 1
  /** Reconnect attempts since the last successful subscription. */
  private attempt = 0
  /** Failed rotation attempts since the last successful rotation. */
  private rotationAttempt = 0
  /** connId of the most recent active connection (kept after it dies, for previousConnId). */
  private lastActiveId: number | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private rotateTimer: ReturnType<typeof setTimeout> | null = null
  private handoffTimer: ReturnType<typeof setTimeout> | null = null
  private running = false

  private readonly rawListeners = new Set<(f: RawFrame, role: ConnRole) => void>()
  private readonly pushListeners = new Set<(p: DecodedPush, meta: PushMeta) => void>()
  private readonly stateListeners = new Set<(s: ConnState, reason?: string) => void>()
  private readonly lifecycleListeners = new Set<(e: ConnLifecycleEvent) => void>()

  constructor(options: MexcWsClientOptions) {
    if (options.channels.length === 0) throw new RangeError('at least one channel required')
    if (options.channels.length > MAX_CHANNELS_PER_CONNECTION) {
      throw new RangeError(`MEXC allows at most ${MAX_CHANNELS_PER_CONNECTION} subscriptions per connection`)
    }
    this.opts = {
      url: options.url,
      channels: [...options.channels],
      pingIntervalMs: options.pingIntervalMs,
      pongTimeoutMs: options.pongTimeoutMs,
      rotateAfterMs: options.rotateAfterMs,
      backoffBaseMs: options.backoffBaseMs,
      backoffMaxMs: options.backoffMaxMs,
      backoffJitter: options.backoffJitter ?? 0.2,
      handshakeTimeoutMs: options.handshakeTimeoutMs ?? 15_000,
      awaitRotationHandoff: options.awaitRotationHandoff ?? false,
      rotationHandoffTimeoutMs: options.rotationHandoffTimeoutMs ?? 60_000,
    }
    this.createSocket = options.createSocket ?? defaultSocketFactory
    this.random = options.random ?? Math.random
    this.log = options.log ?? noopLogger
  }

  get connState(): ConnState {
    return this.state
  }

  /** `role` is the receiving connection's role at the moment the frame arrived. */
  onRaw(cb: (f: RawFrame, role: ConnRole) => void): Unsubscribe {
    this.rawListeners.add(cb)
    return () => this.rawListeners.delete(cb)
  }

  onPush(cb: (p: DecodedPush, meta: PushMeta) => void): Unsubscribe {
    this.pushListeners.add(cb)
    return () => this.pushListeners.delete(cb)
  }

  onConnState(cb: (s: ConnState, reason?: string) => void): Unsubscribe {
    this.stateListeners.add(cb)
    return () => this.stateListeners.delete(cb)
  }

  onConnLifecycle(cb: (e: ConnLifecycleEvent) => void): Unsubscribe {
    this.lifecycleListeners.add(cb)
    return () => this.lifecycleListeners.delete(cb)
  }

  /** True when promotion waits for completeRotation(). Consumers that resync on the standby require it. */
  get awaitsRotationHandoff(): boolean {
    return this.opts.awaitRotationHandoff
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.attempt = 0
    this.connect()
  }

  stop(): void {
    if (!this.running) return
    this.running = false
    this.clearTimers()
    const closing = [this.standby, this.active]
    this.standby = this.active = null
    for (const c of closing) {
      if (!c) continue
      c.close('stop')
      this.emitLifecycle({ type: 'closed', connId: c.id, reason: 'stop()' })
    }
    this.setState('closed', 'stop()')
  }

  /** Promote the standby connection now. Only meaningful while rotating with awaitRotationHandoff. */
  completeRotation(): void {
    if (this.state !== 'rotating' || !this.standby?.subscribed) return
    this.promoteStandby('rotation', 'handoff complete')
  }

  /* ---- orchestration ---- */

  private connect(): void {
    this.setState('connecting')
    this.active = this.newConn()
    this.emitLifecycle({ type: 'active', connId: this.active.id, previousConnId: this.lastActiveId, kind: 'connect', reason: 'connect' })
    this.lastActiveId = this.active.id
  }

  private newConn(): Conn {
    const hooks: ConnHooks = {
      onFrame: (c, raw) => this.handleFrame(c, raw),
      onSubscribed: (c) => this.handleSubscribed(c),
      onDead: (c, why, detail) => this.handleDead(c, why, detail),
    }
    const o = this.opts
    return new Conn(
      this.nextConnId++,
      { url: o.url, channels: o.channels, pingIntervalMs: o.pingIntervalMs, pongTimeoutMs: o.pongTimeoutMs, handshakeTimeoutMs: o.handshakeTimeoutMs },
      this.createSocket,
      hooks,
      this.log,
    )
  }

  private handleFrame(conn: Conn, raw: RawFrame): void {
    // Raw listeners always run first and see every frame, including standby and undecodable ones.
    // Handlers are detached on teardown, so a frame here always comes from the active or standby conn.
    const rawRole: ConnRole = conn === this.standby ? 'standby' : 'active'
    for (const cb of this.rawListeners) safeCall(this.log, () => cb(raw, rawRole))
    if (raw.kind !== 'binary') return

    let push: DecodedPush
    try {
      push = decodePush(raw.data as Uint8Array)
    } catch (err) {
      this.log.warn({ connId: conn.id, err: String(err) }, 'undecodable push frame')
      return
    }
    conn.markStreaming(push.channel)

    const role = conn === this.active ? 'active' : conn === this.standby ? 'standby' : null
    if (!role) return
    const meta: PushMeta = { connId: conn.id, role, recvTs: raw.recvTs }
    for (const cb of this.pushListeners) safeCall(this.log, () => cb(push, meta))

    if (role === 'standby' && !this.opts.awaitRotationHandoff && conn.subscribed) {
      this.promoteStandby('rotation', 'standby streaming')
    }
  }

  private handleSubscribed(conn: Conn): void {
    if (conn === this.active) {
      this.attempt = 0 // reset backoff on successful subscription ack
      this.setState('live', `conn ${conn.id} subscribed`)
      this.scheduleRotation()
    } else if (conn === this.standby) {
      this.log.info({ connId: conn.id }, 'standby subscribed')
      if (this.opts.awaitRotationHandoff) {
        this.handoffTimer = setTimeout(() => this.promoteStandby('rotation-timeout', 'handoff timeout'), this.opts.rotationHandoffTimeoutMs)
      } else if (conn.streaming) {
        this.promoteStandby('rotation', 'standby streaming')
      }
    }
  }

  private handleDead(conn: Conn, why: ConnEnd, detail?: string): void {
    const reason = detail ? `${why} (${detail})` : why
    if (!this.running) return

    if (conn === this.standby) {
      // Rotation attempt failed; the old connection is still serving. Retry rotation after backoff.
      this.log.warn({ connId: conn.id, reason }, 'standby failed; staying on active connection')
      this.standby = null
      this.clearHandoffTimer()
      this.emitLifecycle({ type: 'closed', connId: conn.id, reason })
      this.setState('live', `rotation failed: ${reason}`)
      const delay = backoffDelay(this.rotationAttempt++, this.opts.backoffBaseMs, this.opts.backoffMaxMs, this.opts.backoffJitter, this.random)
      this.rotateTimer = setTimeout(() => this.beginRotation(), delay)
      return
    }

    if (conn !== this.active) return
    this.active = null
    this.clearRotateTimer()

    if (this.standby?.subscribed) {
      // Promote first, then report the dead conn closed: consumers never see "no active".
      this.promoteStandby('failover', `active died: ${reason}`)
      this.emitLifecycle({ type: 'closed', connId: conn.id, reason })
      return
    }
    this.emitLifecycle({ type: 'closed', connId: conn.id, reason })
    const orphan = this.standby
    this.standby = null
    this.clearHandoffTimer()
    if (orphan) {
      orphan.close('active died before standby was ready')
      this.emitLifecycle({ type: 'closed', connId: orphan.id, reason: 'active died before standby was ready' })
    }

    const delay = backoffDelay(this.attempt++, this.opts.backoffBaseMs, this.opts.backoffMaxMs, this.opts.backoffJitter, this.random)
    this.log.warn({ connId: conn.id, reason, delayMs: delay, attempt: this.attempt }, 'connection lost; reconnecting')
    this.setState('reconnecting', reason)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.running) this.connect()
    }, delay)
  }

  private scheduleRotation(): void {
    this.clearRotateTimer()
    this.rotateTimer = setTimeout(() => this.beginRotation(), this.opts.rotateAfterMs)
  }

  private beginRotation(): void {
    this.rotateTimer = null
    if (!this.running || !this.active || this.standby) return
    this.setState('rotating', `conn ${this.active.id} reached rotation age`)
    this.standby = this.newConn()
    this.emitLifecycle({ type: 'standby', connId: this.standby.id })
  }

  private promoteStandby(kind: Exclude<ActivationKind, 'connect'>, reason: string): void {
    const next = this.standby
    if (!next) return
    const old = this.active
    this.clearHandoffTimer()
    this.standby = null
    this.active = next
    this.emitLifecycle({ type: 'active', connId: next.id, previousConnId: this.lastActiveId, kind, reason })
    this.lastActiveId = next.id
    if (old) {
      old.close('rotated')
      this.emitLifecycle({ type: 'closed', connId: old.id, reason: 'rotated' })
    }
    this.attempt = 0
    this.rotationAttempt = 0
    this.setState('live', `rotated to conn ${next.id}: ${reason}`)
    this.scheduleRotation()
  }

  private emitLifecycle(e: ConnLifecycleEvent): void {
    for (const cb of this.lifecycleListeners) safeCall(this.log, () => cb(e))
  }

  private setState(s: ConnState, reason?: string): void {
    if (s === this.state) return
    this.state = s
    this.log.info({ state: s, reason }, 'ws state')
    for (const cb of this.stateListeners) safeCall(this.log, () => cb(s, reason))
  }

  private clearRotateTimer(): void {
    if (this.rotateTimer) clearTimeout(this.rotateTimer)
    this.rotateTimer = null
  }

  private clearHandoffTimer(): void {
    if (this.handoffTimer) clearTimeout(this.handoffTimer)
    this.handoffTimer = null
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.clearRotateTimer()
    this.clearHandoffTimer()
  }
}

/** A throwing listener must not break the transport or starve other listeners. */
function safeCall(log: Logger, fn: () => void): void {
  try {
    fn()
  } catch (err) {
    log.error({ err: String(err) }, 'listener threw')
  }
}
