/**
 * Feed-level replay of real recordings: every session under test/fixtures/mexc-recordings/
 * is driven through the REAL MexcBookFeed + MexcWsClient on fake timers paced by recvTs.
 *
 * - Recorded active connId k (in order of first appearance) ↔ the k-th socket the client opens.
 *   A connId change in the recording drops the current socket; the client's real backoff opens
 *   the next one, and the new connection's frames continue from there.
 * - REST: every snapshot request is answered with the NEXT recorded /api/v3/depth body in the
 *   timeline, so recovery takes as long as it would have.
 * - Ground truth: each later recorded snapshot (not consumed by the feed) seeds a shadow book from a
 *   rolling buffer of recent diffs; whenever shadow and feed reach the same version, their top 20
 *   must match exactly.
 *
 * A one-line JSON summary per session is printed for inspection.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MexcBookFeed, type SwitchInfo } from '../src/exchange/mexc-spot/book-feed.js'
import { LocalOrderBook } from '../src/exchange/mexc-spot/local-order-book.js'
import { decodePush } from '../src/exchange/mexc-spot/proto/decode.js'
import { MexcWsClient } from '../src/exchange/mexc-spot/ws-client.js'
import type { BookLevel, BookSnapshot, BookUpdate } from '../src/exchange/types.js'
import { dec } from '../src/util/decimal.js'
import type { Logger } from '../src/util/logger.js'
import { FakeSocket, type FakeServerBehaviour } from './helpers/fake-socket.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mexc-recordings')
const sessions = readdirSync(ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()

const TOP_N = 20
const RING_SIZE = 200 // ≈ 20 s of 100 ms diffs
const STALENESS_TOUCHES_PER_10_MIN = 100

interface Line {
  connId: number
  recvTs: number
  role: 'active' | 'standby' | null
  source: 'ws' | 'rest'
  kind: 'binary' | 'text'
  data: string
  path?: string
}

interface Meta {
  symbol: string
  channels: string[]
  restSnapshot?: { everyMs?: number }
}

function toSnapshot(symbol: string, body: string): BookSnapshot {
  const j = JSON.parse(body) as { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] }
  const lv = ([p, q]: [string, string]): BookLevel => ({ price: dec(p), qty: dec(q) })
  return { symbol, lastUpdateId: BigInt(j.lastUpdateId), bids: j.bids.map(lv), asks: j.asks.map(lv) }
}

const flat = (ls: BookLevel[]) => ls.map((l) => `${l.price.toFixed()}x${l.qty.toFixed()}`)

afterEach(() => {
  vi.useRealTimers()
})

describe.each(sessions)('feed replay %s', (session) => {
  const dir = path.join(ROOT, session)
  const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')) as Meta
  const lines = readFileSync(path.join(dir, 'frames.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Line)

  it('replays end-to-end through MexcBookFeed with only reconnect-caused unavailability and exchange-consistent books', async () => {
    const t0 = lines[0]!.recvTs
    const tEnd = lines.at(-1)!.recvTs
    vi.useFakeTimers({ now: t0 })

    /* ---- logger capture ---- */
    const entries: { level: string; obj: Record<string, unknown>; msg?: string | undefined }[] = []
    const at = (level: string) => (obj: object, msg?: string) => entries.push({ level, obj: obj as Record<string, unknown>, msg })
    const log: Logger = { debug: () => {}, info: at('info'), warn: at('warn'), error: at('error') }

    /* ---- fakes ---- */
    const sockets: FakeSocket[] = []
    const behaviour: FakeServerBehaviour = { autoOpen: true, autoAck: true, autoPong: true }
    const pending: { resolve(s: BookSnapshot): void }[] = []
    const rest = {
      getDepthSnapshot: () => new Promise<BookSnapshot>((resolve) => pending.push({ resolve })),
    }
    const ws = new MexcWsClient({
      url: 'wss://replay.test/ws',
      channels: meta.channels,
      pingIntervalMs: 20_000,
      pongTimeoutMs: 10_000,
      rotateAfterMs: (23 * 60 + 50) * 60_000,
      backoffBaseMs: 1_000,
      backoffMaxMs: 30_000,
      awaitRotationHandoff: true,
      random: () => 0.5,
      createSocket: (url) => {
        const s = new FakeSocket(url, behaviour)
        sockets.push(s)
        return s
      },
    })
    const feed = new MexcBookFeed({ symbol: meta.symbol, wsClient: ws, restClient: rest, log, random: () => 0.5 })
    const avail: boolean[] = []
    const switches: SwitchInfo[] = []
    feed.onAvailability((a) => avail.push(a))
    feed.onSwitch((i) => switches.push(i))

    /* ---- shadow ground-truth state ---- */
    const ring: BookUpdate[] = []
    let shadow: LocalOrderBook | null = null
    let snapshotsInRecording = 0
    let snapshotsToFeed = 0
    let shadowsStarted = 0
    let underflows = 0
    let comparisons = 0
    const shadowRejected: string[] = []
    const mismatches: unknown[] = []

    const feedVersion = (): bigint | null => {
      const st = feed.getStatus()
      return st.slots.find((s) => s.current)?.book.lastUpdateId ?? null
    }
    const tryCompare = () => {
      if (!shadow) return
      const ss = shadow.getStatus()
      if (!ss.synced) {
        shadowRejected.push('shadow lost sync (stream gap)')
        shadow = null
        return
      }
      const fv = feedVersion()
      if (!feed.getStatus().available || fv === null || fv !== ss.lastUpdateId) return
      const a = feed.getTopN(TOP_N)!
      const b = shadow.getTopN(TOP_N)!
      comparisons++
      const A = { bids: flat(a.bids), asks: flat(a.asks) }
      const B = { bids: flat(b.bids), asks: flat(b.asks) }
      if (JSON.stringify(A) !== JSON.stringify(B)) mismatches.push({ version: String(fv), feed: A, exchangeSnapshot: B })
      shadow = null // one aligned comparison per recorded snapshot
    }

    /* ---- drive ---- */
    const connOrder: number[] = []
    for (const l of lines) {
      if (l.source === 'ws' && l.kind === 'binary' && l.role === 'active' && !connOrder.includes(l.connId)) connOrder.push(l.connId)
    }
    let cur = 0
    let reconnects = 0
    let lastReconnectAt: number | null = null
    let diffs = 0

    await feed.start()
    await vi.advanceTimersByTimeAsync(0)

    for (const l of lines) {
      if (l.recvTs > Date.now()) await vi.advanceTimersByTimeAsync(l.recvTs - Date.now())

      if (l.source === 'rest') {
        if (!l.path?.startsWith('/api/v3/depth')) continue
        snapshotsInRecording++
        const snap = toSnapshot(meta.symbol, l.data)
        if (pending.length > 0) {
          snapshotsToFeed++
          for (const p of pending.splice(0)) p.resolve(snap)
          await vi.advanceTimersByTimeAsync(0)
          continue
        }
        if (!feed.getStatus().available) continue
        shadowsStarted++
        const sh = new LocalOrderBook({ symbol: meta.symbol }) // silent: its warnings must not be counted
        for (const u of ring) sh.applyDiff(u)
        const res = sh.applySnapshot(snap)
        if (res.ok) {
          shadow = sh
          tryCompare()
        } else if (res.reason === 'snapshot-too-old') {
          underflows++
          console.warn(`[${session}] shadow ring underflow: snapshot ${snap.lastUpdateId} older than oldest buffered diff ${ring[0]?.fromVersion}`)
        } else {
          shadowRejected.push(res.reason)
        }
        continue
      }

      if (l.source !== 'ws' || l.kind !== 'binary' || l.role !== 'active') continue
      const k = connOrder.indexOf(l.connId)
      if (k > cur) {
        // Recorded reconnect: drop the current socket and let the real client back off and reconnect.
        sockets[cur]!.drop(1006, 'replay: recorded reconnect')
        reconnects++
        lastReconnectAt = Date.now()
        shadow = null
        ring.length = 0
        for (let waited = 0; sockets.length <= k && waited < 120_000; waited += 100) await vi.advanceTimersByTimeAsync(100)
        if (sockets.length <= k) throw new Error(`client did not open socket #${k + 1} within 120 s`)
        await vi.advanceTimersByTimeAsync(0) // open + acks
        cur = k
      }
      const bytes = new Uint8Array(Buffer.from(l.data, 'base64'))
      sockets[k]!.serverBinary(bytes)

      const p = decodePush(bytes)
      if (p.body.kind !== 'aggreDepth') continue
      diffs++
      const u: BookUpdate = {
        symbol: p.symbol ?? meta.symbol,
        bids: p.body.bids,
        asks: p.body.asks,
        fromVersion: p.body.fromVersion,
        toVersion: p.body.toVersion,
        ts: p.sendTime ?? l.recvTs,
      }
      ring.push(u)
      if (ring.length > RING_SIZE) ring.shift()
      if (shadow) {
        shadow.applyDiff(u)
        tryCompare()
      }
    }

    /* ---- summary ---- */
    const staleWarnings = entries.filter((e) => e.level === 'warn' && e.msg?.includes('beyond snapshot depth'))
    const staleTouches = staleWarnings.reduce((n, w) => n + 1 + ((w.obj.suppressedSinceLastWarning as number | undefined) ?? 0), 0)
    const durationMin = (tEnd - t0) / 60_000
    const staleThreshold = STALENESS_TOUCHES_PER_10_MIN * Math.max(1, durationMin / 10)
    const summary = {
      session,
      durationMin: Math.round(durationMin * 10) / 10,
      diffs,
      reconnects,
      availability: avail,
      switches: switches.length,
      snapshotsInRecording,
      snapshotsToFeed,
      shadowsStarted,
      comparisons,
      mismatches: mismatches.length,
      underflows,
      shadowRejected,
      staleWarnings: staleWarnings.length,
      staleTouches,
      errors: entries.filter((e) => e.level === 'error').length,
    }
    console.log(`[feed-replay] ${JSON.stringify(summary)}`)
    if (staleTouches > staleThreshold) {
      console.warn(
        `\n!!! [${session}] ${staleTouches} staleness touches in ${summary.durationMin} min (threshold ${Math.round(staleThreshold)}): ` +
          'diffs/reads are hitting levels beyond snapshot depth unusually often — recording may be unusual.\n',
      )
    }

    /* ---- assertions ---- */
    expect(diffs).toBeGreaterThan(50)
    expect(entries.filter((e) => e.level === 'error')).toEqual([])

    // Availability: initial true, then (false, true) per reconnect. A final missing `true` is allowed only
    // if the last reconnect happened within one snapshot interval (+ slack) of the end of the recording.
    const expected = [true, ...Array.from({ length: reconnects }, () => [false, true]).flat()]
    const interval = meta.restSnapshot?.everyMs ?? 60_000
    const lateReconnect = lastReconnectAt !== null && tEnd - lastReconnectAt < interval + 5_000
    if (lateReconnect && avail.length === expected.length - 1) expect(avail).toEqual(expected.slice(0, -1))
    else expect(avail).toEqual(expected)

    expect(switches).toHaveLength(reconnects)
    expect(switches.every((s) => s.reason === 'connect')).toBe(true)

    // Ground truth: every aligned comparison must match the exchange's snapshot exactly.
    expect(mismatches).toEqual([])
    if (shadowsStarted - underflows - shadowRejected.length > 0) expect(comparisons).toBeGreaterThan(0)

    if (feed.getStatus().available) {
      const top = feed.getTopN(TOP_N)!
      expect(top.bids).toHaveLength(TOP_N)
      expect(top.asks).toHaveLength(TOP_N)
      expect(top.bids[0]!.price.lt(top.asks[0]!.price)).toBe(true)
      for (let i = 1; i < TOP_N; i++) {
        expect(top.bids[i]!.price.lt(top.bids[i - 1]!.price)).toBe(true)
        expect(top.asks[i]!.price.gt(top.asks[i - 1]!.price)).toBe(true)
      }
    }

    await feed.stop()
  }, 600_000)
})
