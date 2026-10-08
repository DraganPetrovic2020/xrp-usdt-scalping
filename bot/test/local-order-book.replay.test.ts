/**
 * Real-data corpus: replays every recording under test/fixtures/mexc-recordings/<session>/
 * (produced by `pnpm record`) through the real decoder and the local order book.
 *
 * Drop additional sessions into that directory and they are picked up automatically.
 * For each session: diffs are fed in receive order (active connection only) and every REST
 * snapshot is offered to the book while it is unsynced, as the live wiring will do.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LocalOrderBook, type ResyncInfo } from '../src/exchange/mexc-spot/local-order-book.js'
import { decodePush } from '../src/exchange/mexc-spot/proto/decode.js'
import type { BookLevel, BookSnapshot, BookUpdate } from '../src/exchange/types.js'
import { dec } from '../src/util/decimal.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mexc-recordings')
const sessions = readdirSync(ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()

interface Line {
  connId: number
  recvTs: number
  role: 'active' | 'standby' | null
  source: 'ws' | 'rest'
  kind: 'binary' | 'text'
  data: string
  path?: string
}

function toSnapshot(symbol: string, body: string): BookSnapshot {
  const j = JSON.parse(body) as { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] }
  const lv = ([p, q]: [string, string]): BookLevel => ({ price: dec(p), qty: dec(q) })
  return { symbol, lastUpdateId: BigInt(j.lastUpdateId), bids: j.bids.map(lv), asks: j.asks.map(lv) }
}

describe.each(sessions)('real recording %s', (session) => {
  const dir = path.join(ROOT, session)
  const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')) as { symbol: string }
  const lines = readFileSync(path.join(dir, 'frames.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Line)

  it('replays through decoder + book with no unexplained resyncs and a sane book', () => {
    const book = new LocalOrderBook({ symbol: meta.symbol })
    const resyncs: ResyncInfo[] = []
    book.onResyncNeeded((i) => resyncs.push(i))

    // Reconnects observed in the recording itself, counted independently of the state machine below.
    const activeConnIds = new Set(lines.filter((l) => l.source === 'ws' && l.role === 'active').map((l) => l.connId))
    const reconnectsObserved = activeConnIds.size - 1

    // Per-diff accounting: the only non-clean outcomes accepted are those caused by a connId change.
    let activeConnId: number | null = null
    let reconnectPending = false // between a connId change and the new conn's first non-duplicate diff
    let recovering = false // inside a reconnect-caused resync episode, until a snapshot is accepted
    let explainedEpisodes = 0
    const unexplained: string[] = []

    let diffs = 0
    let snapshotsOffered = 0
    let snapshotsAccepted = 0
    let missingSendTime = 0
    for (const l of lines) {
      if (l.source === 'rest' && l.path?.startsWith('/api/v3/depth')) {
        if (!book.getStatus().synced) {
          snapshotsOffered++
          if (book.applySnapshot(toSnapshot(meta.symbol, l.data)).ok) {
            snapshotsAccepted++
            recovering = false
          }
        }
        continue
      }
      if (l.source !== 'ws' || l.kind !== 'binary' || l.role !== 'active') continue
      const p = decodePush(new Uint8Array(Buffer.from(l.data, 'base64')))
      if (p.body.kind !== 'aggreDepth') continue
      if (p.sendTime === undefined) missingSendTime++
      const u: BookUpdate = {
        symbol: p.symbol ?? meta.symbol,
        bids: p.body.bids,
        asks: p.body.asks,
        fromVersion: p.body.fromVersion,
        toVersion: p.body.toVersion,
        ts: p.sendTime ?? l.recvTs,
      }
      if (activeConnId !== null && l.connId !== activeConnId) reconnectPending = true
      activeConnId = l.connId
      const resyncsBefore = resyncs.length
      const r = book.applyDiff(u)
      const at = `${r} ${u.fromVersion}..${u.toVersion} conn ${l.connId}`
      if (reconnectPending) {
        if (r !== 'duplicate') {
          // duplicates allowed until the new stream passes our version
          reconnectPending = false
          if (r === 'gap') {
            // the ONLY accepted gap: the first non-duplicate diff of a new connection
            recovering = true
            explainedEpisodes++
          } else if (r !== 'applied' && r !== 'overlap-applied' && r !== 'buffered') unexplained.push(at)
        }
      } else if (r !== 'applied' && r !== 'buffered') {
        unexplained.push(at) // any gap/duplicate/overlap/crossed on a steady stream
      }
      if (resyncs.length > resyncsBefore && !recovering) unexplained.push(`resync ${resyncs.at(-1)!.reason} at ${at}`)
      diffs++
    }

    const s = book.getStatus()
    expect(diffs).toBeGreaterThan(50)
    expect(missingSendTime).toBe(0)
    expect(snapshotsOffered).toBeGreaterThanOrEqual(1)
    expect(unexplained).toEqual([])
    // With no explained episodes this is the original strict assertion: exactly one snapshot accepted.
    expect(snapshotsAccepted).toBe(1 + explainedEpisodes)
    // Guard: an explained episode must coincide with a reconnect actually present in the recording.
    expect(explainedEpisodes === 0 || reconnectsObserved > 0).toBe(true)
    expect(s.synced).toBe(true)
    expect(s.updatesApplied).toBeGreaterThan(0)

    const top = book.getTopN(20)!
    expect(top.bids).toHaveLength(20)
    expect(top.asks).toHaveLength(20)
    expect(top.bids[0]!.price.lt(top.asks[0]!.price)).toBe(true)
    for (let i = 1; i < 20; i++) {
      expect(top.bids[i]!.price.lt(top.bids[i - 1]!.price)).toBe(true)
      expect(top.asks[i]!.price.gt(top.asks[i - 1]!.price)).toBe(true)
    }
  })
})
