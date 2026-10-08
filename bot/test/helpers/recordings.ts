/**
 * Recorded-session access for replay tests. A session is a folder containing meta.json and
 * frames.ndjson OR frames.ndjson.gz (only the compressed form is committable; see .gitignore).
 */
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { createGunzip } from 'node:zlib'
import type { BookLevel, BookSnapshot } from '../../src/exchange/types.js'
import { dec } from '../../src/util/decimal.js'

export interface RecordedLine {
  connId: number
  recvTs: number
  role: 'active' | 'standby' | null
  source: 'ws' | 'rest'
  kind: 'binary' | 'text'
  data: string
  path?: string
}

export interface RecordingMeta {
  symbol: string
  channels: string[]
  restSnapshot?: { everyMs?: number }
}

const PLAIN = 'frames.ndjson'
const GZ = 'frames.ndjson.gz'

/** Session folder names under `root` (sorted) that contain meta.json and a frames file. */
export function listSessions(root: string): string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => {
      const dir = path.join(root, name)
      return existsSync(path.join(dir, 'meta.json')) && (existsSync(path.join(dir, PLAIN)) || existsSync(path.join(dir, GZ)))
    })
    .sort()
}

export function readMeta(dir: string): RecordingMeta {
  return JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')) as RecordingMeta
}

/** Path of the session's frames file. Having both forms is ambiguous (one may be stale) and is an error. */
export function framesPath(dir: string): string {
  const plain = path.join(dir, PLAIN)
  const gz = path.join(dir, GZ)
  const hasPlain = existsSync(plain)
  const hasGz = existsSync(gz)
  if (hasPlain && hasGz) throw new Error(`${dir} has both ${PLAIN} and ${GZ}; remove one`)
  if (!hasPlain && !hasGz) throw new Error(`${dir} has neither ${PLAIN} nor ${GZ}`)
  return hasGz ? gz : plain
}

/** Stream the session's frames, decompressing transparently. Yields one parsed line per frame. */
export async function* readFrames(dir: string): AsyncGenerator<RecordedLine> {
  const file = framesPath(dir)
  const raw = createReadStream(file)
  const input = file.endsWith('.gz') ? raw.pipe(createGunzip()) : raw
  const rl = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })
  try {
    for await (const line of rl) {
      if (line.length > 0) yield JSON.parse(line) as RecordedLine
    }
  } finally {
    rl.close()
    raw.destroy()
  }
}

/** All frames in memory (for replays that need a pre-scan or the end time). Read before faking timers. */
export async function readAllFrames(dir: string): Promise<RecordedLine[]> {
  const out: RecordedLine[] = []
  for await (const l of readFrames(dir)) out.push(l)
  return out
}

/** Parse a recorded /api/v3/depth body the same way the REST client does (Dec, bigint). */
export function toSnapshot(symbol: string, body: string): BookSnapshot {
  const j = JSON.parse(body) as { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] }
  const lv = ([p, q]: [string, string]): BookLevel => ({ price: dec(p), qty: dec(q) })
  return { symbol, lastUpdateId: BigInt(j.lastUpdateId), bids: j.bids.map(lv), asks: j.asks.map(lv) }
}
