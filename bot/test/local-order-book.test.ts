import { describe, expect, it } from 'vitest'
import { LocalOrderBook, type ResyncInfo } from '../src/exchange/mexc-spot/local-order-book.js'
import type { BookLevel, BookSnapshot, BookUpdate } from '../src/exchange/types.js'
import { dec } from '../src/util/decimal.js'
import type { Logger } from '../src/util/logger.js'

/* ---------------- helpers ---------------- */

const SYM = 'XRPUSDT'
type L = [price: string, qty: string]

const lv = ([p, q]: L): BookLevel => ({ price: dec(p), qty: dec(q) })

function snap(lastUpdateId: number | bigint, bids: L[], asks: L[]): BookSnapshot {
  return { symbol: SYM, lastUpdateId: BigInt(lastUpdateId), bids: bids.map(lv), asks: asks.map(lv) }
}

function upd(from: number | bigint, to: number | bigint, bids: L[] = [], asks: L[] = [], ts = 1_000): BookUpdate {
  return { symbol: SYM, fromVersion: BigInt(from), toVersion: BigInt(to), bids: bids.map(lv), asks: asks.map(lv), ts }
}

const flat = (levels: BookLevel[]) => levels.map((l) => [l.price.toFixed(), l.qty.toFixed()])

function capturingLogger() {
  const warns: { obj: Record<string, unknown>; msg?: string | undefined }[] = []
  const log: Logger = {
    debug() {},
    info() {},
    warn: (obj, msg) => warns.push({ obj: obj as Record<string, unknown>, msg }),
    error() {},
  }
  return { log, warns, stale: () => warns.filter((w) => w.msg?.includes('beyond snapshot depth')) }
}

function makeBook(opts: { now?: () => number } = {}) {
  const cap = capturingLogger()
  const book = new LocalOrderBook({ symbol: SYM, log: cap.log, ...opts })
  const resyncs: ResyncInfo[] = []
  book.onResyncNeeded((i) => resyncs.push(i))
  return { book, resyncs, ...cap }
}

const BIDS: L[] = [
  ['1.0000', '10'],
  ['0.9999', '20'],
  ['0.9998', '30'],
  ['0.9997', '40'],
  ['0.9996', '50'],
]
const ASKS: L[] = [
  ['1.0001', '11'],
  ['1.0002', '21'],
  ['1.0003', '31'],
  ['1.0004', '41'],
  ['1.0005', '51'],
]

/* ---------------- tests ---------------- */

describe('LocalOrderBook — clean sequence', () => {
  it('seeds from a snapshot and applies contiguous diffs', () => {
    const { book, resyncs } = makeBook()
    expect(book.getTopN(5)).toBeNull() // never synced
    expect(book.applySnapshot(snap(100, BIDS, ASKS))).toEqual({ ok: true, bufferedApplied: 0, bufferedDropped: 0 })

    expect(book.applyDiff(upd(101, 101, [['1.0000', '15']]))).toBe('applied')
    expect(book.applyDiff(upd(102, 104, [], [['1.0001', '5']], 2_000))).toBe('applied')

    const top = book.getTopN(2)!
    expect(flat(top.bids)).toEqual([['1', '15'], ['0.9999', '20']])
    expect(flat(top.asks)).toEqual([['1.0001', '5'], ['1.0002', '21']])
    expect(book.getStatus()).toMatchObject({ synced: true, lastUpdateId: 104n, updatesApplied: 2, lastUpdateTs: 2_000, resyncs: 0 })
    expect(resyncs).toEqual([])
  })

  it('inserts new levels in price order on both sides', () => {
    const { book } = makeBook()
    book.applySnapshot(snap(1, BIDS, ASKS))
    book.applyDiff(upd(2, 2, [['0.99985', '7']], [['1.00015', '8']]))
    const top = book.getTopN(3)!
    expect(flat(top.bids)).toEqual([['1', '10'], ['0.9999', '20'], ['0.99985', '7']])
    expect(flat(top.asks)).toEqual([['1.0001', '11'], ['1.00015', '8'], ['1.0002', '21']])
  })

  it('removes a level when qty is 0, and ignores removal of an absent level', () => {
    const { book } = makeBook()
    book.applySnapshot(snap(1, BIDS, ASKS))
    book.applyDiff(upd(2, 2, [['1.0000', '0'], ['0.99991', '0']], [['1.0001', '0.000']]))
    const top = book.getTopN(2)!
    expect(flat(top.bids)).toEqual([['0.9999', '20'], ['0.9998', '30']])
    expect(flat(top.asks)).toEqual([['1.0002', '21'], ['1.0003', '31']])
  })

  it('rejects data for another symbol and inverted version ranges', () => {
    const { book } = makeBook()
    expect(() => book.applySnapshot({ ...snap(1, BIDS, ASKS), symbol: 'BTCUSDT' })).toThrow(/BTCUSDT/)
    book.applySnapshot(snap(1, BIDS, ASKS))
    expect(() => book.applyDiff(upd(5, 4))).toThrow(RangeError)
  })
})

