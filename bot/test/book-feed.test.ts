/**
 * MexcBookFeed tests: the REAL MexcWsClient over fake sockets (so lifecycle ordering is the
 * production ordering), and a fake REST client whose snapshot promises each test settles by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBookSlot, MexcBookFeed, type SwitchInfo, type UpdateMeta } from '../src/exchange/mexc-spot/book-feed.js'
import { LocalOrderBook, type TopOfBook } from '../src/exchange/mexc-spot/local-order-book.js'
import { MexcWsClient } from '../src/exchange/mexc-spot/ws-client.js'
import type { BookSnapshot } from '../src/exchange/types.js'
import { dec } from '../src/util/decimal.js'
import type { Logger } from '../src/util/logger.js'
import { FakeSocket, type FakeServerBehaviour } from './helpers/fake-socket.js'
import { DEALS_CH, DEPTH_CH, dealsFrame, depthFrame, type Lv } from './helpers/mexc-frames.js'

/* ---------------- harness ---------------- */

const ROTATE_MS = 60_000
const HANDOFF_MS = 30_000
const SYM = 'XRPUSDT'

const SNAP_BIDS: Lv[] = [
  ['2.5345', '150'],
  ['2.5344', '10'],
]
const SNAP_ASKS: Lv[] = [
  ['2.5346', '90'],
  ['2.5347', '5'],
]

function snap(lastUpdateId: number, bids: Lv[] = SNAP_BIDS, asks: Lv[] = SNAP_ASKS): BookSnapshot {
  const lv = ([p, q]: Lv) => ({ price: dec(p), qty: dec(q) })
  return { symbol: SYM, lastUpdateId: BigInt(lastUpdateId), bids: bids.map(lv), asks: asks.map(lv) }
}

interface PendingCall {
  resolve(s: BookSnapshot): void
  reject(e: unknown): void
}

class FakeRest {
  readonly calls: PendingCall[] = []
  getDepthSnapshot = (_symbol: string, _limit: number): Promise<BookSnapshot> =>
    new Promise((resolve, reject) => this.calls.push({ resolve, reject }))
  last(): PendingCall {
    return this.calls[this.calls.length - 1]!
  }
}

function capturingLogger() {
  const entries: { level: string; obj: Record<string, unknown>; msg?: string | undefined }[] = []
  const at = (level: string) => (obj: object, msg?: string) => entries.push({ level, obj: obj as Record<string, unknown>, msg })
  const log: Logger = { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') }
  return { log, entries, byLevel: (l: string) => entries.filter((e) => e.level === l) }
}

function setup() {
  const sockets: FakeSocket[] = []
  const behaviour: FakeServerBehaviour = { autoOpen: true, autoAck: true, autoPong: true }
  const ws = new MexcWsClient({
    url: 'wss://example.test/ws',
    channels: [DEPTH_CH, DEALS_CH],
    pingIntervalMs: 20_000,
    pongTimeoutMs: 10_000,
    rotateAfterMs: ROTATE_MS,
    backoffBaseMs: 1_000,
    backoffMaxMs: 30_000,
    awaitRotationHandoff: true,
    rotationHandoffTimeoutMs: HANDOFF_MS,
    random: () => 0.5,
    createSocket: (url) => {
      const s = new FakeSocket(url, behaviour)
      sockets.push(s)
      return s
    },
  })
  const rest = new FakeRest()
  const cap = capturingLogger()
  const feed = new MexcBookFeed({ symbol: SYM, wsClient: ws, restClient: rest, log: cap.log, random: () => 0.5 })
  const avail: [boolean, string][] = []
  const updates: { top: TopOfBook; meta: UpdateMeta }[] = []
  const switches: SwitchInfo[] = []
  feed.onAvailability((a, r) => avail.push([a, r]))
  feed.onUpdate((top, meta) => updates.push({ top, meta }))
  feed.onSwitch((i) => switches.push(i))
  const slot = (connId: number) => feed.getStatus().slots.find((s) => s.connId === connId)
  return { ws, feed, rest, sockets, behaviour, avail, updates, switches, slot, ...cap }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

/** Two contiguous pushes from `from`, then resolve the snapshot request at `from`. */
async function syncConn(h: ReturnType<typeof setup>, sock: FakeSocket, from: number): Promise<void> {
  sock.serverBinary(depthFrame(from, from))
  sock.serverBinary(depthFrame(from + 1, from + 1))
  h.rest.last().resolve(snap(from))
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_760_000_000_000 })
})
afterEach(() => {
  vi.useRealTimers()
})

