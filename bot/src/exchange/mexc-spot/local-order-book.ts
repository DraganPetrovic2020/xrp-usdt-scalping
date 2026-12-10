/**
 * Local L2 order book for one symbol, maintained from a REST snapshot plus versioned
 * depth diffs (MEXC "How to Properly Maintain a Local Copy of the Order Book").
 *
 * Isolated logic: no I/O. The caller feeds diffs (applyDiff) and snapshots (applySnapshot),
 * and fetches a new snapshot whenever onResyncNeeded fires.
 *
 * Version rules (versions are exchange sequence numbers, compared exactly as bigint):
 *   unsynced          every diff is buffered (bounded) until a snapshot arrives
 *   applySnapshot     snapshot.lastUpdateId + 1 < first buffered fromVersion → 'snapshot-too-old'
 *                     drop buffered diffs with toVersion ≤ lastUpdateId
 *                     first remaining fromVersion > lastUpdateId + 1       → 'gap-after-snapshot'
 *                     otherwise seed, then apply the remaining buffer in order
 *   synced, diff      toVersion ≤ version                 → duplicate, ignored
 *                     fromVersion == version + 1          → applied (contiguous)
 *                     fromVersion ≤ version < toVersion   → overlap, applied (see below)
 *                     fromVersion > version + 1           → 'gap': book invalidated, diff buffered
 *   after any apply   best bid ≥ best ask                  → 'crossed-book': invalidated
 *
 * Overlaps are applied rather than treated as gaps because depth pushes carry ABSOLUTE
 * level quantities (0 = remove), so re-applying an overlapping window yields the same end
 * state. This occurs at connection rotation, where aggregation windows differ per connection.
 *
 * Staleness: the snapshot only seeds a limited depth (≈1.6k bids / 2k asks observed with
 * limit=5000). Levels beyond the deepest seeded price per side are untrustworthy: unseen
 * levels there may exist. getTopN never returns them, and touching that region (a diff
 * writing there, or a read that runs out of trusted levels) logs a rate-limited warning.
 */
import type { BookLevel, BookSnapshot, BookUpdate } from '../types.js'
import type { Dec } from '../../util/decimal.js'
import { noopLogger, type Logger } from '../../util/logger.js'

export type BookSide = 'bid' | 'ask'

export type ResyncReason = 'gap' | 'snapshot-too-old' | 'gap-after-snapshot' | 'crossed-book'

export interface ResyncInfo {
  reason: ResyncReason
  /** Version the book expected next (lastUpdateId + 1 or version + 1), when applicable. */
  expectedFromVersion?: bigint
  /** The diff that revealed the problem, when applicable. */
  fromVersion?: bigint
  toVersion?: bigint
}

export type ApplySnapshotResult =
  | { ok: true; bufferedApplied: number; bufferedDropped: number }
  | { ok: false; reason: 'snapshot-too-old' | 'gap-after-snapshot' | 'crossed-book' }

export type ApplyDiffResult = 'applied' | 'overlap-applied' | 'duplicate' | 'buffered' | 'gap' | 'crossed'

export interface BookStatus {
  synced: boolean
  /** Version of the last applied update (or the snapshot's lastUpdateId). Null until first sync. */
  lastUpdateId: bigint | null
  /** Deepest trustworthy price per side (lowest seeded bid / highest seeded ask). */
  deepestBid: Dec | null
  deepestAsk: Dec | null
  snapshotBidLevels: number
  snapshotAskLevels: number
  updatesApplied: number
  overlapsApplied: number
  duplicatesIgnored: number
  resyncs: number
  bufferedDiffs: number
  /** Exchange timestamp (sendTime) of the last applied update, epoch ms. */
  lastUpdateTs: number | null
}

export interface TopOfBook {
  /** Best (highest) first. */
  bids: BookLevel[]
  /** Best (lowest) first. */
  asks: BookLevel[]
}

export interface LocalOrderBookOptions {
  symbol: string
  log?: Logger
  /** Max diffs held while unsynced; oldest are dropped beyond this. Default 10 000. */
  maxBufferedDiffs?: number
  /** Minimum interval between staleness warnings. Default 10 000 ms. */
  stalenessWarnIntervalMs?: number
  /** Injectable clock for the warning rate limit. */
  now?: () => number
}

type Touch = 'diff-write' | 'read-miss'

/** One side of the book: levels kept sorted best-first; binary search by price. */
class SideLevels {
  levels: BookLevel[] = []

  constructor(readonly side: BookSide) {}

  /** Negative if `a` ranks better (closer to the spread) than `b`. */
  private rank(a: Dec, b: Dec): number {
    return this.side === 'bid' ? b.cmp(a) : a.cmp(b)
  }