describe('LocalOrderBook — startup sync (MEXC procedure)', () => {
  it('buffers diffs before the snapshot, drops those covered by it, applies the rest', () => {
    const { book, resyncs } = makeBook()
    expect(book.applyDiff(upd(95, 98, [['1.0000', '1']]))).toBe('buffered')
    expect(book.applyDiff(upd(99, 101, [['1.0000', '2']]))).toBe('buffered') // straddles lastUpdateId=100
    expect(book.applyDiff(upd(102, 103, [['1.0000', '3']]))).toBe('buffered')
    expect(book.getStatus().bufferedDiffs).toBe(3)

    expect(book.applySnapshot(snap(100, BIDS, ASKS))).toEqual({ ok: true, bufferedApplied: 2, bufferedDropped: 1 })
    expect(flat(book.getTopN(1)!.bids)).toEqual([['1', '3']])
    // The straddling 99..101 is the expected seeding case, not counted as a steady-state overlap.
    expect(book.getStatus()).toMatchObject({ lastUpdateId: 103n, bufferedDiffs: 0, overlapsApplied: 0 })
    expect(resyncs).toEqual([])
  })

  it('a snapshot exactly one version before the buffer is contiguous and accepted', () => {
    const { book, resyncs } = makeBook()
    book.applyDiff(upd(101, 103, [['1.0000', '4']]))
    expect(book.applySnapshot(snap(100, BIDS, ASKS))).toEqual({ ok: true, bufferedApplied: 1, bufferedDropped: 0 })
    expect(resyncs).toEqual([])
  })

  it('gap at start: snapshot older than the first buffered diff is rejected', () => {
    const { book, resyncs } = makeBook()
    book.applyDiff(upd(200, 205))
    expect(book.applySnapshot(snap(150, BIDS, ASKS))).toEqual({ ok: false, reason: 'snapshot-too-old' })
    expect(book.getStatus().synced).toBe(false)
    expect(book.getTopN(5)).toBeNull()
    expect(resyncs).toEqual([{ reason: 'snapshot-too-old', fromVersion: 200n, toVersion: 205n }])
  })

  it('gap at start: missing versions between snapshot and first remaining diff is rejected', () => {
    const { book, resyncs } = makeBook()
    book.applyDiff(upd(90, 95))
    book.applyDiff(upd(110, 112)) // 96..109 never arrived
    expect(book.applySnapshot(snap(100, BIDS, ASKS))).toEqual({ ok: false, reason: 'gap-after-snapshot' })
    expect(resyncs).toEqual([{ reason: 'gap-after-snapshot', expectedFromVersion: 101n, fromVersion: 110n, toVersion: 112n }])
    expect(book.getStatus().bufferedDiffs).toBe(1) // 110..112 kept for the next snapshot
  })

  it('a rejected snapshot followed by a good one recovers', () => {
    const { book } = makeBook()
    book.applyDiff(upd(200, 205, [['1.0000', '9']]))
    expect(book.applySnapshot(snap(150, BIDS, ASKS)).ok).toBe(false)
    expect(book.applySnapshot(snap(203, BIDS, ASKS))).toEqual({ ok: true, bufferedApplied: 1, bufferedDropped: 0 })
    expect(flat(book.getTopN(1)!.bids)).toEqual([['1', '9']])
  })

  it('a gap inside the buffer during replay keeps the later diffs for the next snapshot', () => {
    const { book, resyncs } = makeBook()
    book.applyDiff(upd(101, 101))
    book.applyDiff(upd(105, 106)) // 102..104 missing
    book.applyDiff(upd(107, 108))
    expect(book.applySnapshot(snap(100, BIDS, ASKS))).toEqual({ ok: false, reason: 'gap-after-snapshot' })
    expect(resyncs.map((r) => r.reason)).toEqual(['gap'])
    expect(book.getStatus()).toMatchObject({ synced: false, bufferedDiffs: 2 })
    expect(book.applySnapshot(snap(106, BIDS, ASKS))).toEqual({ ok: true, bufferedApplied: 1, bufferedDropped: 1 })
    expect(book.getStatus().lastUpdateId).toBe(108n)
  })

  it('bounds the buffer while unsynced, dropping the oldest', () => {
    const book = new LocalOrderBook({ symbol: SYM, maxBufferedDiffs: 3 })
    for (let v = 1; v <= 5; v++) book.applyDiff(upd(v, v))
    expect(book.getStatus().bufferedDiffs).toBe(3)
    expect(book.applySnapshot(snap(1, BIDS, ASKS))).toEqual({ ok: false, reason: 'snapshot-too-old' }) // oldest kept is 3
  })
})

