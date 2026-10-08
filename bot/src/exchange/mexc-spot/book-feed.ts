/**
 * MexcBookFeed: wires MexcWsClient + MexcRestClient to per-connection LocalOrderBooks and exposes
 * ONE logical order book to consumers.
 *
 * Ownership (design option C):
 *   - one BookSlot (LocalOrderBook + snapshot loop) per ws connection, keyed by connId;
 *   - pushes are routed by meta.connId, never by role, so a standby book is built only from
 *     its own stream;
 *   - `currentConnId` points at the slot that serves reads; it moves on rotation/failover/reconnect;
 *   - a slot dies with its connection (lifecycle 'closed' → dispose). Books are never reused.
 *
 * Consumers never hold a LocalOrderBook. They use onUpdate / onAvailability / onSwitch and
 * getTopN / getStatus, which always refer to the current slot. A switch is one synchronous
 * pointer move, so no reader can observe half of each book.
 *
 * Availability: true only while the current slot's book is synced. Anything else is reported as
 * unavailable (with a reason) rather than serving stale data. During rotation the OLD book stays
 * current and available until the standby is synced and caught up; only then does the feed call
 * wsClient.completeRotation(). If the client's handoff timeout promotes an unsynced standby,
 * the feed reports unavailable until that book syncs.
 */
import type { ConnState } from '@xrp/shared'
import type { BookLevel, BookUpdate, Unsubscribe } from '../types.js'
import { backoffDelay } from '../../util/backoff.js'
import { noopLogger, type Logger } from '../../util/logger.js'
import { LocalOrderBook, type BookStatus, type ResyncInfo, type TopOfBook } from './local-order-book.js'
import type { DecodedPush } from './proto/decode.js'
import type { MexcRestClient } from './rest-client.js'
import type { ActivationKind, ConnLifecycleEvent, MexcWsClient, PushMeta } from './ws-client.js'

/* ---------------- BookSlot ---------------- */

export type SlotState =
  | 'awaiting-first-diff' // slot created; no snapshot requested yet (MEXC: buffer before fetching)
  | 'fetching' //          exactly one snapshot request in flight
  | 'backoff' //           last attempt failed or snapshot was rejected; retry timer pending
  | 'synced' //            book synced; serves reads if this slot is current
  | 'unavailable' //       ≥ N consecutive failures; still retrying at the backoff cap, never serves

export interface BookSlot {
  readonly connId: number
  /** Unique per slot; captured by each snapshot request and checked when it resolves. */
  readonly epoch: number
  readonly book: LocalOrderBook
  readonly createdAt: number
  state: SlotState
  /** Set by dispose(); every pending callback for this slot becomes a no-op. */
  retired: boolean
  /** toVersion of the first diff received; null until then. Drives the snapshot trigger. */
  firstDiffToVersion: bigint | null
  fetch: {
    inFlight: boolean
    /** REST rejections + rejected snapshots since the book last seeded. */
    consecutiveFailures: number
    /** Pending fetch timer: the initial snapshot trigger delay, or a backoff retry. */
    retryTimer: ReturnType<typeof setTimeout> | null
    lastError?: string
  }
  /** Idempotent. Marks retired, unsubscribes from the book, clears retryTimer. Leaves the book alone. */
  dispose(): void
}

export function createBookSlot(args: {
  connId: number
  epoch: number
  book: LocalOrderBook
  createdAt: number
  onResyncNeeded: (slot: BookSlot, info: ResyncInfo) => void
}): BookSlot {
  let unsubscribe: Unsubscribe | null = null
  const slot: BookSlot = {
    connId: args.connId,
    epoch: args.epoch,
    book: args.book,
    createdAt: args.createdAt,
    state: 'awaiting-first-diff',
    retired: false,
    firstDiffToVersion: null,
    fetch: { inFlight: false, consecutiveFailures: 0, retryTimer: null },
    dispose() {
      if (slot.retired) return
      slot.retired = true
      unsubscribe?.()
      unsubscribe = null
      if (slot.fetch.retryTimer !== null) clearTimeout(slot.fetch.retryTimer)
      slot.fetch.retryTimer = null
      // The book itself is untouched; it is garbage-collected with the slot.
    },
  }
  unsubscribe = args.book.onResyncNeeded((info) => args.onResyncNeeded(slot, info))
  return slot
}