/* ---------------- tests ---------------- */

describe('MexcBookFeed — construction', () => {
  it('requires a ws client that awaits the rotation handoff', () => {
    const ws = new MexcWsClient({
      url: 'wss://x',
      channels: [DEPTH_CH],
      pingIntervalMs: 20_000,
      pongTimeoutMs: 10_000,
      rotateAfterMs: ROTATE_MS,
      backoffBaseMs: 1_000,
      backoffMaxMs: 30_000,
    })
    expect(() => new MexcBookFeed({ symbol: SYM, wsClient: ws, restClient: new FakeRest() })).toThrow(/awaitRotationHandoff/)
  })
})

describe('MexcBookFeed — startup', () => {
  it('first push → awaiting, second push → fetching, snapshot → synced and available', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    const sock = h.sockets[0]!
    expect(h.feed.getStatus()).toMatchObject({ available: false, currentConnId: 1, slots: [], sync: null })

    sock.serverBinary(depthFrame(100, 100))
    expect(h.slot(1)!.state).toBe('awaiting-first-diff')
    expect(h.feed.getStatus().sync).toBe('awaiting-first-diff')
    expect(h.rest.calls).toHaveLength(0)

    sock.serverBinary(depthFrame(101, 101, [['2.5345', '200']]))
    expect(h.slot(1)!.state).toBe('fetching')
    expect(h.feed.getStatus().sync).toBe('fetching')
    expect(h.rest.calls).toHaveLength(1)
    expect(h.feed.getTopN(5)).toBeNull()

    h.rest.last().resolve(snap(100))
    await flush()
    expect(h.slot(1)!.state).toBe('synced')
    expect(h.feed.getStatus().sync).toBe('synced')
    expect(h.avail).toEqual([[true, 'order book synced']])
    const top = h.feed.getTopN(5)!
    expect(top.bids.map((l) => [l.price.toFixed(), l.qty.toFixed()])).toEqual([
      ['2.5345', '200'], // diff 101 applied over the snapshot's 150
      ['2.5344', '10'],
    ])
    expect(h.updates.at(-1)!.meta).toEqual({ version: 101n, ts: 1_760_000_000_000, connId: 1 })

    sock.serverBinary(depthFrame(102, 102))
    expect(h.updates.at(-1)!.meta.version).toBe(102n)
  })

  it('onUpdate is suppressed between snapshot success and the first applied diff; getTopN is valid', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    const sock = h.sockets[0]!
    sock.serverBinary(depthFrame(100, 100))
    sock.serverBinary(depthFrame(101, 101))
    h.rest.last().resolve(snap(101)) // covers both buffered diffs → nothing replayed
    await flush()
    expect(h.avail).toEqual([[true, 'order book synced']])
    expect(h.feed.getTopN(1)).not.toBeNull()
    expect(h.updates).toEqual([]) // suppression window
    sock.serverBinary(depthFrame(102, 102))
    expect(h.updates.map((u) => u.meta.version)).toEqual([102n])
  })

  it('a single push triggers the snapshot after 100 ms if no second push arrives', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    h.sockets[0]!.serverBinary(depthFrame(100, 100))
    await vi.advanceTimersByTimeAsync(99)
    expect(h.rest.calls).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.rest.calls).toHaveLength(1)
  })

  it('a second push that does not advance past the first does not trigger early', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    h.sockets[0]!.serverBinary(depthFrame(100, 105))
    h.sockets[0]!.serverBinary(depthFrame(103, 105)) // overlapping, not past 105
    expect(h.rest.calls).toHaveLength(0)
    h.sockets[0]!.serverBinary(depthFrame(106, 106))
    expect(h.rest.calls).toHaveLength(1)
  })

  it('ignores deals frames', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    h.sockets[0]!.serverBinary(dealsFrame([{ price: '2.5', quantity: '1', tradeType: 1, time: 1 }]))
    expect(h.feed.getStatus().slots).toEqual([])
  })
})