describe('LocalOrderBook — mid-stream gaps and resync', () => {
  it('gap mid-stream invalidates the book, fires once per episode, and recovers on the next snapshot', () => {
    const { book, resyncs } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    book.applyDiff(upd(101, 101))
    expect(book.applyDiff(upd(105, 107, [['1.0000', '99']]))).toBe('gap')
    expect(book.getTopN(5)).toBeNull() // no stale reads while resyncing
    expect(resyncs).toEqual([{ reason: 'gap', expectedFromVersion: 102n, fromVersion: 105n, toVersion: 107n }])

    // More diffs during the episode are buffered and do not re-fire the signal.
    expect(book.applyDiff(upd(108, 108))).toBe('buffered')
    expect(book.applyDiff(upd(109, 110, [], [['1.0001', '1']]))).toBe('buffered')
    expect(resyncs).toHaveLength(1)

    expect(book.applySnapshot(snap(106, BIDS, ASKS))).toEqual({ ok: true, bufferedApplied: 3, bufferedDropped: 0 })
    expect(book.getStatus()).toMatchObject({ synced: true, lastUpdateId: 110n, resyncs: 1 })
    expect(flat(book.getTopN(1)!.bids)).toEqual([['1', '99']]) // 105..107 straddled 106 → applied as overlap
    expect(flat(book.getTopN(1)!.asks)).toEqual([['1.0001', '1']])

    // A later gap starts a new episode and fires again.
    book.applyDiff(upd(120, 120))
    expect(resyncs).toHaveLength(2)
  })
})