  private search(price: Dec): { found: boolean; idx: number } {
    let lo = 0
    let hi = this.levels.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const c = this.rank(this.levels[mid]!.price, price)
      if (c === 0) return { found: true, idx: mid }
      if (c < 0) lo = mid + 1
      else hi = mid
    }
    return { found: false, idx: lo }
  }

  set(price: Dec, qty: Dec): void {
    const { found, idx } = this.search(price)
    if (qty.isZero()) {
      if (found) this.levels.splice(idx, 1)
    } else if (found) {
      this.levels[idx] = { price, qty }
    } else {
      this.levels.splice(idx, 0, { price, qty })
    }
  }

  seed(levels: BookLevel[]): void {
    this.levels = levels.filter((l) => !l.qty.isZero()).sort((a, b) => this.rank(a.price, b.price))
    // Collapse duplicate prices (keep the last occurrence), defensively.
    const out: BookLevel[] = []
    for (const l of this.levels) {
      const prev = out[out.length - 1]
      if (prev && prev.price.eq(l.price)) out[out.length - 1] = l
      else out.push(l)
    }
    this.levels = out
  }

  /** True if `price` lies strictly beyond `deepest` (further from the spread). */
  isBeyond(price: Dec, deepest: Dec): boolean {
    return this.rank(price, deepest) > 0
  }

  best(): BookLevel | undefined {
    return this.levels[0]
  }

  clear(): void {
    this.levels = []
  }
}

export class LocalOrderBook {
  readonly symbol: string
  private readonly log: Logger
  private readonly maxBuffered: number
  private readonly warnIntervalMs: number
  private readonly now: () => number

  private readonly bids = new SideLevels('bid')
  private readonly asks = new SideLevels('ask')
  private synced = false
  private version: bigint | null = null
  private buffer: BookUpdate[] = []
  private deepest: { bid: Dec | null; ask: Dec | null } = { bid: null, ask: null }
  private snapshotLevels = { bid: 0, ask: 0 }
  /** Prevents re-firing onResyncNeeded for every diff during one resync episode. */
  private resyncPending = false
  /** True only while applySnapshot replays the first buffered diff. */
  private seedingStraddle = false

  private counters = { updatesApplied: 0, overlapsApplied: 0, duplicatesIgnored: 0, resyncs: 0 }
  private lastUpdateTs: number | null = null

  private lastWarnAt: number | null = null
  private suppressedWarnings = 0

  private readonly resyncListeners = new Set<(info: ResyncInfo) => void>()

  constructor(opts: LocalOrderBookOptions) {
    this.symbol = opts.symbol
    this.log = opts.log ?? noopLogger
    this.maxBuffered = opts.maxBufferedDiffs ?? 10_000
    this.warnIntervalMs = opts.stalenessWarnIntervalMs ?? 10_000
    this.now = opts.now ?? Date.now
  }

  onResyncNeeded(cb: (info: ResyncInfo) => void): () => void {
    this.resyncListeners.add(cb)
    return () => this.resyncListeners.delete(cb)
  }

  /* ---------------- snapshot ---------------- */

  applySnapshot(snap: BookSnapshot): ApplySnapshotResult {
    this.assertSymbol(snap.symbol)
    const first = this.buffer[0]
    // MEXC's docs say "lastUpdateId < first fromVersion → refetch", but lastUpdateId + 1 === fromVersion
    // is exactly contiguous and valid. Too old means there is a hole between snapshot and buffer.
    if (first && snap.lastUpdateId + 1n < first.fromVersion) {
      this.requestResync({ reason: 'snapshot-too-old', fromVersion: first.fromVersion, toVersion: first.toVersion }, true)
      return { ok: false, reason: 'snapshot-too-old' }
    }

    const before = this.buffer.length
    const remaining = this.buffer.filter((u) => u.toVersion > snap.lastUpdateId)
    const dropped = before - remaining.length
    const head = remaining[0]
    if (head && head.fromVersion > snap.lastUpdateId + 1n) {
      this.buffer = remaining
      this.requestResync(
        { reason: 'gap-after-snapshot', expectedFromVersion: snap.lastUpdateId + 1n, fromVersion: head.fromVersion, toVersion: head.toVersion },
        true,
      )
      return { ok: false, reason: 'gap-after-snapshot' }
    }

    // Seed.
    this.bids.seed(snap.bids)
    this.asks.seed(snap.asks)
    this.deepest = { bid: this.bids.levels.at(-1)?.price ?? null, ask: this.asks.levels.at(-1)?.price ?? null }
    this.snapshotLevels = { bid: this.bids.levels.length, ask: this.asks.levels.length }
    this.version = snap.lastUpdateId
    this.synced = true
    this.resyncPending = false
    this.buffer = []

    // Replay the buffered diffs. They are contiguous by construction unless the stream itself had
    // a gap while buffering, in which case applyDiff invalidates and requests a resync.
    let applied = 0
    for (let i = 0; i < remaining.length; i++) {
      // The first replayed diff straddling lastUpdateId is the normal seeding case (MEXC step 6),
      // not a steady-state overlap; keep overlapsApplied meaningful as a rotation signal.
      this.seedingStraddle = i === 0
      const r = this.applyDiff(remaining[i]!)
      this.seedingStraddle = false
      if (r === 'applied' || r === 'overlap-applied') applied++
      if (!this.synced) {
        // applyDiff re-buffered the offending diff; keep everything after it for the next snapshot.
        for (const rest of remaining.slice(i + 1)) this.bufferDiff(rest)
        return { ok: false, reason: r === 'crossed' ? 'crossed-book' : 'gap-after-snapshot' }
      }
    }
    if (this.synced && this.isCrossed()) {
      this.invalidate({ reason: 'crossed-book' })
      return { ok: false, reason: 'crossed-book' }
    }
    this.log.info(
      { symbol: this.symbol, lastUpdateId: String(snap.lastUpdateId), bidLevels: this.snapshotLevels.bid, askLevels: this.snapshotLevels.ask, bufferedApplied: applied, bufferedDropped: dropped },
      'order book seeded from snapshot',
    )
    return { ok: true, bufferedApplied: applied, bufferedDropped: dropped }
  }