/* ---------------- Feed ---------------- */

export type FeedWsClient = Pick<MexcWsClient, 'start' | 'stop' | 'onPush' | 'onConnLifecycle' | 'completeRotation' | 'connState' | 'awaitsRotationHandoff'>
export type FeedRestClient = Pick<MexcRestClient, 'getDepthSnapshot'>

export interface UpdateMeta {
  version: bigint
  /** Exchange sendTime of the last applied diff, epoch ms. */
  ts: number
  connId: number
}

export interface SwitchInfo {
  fromConnId: number
  toConnId: number
  /** Last version of the outgoing book (null if it never synced). */
  fromVersion: bigint | null
  /** Version of the incoming book at the switch (null if not yet synced). */
  toVersion: bigint | null
  reason: ActivationKind
}

export interface FeedSlotStatus {
  connId: number
  current: boolean
  standby: boolean
  state: SlotState
  consecutiveFailures: number
  lastError?: string
  book: BookStatus
}

export interface FeedStatus {
  available: boolean
  unavailableReason: string | null
  /** Sync state of the CURRENT slot (mirrors slots[current].state); null when there is no current slot. */
  sync: SlotState | null
  connState: ConnState
  currentConnId: number | null
  standbyConnId: number | null
  switches: number
  divergences: number
  slots: FeedSlotStatus[]
}

export interface MexcBookFeedOptions {
  symbol: string
  wsClient: FeedWsClient
  restClient: FeedRestClient
  log?: Logger
  /** REST depth snapshot size. Default 5000 (MEXC max). */
  snapshotLimit?: number
  feedBackoffBaseMs?: number
  feedBackoffMaxMs?: number
  feedUnavailableAfterFailures?: number
  /** Levels compared at rotation handoff. Default 20. */
  divergenceTopN?: number
  /** Levels per side passed to onUpdate. Default 20. */
  topN?: number
  /** Max wait after the first diff before requesting a snapshot. Default 100 ms. */
  snapshotTriggerDelayMs?: number
  random?: () => number
}

export class MexcBookFeed {
  private readonly symbol: string
  private readonly ws: FeedWsClient
  private readonly rest: FeedRestClient
  private readonly log: Logger
  private readonly snapshotLimit: number
  private readonly backoffBaseMs: number
  private readonly backoffMaxMs: number
  private readonly unavailableAfter: number
  private readonly divergenceTopN: number
  private readonly topN: number
  private readonly triggerDelayMs: number
  private readonly random: () => number

  private readonly slots = new Map<number, BookSlot>()
  private currentConnId: number | null = null
  private standbyConnId: number | null = null
  private nextEpoch = 1
  private available = false
  private unavailableReason: string | null = 'not started'
  /** Last version of each recently retired slot, for onSwitch after a reconnect. */
  private readonly retiredVersions = new Map<number, bigint | null>()
  private switches = 0
  private divergences = 0
  private started = false
  private unsubs: Unsubscribe[] = []
  /** Slots already warned about pushes without sendTime (once per slot). */
  private readonly warnedNoSendTime = new WeakSet<BookSlot>()

  private readonly updateListeners = new Set<(top: TopOfBook, meta: UpdateMeta) => void>()
  private readonly availabilityListeners = new Set<(available: boolean, reason: string) => void>()
  private readonly switchListeners = new Set<(info: SwitchInfo) => void>()

  constructor(opts: MexcBookFeedOptions) {
    if (!opts.wsClient.awaitsRotationHandoff) {
      throw new Error('MexcBookFeed requires a MexcWsClient created with awaitRotationHandoff: true')
    }
    this.symbol = opts.symbol
    this.ws = opts.wsClient
    this.rest = opts.restClient
    this.log = opts.log ?? noopLogger
    this.snapshotLimit = opts.snapshotLimit ?? 5_000
    this.backoffBaseMs = opts.feedBackoffBaseMs ?? 1_000
    this.backoffMaxMs = opts.feedBackoffMaxMs ?? 30_000
    this.unavailableAfter = opts.feedUnavailableAfterFailures ?? 3
    this.divergenceTopN = opts.divergenceTopN ?? 20
    this.topN = opts.topN ?? 20
    this.triggerDelayMs = opts.snapshotTriggerDelayMs ?? 100
    this.random = opts.random ?? Math.random
  }