describe('LocalOrderBook — duplicates and overlaps', () => {
  it('ignores a duplicate or stale diff entirely', () => {
    const { book } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    book.applyDiff(upd(101, 105, [['1.0000', '5']]))
    expect(book.applyDiff(upd(101, 105, [['1.0000', '777']]))).toBe('duplicate')
    expect(book.applyDiff(upd(90, 100, [['1.0000', '888']]))).toBe('duplicate')
    expect(flat(book.getTopN(1)!.bids)).toEqual([['1', '5']])
    expect(book.getStatus()).toMatchObject({ lastUpdateId: 105n, duplicatesIgnored: 2 })
  })

  it('applies an overlapping diff and advances to its toVersion', () => {
    const { book, resyncs } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    book.applyDiff(upd(101, 105, [['1.0000', '5']]))
    expect(book.applyDiff(upd(103, 108, [['1.0000', '6']]))).toBe('overlap-applied')
    expect(book.getStatus()).toMatchObject({ lastUpdateId: 108n, overlapsApplied: 1 })
    expect(flat(book.getTopN(1)!.bids)).toEqual([['1', '6']])
    expect(resyncs).toEqual([])
  })

  it('rotation handoff: an overlapping aggregated window yields the same book as the contiguous stream', () => {
    // Deterministic pseudo-random diffs over a band of prices, including removals and re-adds.
    let seed = 7
    const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
    const bidPrices = Array.from({ length: 12 }, (_, i) => (1 - i * 0.0001).toFixed(4))
    const askPrices = Array.from({ length: 12 }, (_, i) => (1.0001 + i * 0.0001).toFixed(4))
    const pick = (ps: string[]) => ps[Math.floor(rand() * ps.length)]!
    const qty = () => (rand() < 0.2 ? '0' : (1 + Math.floor(rand() * 500)).toString())

    const BASE = 1_000
    const N = BASE + 40
    const singles: BookUpdate[] = []
    for (let v = BASE + 1; v <= N + 5; v++) {
      const bids: L[] = Array.from({ length: 3 }, () => [pick(bidPrices), qty()] as L)
      const asks: L[] = Array.from({ length: 3 }, () => [pick(askPrices), qty()] as L)
      singles.push(upd(v, v, bids, asks, v))
    }
    const seedBids: L[] = bidPrices.map((p) => [p, '100'])
    const seedAsks: L[] = askPrices.map((p) => [p, '100'])

    // Book A: old connection — contiguous single-version diffs all the way to N+5.
    const a = makeBook()
    a.book.applySnapshot(snap(BASE, seedBids, seedAsks))
    for (const u of singles) expect(a.book.applyDiff(u)).toBe('applied')

    // Book B: same snapshot and diffs up to N, then the new connection's aggregated window N-3..N+5:
    // absolute end-of-window quantities for every level touched in that range (last write wins).
    const b = makeBook()
    b.book.applySnapshot(snap(BASE, seedBids, seedAsks))
    for (const u of singles.filter((u) => u.toVersion <= BigInt(N))) b.book.applyDiff(u)
    const windowed = singles.filter((u) => u.fromVersion >= BigInt(N - 3))
    const merge = (side: 'bids' | 'asks') => {
      const m = new Map<string, string>()
      for (const u of windowed) for (const l of u[side]) m.set(l.price.toFixed(), l.qty.toFixed())
      return [...m.entries()] as L[]
    }
    expect(b.book.applyDiff(upd(N - 3, N + 5, merge('bids'), merge('asks'), N + 5))).toBe('overlap-applied')

    expect(b.book.getStatus().lastUpdateId).toBe(BigInt(N + 5))
    expect(b.book.getStatus().lastUpdateId).toBe(a.book.getStatus().lastUpdateId)
    const ta = a.book.getTopN(50)!
    const tb = b.book.getTopN(50)!
    expect(flat(tb.bids)).toEqual(flat(ta.bids))
    expect(flat(tb.asks)).toEqual(flat(ta.asks))
    expect(ta.bids.length + ta.asks.length).toBeGreaterThan(10) // non-trivial book
    expect(b.resyncs).toEqual([])
  })
})

describe('LocalOrderBook — crossed-book invariant', () => {
  it('a valid-looking bid at an existing ask price fires resync with reason crossed-book', () => {
    const { book, resyncs } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    // Ask 1.0001 exists; a bid at 1.0001 crosses the book.
    expect(book.applyDiff(upd(101, 101, [['1.0001', '5']]))).toBe('crossed')
    expect(resyncs).toEqual([{ reason: 'crossed-book', fromVersion: 101n, toVersion: 101n }])
    expect(book.getStatus().synced).toBe(false)
    expect(book.getTopN(5)).toBeNull()
  })

  it('an ask through the best bid also trips the check', () => {
    const { book, resyncs } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    expect(book.applyDiff(upd(101, 101, [], [['0.9999', '5']]))).toBe('crossed')
    expect(resyncs.map((r) => r.reason)).toEqual(['crossed-book'])
  })

  it('a crossed snapshot is rejected', () => {
    const { book, resyncs } = makeBook()
    expect(book.applySnapshot(snap(100, [['1.0002', '1']], ASKS))).toEqual({ ok: false, reason: 'crossed-book' })
    expect(resyncs.map((r) => r.reason)).toEqual(['crossed-book'])
  })
})

