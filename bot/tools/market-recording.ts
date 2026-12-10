/**
 * Market recording format, shared by the recorder (tools/record-market.ts) and the backtester (tools/backtest-v3.ts).
 * (ANALYSIS TOOLING — plain numbers.)
 *
 * A session is one recorder process: data/market/<YYYYMMDD-HHmmss UTC>/
 *   meta.json                 what was recorded (pairs and their specs, hedge spec, feeds, filter settings, git commit)
 *   session.log               the recorder's own log
 *   <YYYYMMDD-HH>.ndjson.gz   one part per UTC hour, one JSON array per line, in arrival order:
 *
 *   ["t", recvTs, src, symbol, bid, ask, bidQty, askQty, exchTs]   best bid/ask (src: mexc | binance-spot | binance-perp;
 *                                                                   exchTs = the exchange's send/event time or null)
 *   ["d", recvTs, symbol, time, price, qty, side]                  public trade on a MEXC pair (time = exchange ms,
 *                                                                   side = the aggressor: buy | sell)
 *   ["c", recvTs, src, up, reason]                                 connection up (1) / down (0)
 *   ["o", recvTs, offsetMs, rttMs]                                 MEXC clock offset sample (server − local)
 *
 * recvTs is the recording machine's clock (ms) when the message arrived: the moment a bot on that machine would have
 * seen it. Parts are gzip streams flushed every few seconds, so a killed recorder loses at most the last seconds of its
 * current part; the reader accepts a truncated part.
 */
import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync, type WriteStream } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { constants as zc, createGunzip, createGzip, type Gzip } from 'node:zlib'

export type FeedSrc = 'mexc' | 'binance-spot' | 'binance-perp'
export const FEED_SRCS: readonly FeedSrc[] = ['mexc', 'binance-spot', 'binance-perp']

export interface TopLine {
  k: 't'
  r: number
  src: FeedSrc
  sym: string
  bid: number
  ask: number
  bq: number
  aq: number
  x: number | null
}
export interface DealLine {
  k: 'd'
  r: number
  sym: string
  time: number
  price: number
  qty: number
  side: 'buy' | 'sell'
}
export interface ConnLine {
  k: 'c'
  r: number
  src: FeedSrc
  up: boolean
  reason: string
}
export interface OffsetLine {
  k: 'o'
  r: number
  offsetMs: number
  rttMs: number
}
export type RecLine = TopLine | DealLine | ConnLine | OffsetLine