  /* ---------------- diffs ---------------- */

  applyDiff(u: BookUpdate): ApplyDiffResult {
    this.assertSymbol(u.symbol)
    if (u.toVersion < u.fromVersion) {
      throw new RangeError(`diff toVersion ${u.toVersion} < fromVersion ${u.fromVersion}`)
    }

    if (!this.synced || this.version === null) {
      this.bufferDiff(u)
      return 'buffered'
    }

    const v = this.version
    if (u.toVersion <= v) {
      this.counters.duplicatesIgnored++
      return 'duplicate'
    }
    if (u.fromVersion > v + 1n) {
      this.invalidate({ reason: 'gap', expectedFromVersion: v + 1n, fromVersion: u.fromVersion, toVersion: u.toVersion })
      this.bufferDiff(u)
      return 'gap'
    }

    // ── DELIBERATE DEVIATION FROM MEXC'S DOCS — do not "fix" to strict contiguity. ──
    // MEXC says to reinitialise unless fromVersion === prevToVersion + 1. We also accept an
    // OVERLAPPING diff (fromVersion ≤ v < toVersion) and apply it.
    //
    // Why: during 24 h make-before-break rotation (ws-client, step 7b) the standby connection's
    // 100 ms aggregation windows are not aligned with the old connection's, so the first diff
    // after handoff routinely straddles the version we already hold (e.g. 95..105 when v = 100).
    // Strict contiguity would turn every rotation into a full snapshot resync.
    //
    // Why it is safe: aggregated depth diffs carry ABSOLUTE level quantities (0 = remove), not
    // deltas. Re-applying the already-seen part of a window rewrites those levels to their
    // end-of-window values, so the book after an overlapping diff equals the book after the
    // contiguous sequence it covers. Verified by the "rotation handoff" test.
    const overlap = u.fromVersion <= v
    for (const l of u.bids) this.write(this.bids, l, u)
    for (const l of u.asks) this.write(this.asks, l, u)
    this.version = u.toVersion
    this.lastUpdateTs = u.ts
    this.counters.updatesApplied++
    if (overlap && !this.seedingStraddle) this.counters.overlapsApplied++

    if (this.isCrossed()) {
      this.invalidate({ reason: 'crossed-book', fromVersion: u.fromVersion, toVersion: u.toVersion })
      // Keep the diff: if the next snapshot predates it, it must be re-applied.
      this.bufferDiff(u)
      return 'crossed'
    }
    return overlap ? 'overlap-applied' : 'applied'
  }

  /**
   * TEST-ONLY. Production code never calls this: books are created per connId by the book feed
   * and die with their connection (a reconnect or rotation gets a fresh LocalOrderBook), so no
   * instance is ever reused. Kept so tests can reuse one instance across scenarios.
   *
   * Returns to the freshly-constructed state: empty book, empty buffer, no version, counters and
   * staleness rate-limit cleared. Listeners and options are kept. Does not fire onResyncNeeded.
   */
  reset(): void {
    this.synced = false
    this.version = null
    this.buffer = []
    this.bids.clear()
    this.asks.clear()
    this.deepest = { bid: null, ask: null }
    this.snapshotLevels = { bid: 0, ask: 0 }
    this.resyncPending = false
    this.counters = { updatesApplied: 0, overlapsApplied: 0, duplicatesIgnored: 0, resyncs: 0 }
    this.lastUpdateTs = null
    this.lastWarnAt = null
    this.suppressedWarnings = 0
  }

  /* ---------------- reads ---------------- */