  /* ---------------- public API ---------------- */

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.unavailableReason = 'connecting'
    this.unsubs = [
      this.ws.onPush((p, meta) => this.handlePush(p, meta)),
      this.ws.onConnLifecycle((e) => this.handleLifecycle(e)),
    ]
    this.ws.start()
  }

  async stop(): Promise<void> {
    if (!this.started) return
    this.started = false
    // Announce first, so consumers see 'stopped' rather than the 'connection closed' that follows.
    this.setAvailability(false, 'stopped')
    this.ws.stop() // emits 'closed' for every connection → slots disposed
    for (const slot of this.slots.values()) slot.dispose()
    this.slots.clear()
    for (const u of this.unsubs) u()
    this.unsubs = []
    this.currentConnId = this.standbyConnId = null
  }

  /**
   * Fires after each diff applied to the CURRENT book, with its top `topN` levels.
   *
   * Suppression window: onUpdate does not fire between applySnapshot success and the first diff
   * application. During this window, getTopN may return valid data, but no onUpdate callback
   * fires (there is no exchange timestamp to report yet). Consumers that need to be notified of
   * the very first post-sync state should use onAvailability(true) or getTopN() directly.
   * A gap in onUpdate calls is therefore NOT a staleness signal; staleness is reported only via
   * onAvailability(false, reason).
   */
  onUpdate(cb: (top: TopOfBook, meta: UpdateMeta) => void): Unsubscribe {
    this.updateListeners.add(cb)
    return () => this.updateListeners.delete(cb)
  }

  onAvailability(cb: (available: boolean, reason: string) => void): Unsubscribe {
    this.availabilityListeners.add(cb)
    return () => this.availabilityListeners.delete(cb)
  }

  onSwitch(cb: (info: SwitchInfo) => void): Unsubscribe {
    this.switchListeners.add(cb)
    return () => this.switchListeners.delete(cb)
  }

  /** Top n levels of the current book, or null when unavailable. Never stale. */
  getTopN(n: number): TopOfBook | null {
    const slot = this.currentSlot()
    if (!slot || slot.state !== 'synced') return null
    return slot.book.getTopN(n)
  }

  getStatus(): FeedStatus {
    return {
      available: this.available,
      unavailableReason: this.available ? null : this.unavailableReason,
      sync: this.currentSlot()?.state ?? null,
      connState: this.ws.connState,
      currentConnId: this.currentConnId,
      standbyConnId: this.standbyConnId,
      switches: this.switches,
      divergences: this.divergences,
      slots: [...this.slots.values()].map((s) => ({
        connId: s.connId,
        current: s.connId === this.currentConnId,
        standby: s.connId === this.standbyConnId,
        state: s.state,
        consecutiveFailures: s.fetch.consecutiveFailures,
        ...(s.fetch.lastError !== undefined ? { lastError: s.fetch.lastError } : {}),
        book: s.book.getStatus(),
      })),
    }
  }

  /* ---------------- pushes ---------------- */

  private handlePush(push: DecodedPush, meta: PushMeta): void {
    if (push.body.kind !== 'aggreDepth') return
    const slot = this.slots.get(meta.connId) ?? this.createSlot(meta.connId)

    if (push.sendTime === undefined && !this.warnedNoSendTime.has(slot)) {
      this.warnedNoSendTime.add(slot)
      this.log.warn({ connId: meta.connId, channel: push.channel }, 'depth push without sendTime; using local receive time')
    }
    const u: BookUpdate = {
      symbol: push.symbol ?? this.symbol,
      bids: push.body.bids,
      asks: push.body.asks,
      fromVersion: push.body.fromVersion,
      toVersion: push.body.toVersion,
      ts: push.sendTime ?? meta.recvTs,
    }
    const result = slot.book.applyDiff(u)
    if (slot.retired) return // a resync listener can't retire a slot, but stay defensive

    if (slot.state === 'awaiting-first-diff') this.maybeTriggerInitialSnapshot(slot, u)

    if ((result === 'applied' || result === 'overlap-applied') && slot.state === 'synced') {
      if (slot.connId === this.currentConnId) this.emitUpdate(slot)
      else if (slot.connId === this.standbyConnId) this.maybeCompleteRotation()
    }
  }

  /**
   * Snapshot trigger for a fresh slot: whichever comes first of
   *   (a) a diff whose fromVersion is past the first diff's toVersion, or
   *   (b) snapshotTriggerDelayMs (100 ms) after the first diff.
   *
   * Why both: MEXC's procedure only requires that buffering has started before the snapshot is
   * requested, and the book rejects a snapshot that does not line up with the buffer
   * ('snapshot-too-old' / 'gap-after-snapshot') and we retry, so correctness never depends on
   * this timing. What the timing buys is a first-try success: (a) proves the stream is flowing
   * and gives the snapshot a diff on either side of it to straddle; (b) bounds the wait on a
   * quiet book, where (a) alone could stall startup indefinitely. At 100 ms aggregation both
   * typically fire within one push interval, so neither adds meaningful latency.
   */
  private maybeTriggerInitialSnapshot(slot: BookSlot, u: BookUpdate): void {
    if (slot.firstDiffToVersion === null) {
      slot.firstDiffToVersion = u.toVersion
      slot.fetch.retryTimer = setTimeout(() => {
        slot.fetch.retryTimer = null
        this.triggerFetch(slot, 'first diff + delay')
      }, this.triggerDelayMs)
    } else if (u.fromVersion > slot.firstDiffToVersion) {
      this.triggerFetch(slot, 'second diff')
    }
  }

  /* ---------------- snapshot loop ---------------- */

  private createSlot(connId: number): BookSlot {
    const slot = createBookSlot({
      connId,
      epoch: this.nextEpoch++,
      book: new LocalOrderBook({ symbol: this.symbol, log: this.log }),
      createdAt: Date.now(),
      onResyncNeeded: (s, info) => this.handleResync(s, info),
    })
    this.slots.set(connId, slot)
    this.log.debug({ connId, epoch: slot.epoch }, 'book slot created')
    return slot
  }

  private triggerFetch(slot: BookSlot, why: string): void {
    if (slot.retired || slot.fetch.inFlight) return
    if (slot.fetch.retryTimer !== null) {
      clearTimeout(slot.fetch.retryTimer)
      slot.fetch.retryTimer = null
    }
    if (slot.state !== 'unavailable') slot.state = 'fetching' // 'unavailable' is sticky until success
    slot.fetch.inFlight = true
    const epoch = slot.epoch
    this.log.debug({ connId: slot.connId, why, attempt: slot.fetch.consecutiveFailures + 1 }, 'requesting depth snapshot')
    this.rest.getDepthSnapshot(this.symbol, this.snapshotLimit).then(
      (snap) => {
        if (this.isStale(slot, epoch)) return this.dropLate(slot, epoch, 'snapshot')
        // inFlight stays true while applying, so a resync fired by a rejection is not double-handled.
        const res = slot.book.applySnapshot(snap)
        slot.fetch.inFlight = false
        if (res.ok) this.handleSynced(slot)
        else this.handleFetchFailure(slot, `snapshot rejected: ${res.reason}`)
      },
      (err: unknown) => {
        if (this.isStale(slot, epoch)) return this.dropLate(slot, epoch, 'error')
        slot.fetch.inFlight = false
        this.handleFetchFailure(slot, err instanceof Error ? err.message : String(err))
      },
    )
  }

  private isStale(slot: BookSlot, epoch: number): boolean {
    return slot.retired || this.slots.get(slot.connId) !== slot || slot.epoch !== epoch
  }

  private dropLate(slot: BookSlot, epoch: number, what: string): void {
    this.log.debug({ connId: slot.connId, epoch, what }, 'late snapshot response for a retired slot; dropped')
  }

  private handleSynced(slot: BookSlot): void {
    slot.state = 'synced'
    slot.fetch.consecutiveFailures = 0
    delete slot.fetch.lastError
    const st = slot.book.getStatus()
    this.log.info({ connId: slot.connId, version: String(st.lastUpdateId), current: slot.connId === this.currentConnId }, 'book slot synced')
    if (slot.connId === this.currentConnId) {
      this.setAvailability(true, 'order book synced')
      this.emitUpdate(slot)
    } else if (slot.connId === this.standbyConnId) {
      this.maybeCompleteRotation()
    }
  }

  private handleFetchFailure(slot: BookSlot, reason: string): void {
    slot.fetch.consecutiveFailures++
    slot.fetch.lastError = reason
    const failures = slot.fetch.consecutiveFailures
    const delay = backoffDelay(failures - 1, this.backoffBaseMs, this.backoffMaxMs, 0.2, this.random)

    if (failures >= this.unavailableAfter) {
      const escalated = slot.state !== 'unavailable'
      slot.state = 'unavailable'
      if (escalated && slot.connId === this.currentConnId) {
        this.setAvailability(false, `order book unavailable: ${failures} consecutive snapshot failures (${reason})`, true)
      }
    } else {
      slot.state = 'backoff'
    }
    this.log.warn({ connId: slot.connId, failures, state: slot.state, retryInMs: delay, reason }, 'depth snapshot failed')
    slot.fetch.retryTimer = setTimeout(() => {
      slot.fetch.retryTimer = null
      this.triggerFetch(slot, 'backoff retry')
    }, delay)
  }

  private handleResync(slot: BookSlot, info: ResyncInfo): void {
    if (slot.retired) return
    if (slot.state === 'synced') {
      slot.state = 'fetching'
      if (slot.connId === this.currentConnId) this.setAvailability(false, `order book resync: ${info.reason}`)
    }
    // A fetch in flight or a pending backoff timer already covers this episode.
    if (slot.fetch.inFlight || slot.fetch.retryTimer !== null) return
    this.triggerFetch(slot, `resync: ${info.reason}`)
  }

  /* ---------------- rotation ---------------- */

  /** Promote the standby once it is synced and has caught up with the current book. */
  private maybeCompleteRotation(): void {
    if (this.ws.connState !== 'rotating' || this.standbyConnId === null) return
    const standby = this.slots.get(this.standbyConnId)
    if (!standby || standby.state !== 'synced') return
    const current = this.currentSlot()
    const sv = standby.book.getStatus().lastUpdateId
    const cv = current?.state === 'synced' ? current.book.getStatus().lastUpdateId : null
    if (sv === null) return
    if (cv !== null && sv < cv) return // wait one push for the standby to catch up (no version regression)
    if (cv !== null && sv === cv && current) this.checkDivergence(current, standby, cv)
    this.ws.completeRotation() // → lifecycle 'active'(standby) then 'closed'(old), handled synchronously
  }

  private checkDivergence(current: BookSlot, standby: BookSlot, version: bigint): void {
    const n = this.divergenceTopN
    const a = current.book.getTopN(n)
    const b = standby.book.getTopN(n)
    if (!a || !b) return
    const fmt = (ls: BookLevel[]) => ls.map((l) => [l.price.toFixed(), l.qty.toFixed()] as const)
    const A = { bids: fmt(a.bids), asks: fmt(a.asks) }
    const B = { bids: fmt(b.bids), asks: fmt(b.asks) }
    const firstDiff = (x: (readonly [string, string])[], y: (readonly [string, string])[]) => {
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const l = x[i]
        const r = y[i]
        if (l?.[0] !== r?.[0] || l?.[1] !== r?.[1]) return { index: i, current: l ?? null, standby: r ?? null }
      }
      return null
    }
    const bidDiff = firstDiff(A.bids, B.bids)
    const askDiff = firstDiff(A.asks, B.asks)
    if (!bidDiff && !askDiff) return
    this.divergences++
    this.log.error(
      {
        symbol: this.symbol,
        topN: n,
        current: { connId: current.connId, version: String(version), top: A },
        standby: { connId: standby.connId, version: String(standby.book.getStatus().lastUpdateId), top: B },
        firstDifference: { bids: bidDiff, asks: askDiff },
        action: 'promoting standby anyway (independently seeded from a fresher snapshot)',
      },
      'order book divergence at rotation handoff',
    )
  }

  /* ---------------- connection lifecycle ---------------- */

  private handleLifecycle(e: ConnLifecycleEvent): void {
    switch (e.type) {
      case 'standby':
        this.standbyConnId = e.connId
        return

      case 'active': {
        if (this.standbyConnId === e.connId) this.standbyConnId = null
        this.currentConnId = e.connId
        const incoming = this.slots.get(e.connId)
        const synced = incoming?.state === 'synced'
        if (e.previousConnId !== null) {
          const outgoing = this.slots.get(e.previousConnId)
          const fromVersion = outgoing ? outgoing.book.getStatus().lastUpdateId : (this.retiredVersions.get(e.previousConnId) ?? null)
          this.switches++
          const info: SwitchInfo = {
            fromConnId: e.previousConnId,
            toConnId: e.connId,
            fromVersion,
            toVersion: synced ? incoming.book.getStatus().lastUpdateId : null,
            reason: e.kind,
          }
          this.log.info({ ...info, fromVersion: String(info.fromVersion), toVersion: String(info.toVersion) }, 'book feed switched connection')
          for (const cb of this.switchListeners) this.safe(() => cb(info))
        }
        if (synced) {
          this.setAvailability(true, `switched to conn ${e.connId}`)
          this.emitUpdate(incoming)
        } else {
          this.setAvailability(false, UNSYNCED_REASON[e.kind])
        }
        return
      }

      case 'closed': {
        const slot = this.slots.get(e.connId)
        if (slot) {
          this.retiredVersions.set(e.connId, slot.book.getStatus().lastUpdateId)
          if (this.retiredVersions.size > 8) this.retiredVersions.delete(this.retiredVersions.keys().next().value!)
          slot.dispose()
          this.slots.delete(e.connId)
        }
        if (this.standbyConnId === e.connId) this.standbyConnId = null
        if (this.currentConnId === e.connId) {
          this.currentConnId = null
          this.setAvailability(false, `connection closed: ${e.reason}`)
        }
        return
      }
    }
  }

  /* ---------------- helpers ---------------- */

  private currentSlot(): BookSlot | undefined {
    return this.currentConnId === null ? undefined : this.slots.get(this.currentConnId)
  }

  private emitUpdate(slot: BookSlot): void {
    const st = slot.book.getStatus()
    if (st.lastUpdateId === null || st.lastUpdateTs === null) return // seeded but no diff applied yet
    const top = slot.book.getTopN(this.topN)
    if (!top) return
    const meta: UpdateMeta = { version: st.lastUpdateId, ts: st.lastUpdateTs, connId: slot.connId }
    for (const cb of this.updateListeners) this.safe(() => cb(top, meta))
  }

  /** Emits only on change, unless `force` (escalating an existing 'false' to a new reason). */
  private setAvailability(available: boolean, reason: string, force = false): void {
    if (available === this.available && !force) return
    this.available = available
    this.unavailableReason = available ? null : reason
    this.log.info({ available, reason }, 'book feed availability')
    for (const cb of this.availabilityListeners) this.safe(() => cb(available, reason))
  }

  private safe(fn: () => void): void {
    try {
      fn()
    } catch (err) {
      this.log.error({ err: String(err) }, 'book feed listener threw')
    }
  }
}

const UNSYNCED_REASON: Record<ActivationKind, string> = {
  connect: 'connecting: order book not yet synced',
  rotation: 'rotated to a standby whose order book is not yet synced',
  'rotation-timeout': 'rotation handoff timed out; standby order book not yet synced',
  failover: 'active connection died; standby order book not yet synced',
}