describe('MexcBookFeed — gap and resync', () => {
  it('gap → unavailable → snapshot fails → backoff → retry succeeds → available', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    const sock = h.sockets[0]!
    await syncConn(h, sock, 100)
    expect(h.avail).toEqual([[true, 'order book synced']])

    sock.serverBinary(depthFrame(150, 150)) // gap after 101
    expect(h.avail.at(-1)).toEqual([false, 'order book resync: gap'])
    expect(h.feed.getTopN(5)).toBeNull()
    expect(h.rest.calls).toHaveLength(2)

    h.rest.last().reject(new Error('HTTP 503'))
    await flush()
    expect(h.slot(1)).toMatchObject({ state: 'backoff', consecutiveFailures: 1, lastError: 'HTTP 503' })
    expect(h.feed.getStatus().sync).toBe('backoff')
    await vi.advanceTimersByTimeAsync(999)
    expect(h.rest.calls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.rest.calls).toHaveLength(3)

    h.rest.last().resolve(snap(151))
    await flush()
    expect(h.slot(1)).toMatchObject({ state: 'synced', consecutiveFailures: 0 })
    expect(h.avail.at(-1)).toEqual([true, 'order book synced'])
  })

  it('after N consecutive failures the slot is unavailable, keeps retrying, and recovers', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    const sock = h.sockets[0]!
    await syncConn(h, sock, 100)
    sock.serverBinary(depthFrame(150, 150))

    h.rest.last().reject(new Error('e1'))
    await flush()
    await vi.advanceTimersByTimeAsync(1_000)
    h.rest.last().reject(new Error('e2'))
    await flush()
    expect(h.slot(1)!.state).toBe('backoff')
    await vi.advanceTimersByTimeAsync(2_000)
    h.rest.last().reject(new Error('e3'))
    await flush()
    expect(h.slot(1)!.state).toBe('unavailable')
    expect(h.feed.getStatus().sync).toBe('unavailable')
    expect(h.avail.at(-1)![0]).toBe(false)
    expect(h.avail.at(-1)![1]).toMatch(/order book unavailable: 3 consecutive snapshot failures \(e3\)/)

    // A 4th failure stays 'unavailable' without re-announcing.
    await vi.advanceTimersByTimeAsync(4_000)
    h.rest.last().reject(new Error('e4'))
    await flush()
    const announcements = h.avail.length
    expect(h.slot(1)!.state).toBe('unavailable')

    await vi.advanceTimersByTimeAsync(8_000)
    expect(h.rest.calls).toHaveLength(6)
    h.rest.last().resolve(snap(151))
    await flush()
    expect(h.slot(1)!.state).toBe('synced')
    expect(h.avail).toHaveLength(announcements + 1)
    expect(h.avail.at(-1)).toEqual([true, 'order book synced'])
  })

  it('a rejected snapshot (too old) counts as a failure and backs off instead of hot-looping', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    const sock = h.sockets[0]!
    sock.serverBinary(depthFrame(100, 100))
    sock.serverBinary(depthFrame(101, 101))
    h.rest.last().resolve(snap(50)) // older than the buffer
    await flush()
    expect(h.slot(1)).toMatchObject({ state: 'backoff', consecutiveFailures: 1, lastError: 'snapshot rejected: snapshot-too-old' })
    expect(h.rest.calls).toHaveLength(1) // not re-requested immediately by the resync signal
    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.rest.calls).toHaveLength(2)
  })
})

describe('MexcBookFeed — reconnect', () => {
  it('old slot disposed, new slot starts fresh: available false then true', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    await syncConn(h, h.sockets[0]!, 100)

    h.sockets[0]!.drop()
    expect(h.avail.at(-1)![0]).toBe(false)
    expect(h.avail.at(-1)![1]).toMatch(/^connection closed: socket-closed/)
    expect(h.feed.getStatus()).toMatchObject({ currentConnId: null, slots: [], sync: null })
    expect(h.feed.getTopN(5)).toBeNull()

    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.sockets).toHaveLength(2)
    expect(h.switches).toEqual([{ fromConnId: 1, toConnId: 2, fromVersion: 101n, toVersion: null, reason: 'connect' }])

    await syncConn(h, h.sockets[1]!, 500)
    expect(h.avail.map((a) => a[0])).toEqual([true, false, true])
    expect(h.feed.getStatus()).toMatchObject({ currentConnId: 2, slots: [{ connId: 2, state: 'synced' }] })
    expect(h.updates.at(-1)!.meta.connId).toBe(2)
  })
})