  /**
   * Up to n levels per side, best first, from the trustworthy (snapshot-seeded) region only.
   * Returns null while the book is not synced — never stale data.
   */
  getTopN(n: number): TopOfBook | null {
    if (!this.synced) return null
    return { bids: this.trustedTop(this.bids, n), asks: this.trustedTop(this.asks, n) }
  }

  /** Deepest trustworthy price per side: the lowest seeded bid and highest seeded ask. */
  getTrustedDepth(): { bid: Dec | null; ask: Dec | null; bidLevels: number; askLevels: number } {
    return { bid: this.deepest.bid, ask: this.deepest.ask, bidLevels: this.snapshotLevels.bid, askLevels: this.snapshotLevels.ask }
  }

  getStatus(): BookStatus {
    return {
      synced: this.synced,
      lastUpdateId: this.version,
      deepestBid: this.deepest.bid,
      deepestAsk: this.deepest.ask,
      snapshotBidLevels: this.snapshotLevels.bid,
      snapshotAskLevels: this.snapshotLevels.ask,
      ...this.counters,
      bufferedDiffs: this.buffer.length,
      lastUpdateTs: this.lastUpdateTs,
    }
  }

  /* ---------------- internals ---------------- */

  private write(side: SideLevels, l: BookLevel, u: BookUpdate): void {
    const deepest = this.deepest[side.side]
    if (deepest === null || side.isBeyond(l.price, deepest)) {
      this.warnStale(side.side, l.price, 'diff-write', u.fromVersion, u.toVersion)
    }
    side.set(l.price, l.qty)
  }

  private trustedTop(side: SideLevels, n: number): BookLevel[] {
    const deepest = this.deepest[side.side]
    const out: BookLevel[] = []
    for (const l of side.levels) {
      if (out.length >= n) break
      if (deepest === null || side.isBeyond(l.price, deepest)) break
      out.push(l)
    }
    if (out.length < n && side.levels.length > out.length) {
      // Asked for more than the trusted region holds while untrusted levels exist beyond it.
      const at = side.levels[out.length]!.price
      this.warnStale(side.side, at, 'read-miss', this.version, this.version)
    }
    return out
  }

  private warnStale(side: BookSide, price: Dec, touch: Touch, fromVersion: bigint | null, toVersion: bigint | null): void {
    const t = this.now()
    if (this.lastWarnAt !== null && t - this.lastWarnAt < this.warnIntervalMs) {
      this.suppressedWarnings++
      return
    }
    this.lastWarnAt = t
    const suppressed = this.suppressedWarnings
    this.suppressedWarnings = 0
    this.log.warn(
      {
        symbol: this.symbol,
        side,
        price: price.toFixed(),
        touch,
        snapshotDepth: {
          levels: this.snapshotLevels[side],
          deepestPrice: this.deepest[side]?.toFixed() ?? null,
        },
        event: { fromVersion: fromVersion === null ? null : String(fromVersion), toVersion: toVersion === null ? null : String(toVersion) },
        suppressedSinceLastWarning: suppressed,
      },
      'order book touched a level beyond snapshot depth (untrusted region)',
    )
  }

  private isCrossed(): boolean {
    const b = this.bids.best()
    const a = this.asks.best()
    return b !== undefined && a !== undefined && b.price.gte(a.price)
  }

  private bufferDiff(u: BookUpdate): void {
    this.buffer.push(u)
    if (this.buffer.length > this.maxBuffered) this.buffer.shift()
  }

  /** Drop book contents, mark unsynced, and ask for a snapshot (once per episode). */
  private invalidate(info: ResyncInfo): void {
    this.synced = false
    this.bids.clear()
    this.asks.clear()
    this.deepest = { bid: null, ask: null }
    this.requestResync(info, false)
  }

  /**
   * @param force fire even if a resync is already pending — used when a snapshot the caller just
   *              fetched was rejected, since the caller is waiting on this signal to try again.
   */
  private requestResync(info: ResyncInfo, force: boolean): void {
    if (this.resyncPending && !force) return
    this.resyncPending = true
    this.counters.resyncs++
    this.log.warn(
      {
        symbol: this.symbol,
        reason: info.reason,
        expectedFromVersion: info.expectedFromVersion === undefined ? undefined : String(info.expectedFromVersion),
        fromVersion: info.fromVersion === undefined ? undefined : String(info.fromVersion),
        toVersion: info.toVersion === undefined ? undefined : String(info.toVersion),
      },
      'order book resync needed',
    )
    for (const cb of this.resyncListeners) {
      try {
        cb(info)
      } catch (err) {
        this.log.error({ err: String(err) }, 'onResyncNeeded listener threw')
      }
    }
  }

  private assertSymbol(symbol: string): void {
    if (symbol !== this.symbol) throw new Error(`order book for ${this.symbol} received data for ${symbol}`)
  }
}