describe('LocalOrderBook — trusted depth and staleness warnings', () => {
  it('reports the deepest seeded level per side', () => {
    const { book } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    const d = book.getTrustedDepth()
    expect(d.bid!.toFixed()).toBe('0.9996')
    expect(d.ask!.toFixed()).toBe('1.0005')
    expect(d).toMatchObject({ bidLevels: 5, askLevels: 5 })
    expect(book.getStatus()).toMatchObject({ snapshotBidLevels: 5, snapshotAskLevels: 5 })
  })

  it('a diff writing beyond snapshot depth warns with side, price, depth, event and touch', () => {
    const { book, stale } = makeBook({ now: () => 0 })
    book.applySnapshot(snap(100, BIDS, ASKS))
    book.applyDiff(upd(101, 102, [['0.9990', '3']]))
    expect(stale()).toHaveLength(1)
    expect(stale()[0]!.obj).toEqual({
      symbol: SYM,
      side: 'bid',
      price: '0.999',
      touch: 'diff-write',
      snapshotDepth: { levels: 5, deepestPrice: '0.9996' },
      event: { fromVersion: '101', toVersion: '102' },
      suppressedSinceLastWarning: 0,
    })
  })

  it('getTopN never returns untrusted levels, and a read that runs out warns as read-miss', () => {
    let t = 0
    const { book, stale } = makeBook({ now: () => t })
    book.applySnapshot(snap(100, BIDS, ASKS))
    book.applyDiff(upd(101, 101, [], [['1.0009', '3']])) // beyond deepest ask 1.0005 → diff-write warning
    t = 20_000
    const top = book.getTopN(10)!
    expect(flat(top.asks).map(([p]) => p)).toEqual(['1.0001', '1.0002', '1.0003', '1.0004', '1.0005'])
    expect(stale().map((w) => w.obj.touch)).toEqual(['diff-write', 'read-miss'])
    expect(stale()[1]!.obj).toMatchObject({ side: 'ask', price: '1.0009', touch: 'read-miss', event: { fromVersion: '101', toVersion: '101' } })
  })

  it('a read within the trusted region does not warn', () => {
    const { book, stale } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    book.getTopN(5)
    book.getTopN(50) // fewer levels than asked, but nothing exists beyond the seeded region
    expect(stale()).toEqual([])
  })

  it('rate-limits staleness warnings to one per 10 s and reports the suppressed count', () => {
    let t = 1_000_000
    const { book, stale } = makeBook({ now: () => t })
    book.applySnapshot(snap(100, BIDS, ASKS))
    let v = 100
    const deepWrite = () => book.applyDiff(upd(++v, v, [['0.9000', String(v)]]))

    deepWrite() // t+0 → warns
    t += 3_000
    deepWrite() // suppressed
    t += 6_999
    deepWrite() // t+9.999 s → suppressed
    expect(stale()).toHaveLength(1)
    t += 1
    deepWrite() // t+10 s → warns
    expect(stale()).toHaveLength(2)
    expect(stale()[1]!.obj.suppressedSinceLastWarning).toBe(2)
    expect(stale()[1]!.obj.event).toEqual({ fromVersion: '104', toVersion: '104' })
  })
})

describe('LocalOrderBook — reset', () => {
  it('returns to the fresh state but keeps listeners', () => {
    const { book, resyncs } = makeBook()
    book.applySnapshot(snap(100, BIDS, ASKS))
    book.applyDiff(upd(101, 101))
    book.applyDiff(upd(110, 110)) // gap → resync #1
    book.reset()
    expect(book.getStatus()).toEqual({
      synced: false,
      lastUpdateId: null,
      deepestBid: null,
      deepestAsk: null,
      snapshotBidLevels: 0,
      snapshotAskLevels: 0,
      updatesApplied: 0,
      overlapsApplied: 0,
      duplicatesIgnored: 0,
      resyncs: 0,
      bufferedDiffs: 0,
      lastUpdateTs: null,
    })
    expect(book.getTopN(5)).toBeNull()

    // Usable as a fresh standby; the listener is still attached.
    expect(book.applySnapshot(snap(500, BIDS, ASKS)).ok).toBe(true)
    book.applyDiff(upd(600, 600))
    expect(resyncs).toHaveLength(2)
  })
})