describe('MexcBookFeed — rotation', () => {
  async function rotateToStandby(h: ReturnType<typeof setup>) {
    await h.feed.start()
    await flush()
    await syncConn(h, h.sockets[0]!, 100)
    await vi.advanceTimersByTimeAsync(ROTATE_MS)
    await flush()
    expect(h.ws.connState).toBe('rotating')
    expect(h.sockets).toHaveLength(2)
    return { active: h.sockets[0]!, standby: h.sockets[1]! }
  }

  it('builds the standby book in parallel, promotes when synced and caught up, disposes the old slot', async () => {
    const h = setup()
    const { active, standby } = await rotateToStandby(h)
    expect(h.feed.getStatus().standbyConnId).toBe(2)

    // Both streams flow. Active keeps serving.
    active.serverBinary(depthFrame(102, 110))
    standby.serverBinary(depthFrame(108, 110))
    standby.serverBinary(depthFrame(111, 111))
    expect(h.rest.calls).toHaveLength(2) // standby's snapshot request
    active.serverBinary(depthFrame(111, 112))
    expect(h.updates.at(-1)!.meta).toMatchObject({ connId: 1, version: 112n })

    // Standby seeds at 111 < active 112: not promoted yet (no version regression).
    h.rest.last().resolve(snap(111))
    await flush()
    expect(h.slot(2)!.state).toBe('synced')
    expect(h.ws.connState).toBe('rotating')
    expect(h.feed.getStatus().currentConnId).toBe(1)

    // Standby catches up past the active → promoted.
    standby.serverBinary(depthFrame(112, 113))
    expect(h.ws.connState).toBe('live')
    expect(h.switches).toEqual([{ fromConnId: 1, toConnId: 2, fromVersion: 112n, toVersion: 113n, reason: 'rotation' }])
    expect(active.closedWith).toEqual({ code: 1000, reason: 'rotated' })
    expect(h.feed.getStatus()).toMatchObject({ currentConnId: 2, standbyConnId: null, slots: [{ connId: 2, state: 'synced' }] })

    // Never unavailable across the handoff; updates continue on the new connection.
    expect(h.avail).toEqual([[true, 'order book synced']])
    expect(h.updates.at(-1)!.meta).toMatchObject({ connId: 2, version: 113n })
    standby.serverBinary(depthFrame(114, 114))
    expect(h.updates.at(-1)!.meta).toMatchObject({ connId: 2, version: 114n })
  })

  it('standby failing: old stays current and available until the handoff timeout, then unavailable', async () => {
    const h = setup()
    const { active, standby } = await rotateToStandby(h)
    standby.serverBinary(depthFrame(110, 110))
    standby.serverBinary(depthFrame(111, 111))
    h.rest.last().reject(new Error('HTTP 502'))
    await flush()
    expect(h.slot(2)!.state).toBe('backoff')

    await vi.advanceTimersByTimeAsync(HANDOFF_MS - 1)
    active.serverBinary(depthFrame(102, 120))
    expect(h.feed.getStatus().currentConnId).toBe(1)
    expect(h.feed.getTopN(1)).not.toBeNull()
    expect(h.avail).toEqual([[true, 'order book synced']])

    await vi.advanceTimersByTimeAsync(1) // client's handoff timeout promotes the unsynced standby
    expect(h.avail.at(-1)).toEqual([false, 'rotation handoff timed out; standby order book not yet synced'])
    expect(h.switches).toEqual([{ fromConnId: 1, toConnId: 2, fromVersion: 120n, toVersion: null, reason: 'rotation-timeout' }])
    expect(h.feed.getTopN(1)).toBeNull()
    expect(h.feed.getStatus().slots.map((s) => s.connId)).toEqual([2])

    // The promoted slot keeps retrying and becomes available once synced.
    h.rest.last().resolve(snap(111))
    await flush()
    expect(h.avail.at(-1)).toEqual([true, 'order book synced'])
  })

  it('divergence: equal versions with mismatched top-of-book logs an error and still promotes', async () => {
    const h = setup()
    const { active, standby } = await rotateToStandby(h)
    active.serverBinary(depthFrame(102, 120, [['2.5345', '777']]))

    standby.serverBinary(depthFrame(119, 119))
    standby.serverBinary(depthFrame(120, 120))
    h.rest.last().resolve(
      snap(
        120,
        [
          ['2.5345', '888'],
          ['2.5344', '10'],
        ],
        // asks identical to the active book's (frame default 2.5346×100 over the snapshot) — only bids differ
        [
          ['2.5346', '100'],
          ['2.5347', '5'],
        ],
      ),
    )
    await flush()

    const errors = h.byLevel('error')
    expect(errors).toHaveLength(1)
    expect(errors[0]!.msg).toBe('order book divergence at rotation handoff')
    expect(errors[0]!.obj).toMatchObject({
      topN: 20,
      current: { connId: 1, version: '120', top: { bids: [['2.5345', '777'], ['2.5344', '10']] } },
      standby: { connId: 2, version: '120', top: { bids: [['2.5345', '888'], ['2.5344', '10']] } },
      firstDifference: { bids: { index: 0, current: ['2.5345', '777'], standby: ['2.5345', '888'] }, asks: null },
    })
    expect(h.feed.getStatus()).toMatchObject({ currentConnId: 2, divergences: 1 })
    expect(h.switches.at(-1)).toMatchObject({ fromConnId: 1, toConnId: 2, reason: 'rotation' })
  })

  it('equal versions with identical top-of-book promote silently', async () => {
    const h = setup()
    const { standby } = await rotateToStandby(h)
    // Active is at 101 with bids 2.5345×200 (diff over snapshot); give the standby the same view at 101.
    standby.serverBinary(depthFrame(100, 100))
    standby.serverBinary(depthFrame(101, 101))
    h.rest.last().resolve(snap(101, [['2.5345', '200'], ['2.5344', '10']], [['2.5346', '100'], ['2.5347', '5']]))
    await flush()
    expect(h.byLevel('error')).toEqual([])
    expect(h.feed.getStatus().currentConnId).toBe(2)
  })
})