export function encodeLine(l: RecLine): string {
  switch (l.k) {
    case 't':
      return JSON.stringify(['t', l.r, l.src, l.sym, l.bid, l.ask, l.bq, l.aq, l.x])
    case 'd':
      return JSON.stringify(['d', l.r, l.sym, l.time, l.price, l.qty, l.side])
    case 'c':
      return JSON.stringify(['c', l.r, l.src, l.up ? 1 : 0, l.reason])
    case 'o':
      return JSON.stringify(['o', l.r, l.offsetMs, l.rttMs])
  }
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const isSrc = (x: unknown): x is FeedSrc => typeof x === 'string' && (FEED_SRCS as readonly string[]).includes(x)

/** One line back to a record; null for anything malformed (a truncated last line, a foreign line). */
export function decodeLine(s: string): RecLine | null {
  let a: unknown
  try {
    a = JSON.parse(s)
  } catch {
    return null
  }
  if (!Array.isArray(a) || !isNum(a[1])) return null
  const r = a[1]
  switch (a[0]) {
    case 't':
      if (!isSrc(a[2]) || typeof a[3] !== 'string' || !isNum(a[4]) || !isNum(a[5]) || !isNum(a[6]) || !isNum(a[7])) return null
      return { k: 't', r, src: a[2], sym: a[3], bid: a[4], ask: a[5], bq: a[6], aq: a[7], x: isNum(a[8]) ? a[8] : null }
    case 'd':
      if (typeof a[2] !== 'string' || !isNum(a[3]) || !isNum(a[4]) || !isNum(a[5]) || (a[6] !== 'buy' && a[6] !== 'sell')) return null
      return { k: 'd', r, sym: a[2], time: a[3], price: a[4], qty: a[5], side: a[6] }
    case 'c':
      if (!isSrc(a[2])) return null
      return { k: 'c', r, src: a[2], up: a[3] === 1, reason: typeof a[4] === 'string' ? a[4] : '' }
    case 'o':
      if (!isNum(a[2]) || !isNum(a[3])) return null
      return { k: 'o', r, offsetMs: a[2], rttMs: a[3] }
    default:
      return null
  }
}

/**
 * Which best bid/ask updates to keep. The bot only uses prices, plus "data arrived recently" (stale after 3 s on MEXC,
 * 10 s on Binance): a price change is always kept, an update that only changes quantities at most once per
 * heartbeatMs per feed. Symbols in `keepAll` (the thin quoted pairs: few updates, and their quantities feed the
 * backtest's queue model) are always kept.
 */
export class TopFilter {
  private readonly last = new Map<string, { bid: number; ask: number; r: number }>()
  constructor(
    private readonly heartbeatMs: number,
    private readonly keepAll: ReadonlySet<string> = new Set(),
  ) {}

  keep(src: FeedSrc, sym: string, bid: number, ask: number, r: number): boolean {
    const key = `${src}|${sym}`
    const prev = this.last.get(key)
    const ok = this.keepAll.has(key) || !prev || prev.bid !== bid || prev.ask !== ask || r - prev.r >= this.heartbeatMs
    if (ok) this.last.set(key, { bid, ask, r })
    return ok
  }

  /** After a reconnect the first update must be kept (the replay needs to know data is flowing again). */
  reset(src: FeedSrc): void {
    for (const k of [...this.last.keys()]) if (k.startsWith(`${src}|`)) this.last.delete(k)
  }
}

/** "20261209-14" for the UTC hour containing ms. */
export function partName(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}`
}

/** "20261209-140501" (UTC), the session folder name. */
export function sessionStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
}

/** Writes lines into hourly gzip parts, flushing every flushEveryMs so a crash loses little. */
export class HourlyGzWriter {
  private part: string | null = null
  private gz: Gzip | null = null
  private file: WriteStream | null = null
  private lastFlush = 0
  bytesIn = 0
  lines = 0

  constructor(
    readonly dir: string,
    private readonly flushEveryMs = 5_000,
  ) {}

  write(line: RecLine): void {
    const name = partName(line.r)
    if (name !== this.part) this.open(name)
    const s = `${encodeLine(line)}\n`
    this.gz!.write(s)
    this.bytesIn += s.length
    this.lines++
    if (line.r - this.lastFlush >= this.flushEveryMs) {
      this.lastFlush = line.r
      this.gz!.flush(zc.Z_SYNC_FLUSH)
    }
  }

  private open(name: string): void {
    void this.closePart()
    this.part = name
    // A part re-opened after a restart within the same hour gets its own file (never append to a gzip stream).
    let file = path.join(this.dir, `${name}.ndjson.gz`)
    for (let i = 1; existsSync(file); i++) file = path.join(this.dir, `${name}.${i}.ndjson.gz`)
    this.file = createWriteStream(file)
    this.gz = createGzip({ level: 6 })
    this.gz.pipe(this.file)
  }

  private closePart(): Promise<void> {
    const gz = this.gz
    const file = this.file
    this.gz = null
    this.file = null
    if (!gz || !file) return Promise.resolve()
    return new Promise((resolve) => {
      file.on('close', () => resolve())
      file.on('error', () => resolve())
      gz.end()
    })
  }

  async close(): Promise<void> {
    await this.closePart()
    this.part = null
  }
}

/** The session folders under `root` (or `root` itself when it is a session), oldest first. */
export function listSessions(root: string): string[] {
  if (existsSync(path.join(root, 'meta.json'))) return [root]
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(root, d.name, 'meta.json')))
    .map((d) => path.join(root, d.name))
    .sort()
}

/** Part files of a session in time order ("…-14.ndjson.gz" before "…-14.1.ndjson.gz" before "…-15…"). */
export function listParts(session: string): string[] {
  const key = (f: string) => {
    const m = /^(\d{8}-\d{2})(?:\.(\d+))?\.ndjson\.gz$/.exec(f)
    return m ? `${m[1]}.${String(m[2] ?? 0).padStart(4, '0')}` : null
  }
  return readdirSync(session)
    .filter((f) => key(f) !== null)
    .sort((a, b) => (key(a)! < key(b)! ? -1 : 1))
    .map((f) => path.join(session, f))
}

export interface SessionMeta {
  startedAt: string
  pairs: { symbol: string; base: string; quote: string; baseLeg: string; quoteLeg: string; priceDecimals: number; qtyDecimals: number; minNotional: number }[]
  hedge: { symbol: string; qtyDecimals: number; minNotional: number }
  feeds: string[]
  heartbeatMs: number
  gitCommit: string | null
  host: string
  /** Set when the session was rebuilt from trade history instead of recorded (tools/history-to-recording.ts). */
  approximation?: string
}

export function readMeta(session: string): SessionMeta {
  return JSON.parse(readFileSync(path.join(session, 'meta.json'), 'utf8')) as SessionMeta
}

/** Lines of one part; a truncated gzip tail (recorder killed) ends the part quietly, as does a malformed line. */
export async function* readPart(file: string, onWarn: (m: string) => void = () => {}): AsyncGenerator<RecLine> {
  const gunzip = createGunzip({ finishFlush: zc.Z_SYNC_FLUSH })
  const src = createReadStream(file)
  let failed: string | null = null
  gunzip.on('error', (err) => {
    failed = String(err)
    gunzip.end()
  })
  src.on('error', (err) => {
    failed = String(err)
    gunzip.end()
  })
  const rl = createInterface({ input: src.pipe(gunzip), crlfDelay: Infinity })
  let bad = 0
  for await (const s of rl) {
    if (!s) continue
    const l = decodeLine(s)
    if (l) yield l
    else bad++
  }
  if (bad) onWarn(`${path.basename(file)}: ${bad} unreadable line(s) skipped`)
  if (failed) onWarn(`${path.basename(file)}: stopped early (${failed as string})`)
}

/**
 * Every line of the given sessions in order. Between two sessions (and at the very end) every feed is reported down
 * ("recording gap"), so a replay never treats the time between recorder runs as live data.
 */
export async function* readRecording(sessions: string[], onWarn: (m: string) => void = () => {}): AsyncGenerator<RecLine> {
  let lastR = Number.NEGATIVE_INFINITY
  for (const s of sessions) {
    for (const part of listParts(s)) {
      for await (const l of readPart(part, onWarn)) {
        // The recording clock can step back a little (time sync); the replay needs a non-decreasing clock.
        if (l.r < lastR) l.r = lastR
        lastR = l.r
        yield l
      }
    }
    if (lastR > Number.NEGATIVE_INFINITY) for (const src of FEED_SRCS) yield { k: 'c', r: lastR, src, up: false, reason: 'recording gap' }
  }
}