describe('MexcBookFeed — late responses and dispose', () => {
  it('a snapshot resolving after its slot was disposed is dropped with no state change', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    const sock = h.sockets[0]!
    sock.serverBinary(depthFrame(100, 100))
    sock.serverBinary(depthFrame(101, 101))
    const pending = h.rest.last()
    sock.drop()
    const availBefore = [...h.avail]

    pending.resolve(snap(100))
    await flush()
    expect(h.avail).toEqual(availBefore)
    expect(h.feed.getStatus().slots).toEqual([])
    expect(h.byLevel('debug').some((e) => e.msg?.startsWith('late snapshot response'))).toBe(true)
  })

  it('a slot in backoff that is disposed never fetches again', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    const sock = h.sockets[0]!
    sock.serverBinary(depthFrame(100, 100))
    sock.serverBinary(depthFrame(101, 101))
    h.rest.last().reject(new Error('boom'))
    await flush()
    expect(h.slot(1)!.state).toBe('backoff')
    h.behaviour.autoOpen = false // keep the reconnect from creating new activity
    sock.drop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.rest.calls).toHaveLength(1)
  })

  it('dispose() is idempotent, clears retryTimer, unsubscribes, and leaves the book intact', async () => {
    const book = new LocalOrderBook({ symbol: SYM })
    const onResync = vi.fn()
    const slot = createBookSlot({ connId: 7, epoch: 1, book, createdAt: 0, onResyncNeeded: onResync })
    book.applySnapshot(snap(100))
    const timerFn = vi.fn()
    slot.fetch.retryTimer = setTimeout(timerFn, 1_000)

    slot.dispose()
    expect(slot.retired).toBe(true)
    expect(slot.fetch.retryTimer).toBeNull()
    slot.dispose() // idempotent: no throw, no change
    expect(slot.retired).toBe(true)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(timerFn).not.toHaveBeenCalled()

    expect(book.getTopN(1)).not.toBeNull() // book untouched
    book.applyDiff({ symbol: SYM, fromVersion: 200n, toVersion: 200n, bids: [], asks: [], ts: 0 }) // gap
    expect(onResync).not.toHaveBeenCalled() // unsubscribed
  })

  it('stop() disposes everything and reports unavailable', async () => {
    const h = setup()
    await h.feed.start()
    await flush()
    await syncConn(h, h.sockets[0]!, 100)
    await h.feed.stop()
    expect(h.feed.getStatus()).toMatchObject({ available: false, unavailableReason: 'stopped', currentConnId: null, slots: [] })
    expect(h.avail.at(-1)![0]).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
