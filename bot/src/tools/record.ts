/**
 * Minimal market-data recorder (throwaway-quality tooling).
 *
 *   pnpm --filter @xrp/bot record [--duration <seconds>] [--out <dir>] [--snapshot-interval <seconds>]
 *
 * Writes <out>/<YYYYMMDD-HHmmss UTC>/
 *   meta.json      { startedAt, symbol, channels, botVersion, gitCommit, ... }
 *   frames.ndjson  one line per frame, in receive order:
 *     { connId, recvTs, role, source, kind, data }   (+ path for REST frames)
 *     data = base64 for binary frames, the raw string for text frames.
 *   session.log    everything the recorder prints to stderr (state changes, reconnect reasons,
 *                  snapshot errors, periodic stats), also shown on the terminal.
 *
 * Besides every WebSocket frame (captured via onRaw, before decoding), it records the raw
 * body of a REST depth snapshot shortly after the stream goes live and then every
 * --snapshot-interval seconds (default 60; source 'rest', connId 0, role null). Replay needs a snapshot to seed the book, and later
 * snapshots let tests check a replayed book against ground truth.
 *
 * Ctrl-C (or --duration) stops the client and flushes the file. A second Ctrl-C exits immediately.
 */
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { loadConfig } from '../config.js'
import { mexcSpotChannels, MexcWsClient, type ConnRole } from '../exchange/mexc-spot/ws-client.js'
import type { RawFrame } from '../exchange/types.js'

const SNAPSHOT_FIRST_DELAY_MS = 2_000
const DEFAULT_SNAPSHOT_INTERVAL_S = 60
const STATS_INTERVAL_MS = 10_000

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

interface FrameLine {
  connId: number
  recvTs: number
  role: ConnRole | null
  source: RawFrame['source']
  kind: RawFrame['kind']
  data: string
  path?: string
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { duration: { type: 'string' }, out: { type: 'string' }, 'snapshot-interval': { type: 'string' } },
    strict: true,
  })
  const durationS = values.duration === undefined ? undefined : z.coerce.number().int().positive().parse(values.duration)
  const snapshotIntervalMs =
    z.coerce.number().int().min(1).max(3_600).default(DEFAULT_SNAPSHOT_INTERVAL_S).parse(values['snapshot-interval']) * 1_000

  const cfg = loadConfig(process.env, BOT_ROOT)
  const outRoot = values.out ? path.resolve(values.out) : cfg.paths.recordingsDir
  const startedAt = new Date()
  const sessionDir = path.join(outRoot, sessionName(startedAt))
  mkdirSync(sessionDir, { recursive: true })
  sessionLogPath = path.join(sessionDir, 'session.log')

  const channels = mexcSpotChannels(cfg.symbol, cfg.mexc.depthInterval)
  const snapshotPath = `/api/v3/depth?symbol=${cfg.symbol}&limit=${cfg.mexc.bookSnapshotLimit}`
  writeFileSync(
    path.join(sessionDir, 'meta.json'),
    `${JSON.stringify(
      {
        startedAt: startedAt.toISOString(),
        symbol: cfg.symbol,
        channels,
        botVersion: botVersion(),
        gitCommit: gitCommit(),
        wsUrl: cfg.mexc.wsUrl,
        restSnapshot: { url: cfg.mexc.restUrl + snapshotPath, firstAfterMs: SNAPSHOT_FIRST_DELAY_MS, everyMs: snapshotIntervalMs },
        format: 'frames.ndjson: {connId, recvTs, role, source, kind, data[, path]}; binary data is base64',
      },
      null,
      2,
    )}\n`,
  )

  const out = createWriteStream(path.join(sessionDir, 'frames.ndjson'), { flags: 'wx' })
  const stats = { ws: 0, wsBytes: 0, rest: 0, restErrors: 0 }
  const write = (line: FrameLine) => out.write(`${JSON.stringify(line)}\n`)

  const client = new MexcWsClient({
    url: cfg.mexc.wsUrl,
    channels,
    pingIntervalMs: cfg.ws.pingIntervalMs,
    pongTimeoutMs: cfg.ws.pongTimeoutMs,
    rotateAfterMs: cfg.ws.rotateAfterMs,
    backoffBaseMs: cfg.ws.backoffBaseMs,
    backoffMaxMs: cfg.ws.backoffMaxMs,
    log: consoleLogger,
  })

  client.onRaw((f, role) => {
    stats.ws++
    stats.wsBytes += typeof f.data === 'string' ? f.data.length : f.data.byteLength
    write({
      connId: f.connId,
      recvTs: f.recvTs,
      role,
      source: f.source,
      kind: f.kind,
      data: typeof f.data === 'string' ? f.data : Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength).toString('base64'),
    })
  })

  let snapshotTimer: NodeJS.Timeout | undefined
  const takeSnapshot = async () => {
    try {
      const res = await fetch(cfg.mexc.restUrl + snapshotPath)
      const body = await res.text()
      write({ connId: 0, recvTs: Date.now(), role: null, source: 'rest', kind: 'text', data: body, path: snapshotPath })
      if (res.ok) stats.rest++
      else {
        stats.restErrors++
        log(`snapshot HTTP ${res.status}: ${body.slice(0, 200)}`)
      }
    } catch (err) {
      stats.restErrors++
      log(`snapshot failed: ${String(err)}`)
    }
  }

  client.onConnState((s, reason) => {
    log(`state ${s}${reason ? ` (${reason})` : ''}`)
    if (s === 'live' && !snapshotTimer) {
      snapshotTimer = setTimeout(function tick() {
        void takeSnapshot()
        snapshotTimer = setTimeout(tick, snapshotIntervalMs)
      }, SNAPSHOT_FIRST_DELAY_MS)
    }
  })

  const statsTimer = setInterval(
    () => log(`frames ws=${stats.ws} (${(stats.wsBytes / 1024).toFixed(1)} KiB) rest=${stats.rest} restErrors=${stats.restErrors}`),
    STATS_INTERVAL_MS,
  )

  let stopping = false
  const stop = async (why: string) => {
    if (stopping) return
    stopping = true
    log(`stopping: ${why}`)
    clearInterval(statsTimer)
    clearTimeout(snapshotTimer)
    clearTimeout(durationTimer)
    client.stop()
    out.end()
    await once(out, 'finish')
    log(`wrote ${stats.ws} ws frames and ${stats.rest} snapshots to ${sessionDir}`)
  }

  process.on('SIGINT', () => {
    if (stopping) {
      log('second interrupt: exiting without flushing')
      process.exit(130)
    }
    void stop('SIGINT').then(() => process.exit(0))
  })
  process.on('SIGTERM', () => void stop('SIGTERM').then(() => process.exit(0)))
  const durationTimer = durationS ? setTimeout(() => void stop(`--duration ${durationS}s elapsed`), durationS * 1_000) : undefined

  log(
    `recording ${cfg.symbol} → ${sessionDir}${durationS ? ` for ${durationS}s` : ' until Ctrl-C'}, snapshot every ${snapshotIntervalMs / 1_000}s`,
  )
  client.start()
}

function sessionName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
}

function botVersion(): string {
  try {
    return (JSON.parse(readFileSync(path.join(BOT_ROOT, 'package.json'), 'utf8')) as { version: string }).version
  } catch {
    return 'unknown'
  }
}

function gitCommit(): string {
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: BOT_ROOT, encoding: 'utf8' }).trim()
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: BOT_ROOT, encoding: 'utf8' }).trim() !== ''
    return dirty ? `${sha}-dirty` : sha
  } catch {
    return 'unknown'
  }
}

/** Set once the session folder exists; log lines are then also appended to <session>/session.log. */
let sessionLogPath: string | null = null

function log(msg: string): void {
  const line = `${new Date().toISOString()} ${msg}\n`
  process.stderr.write(line)
  // Synchronous append: low volume, and the last lines (incl. 'fatal') survive an abrupt exit.
  if (sessionLogPath) {
    try {
      appendFileSync(sessionLogPath, line)
    } catch {
      // never let logging take the recorder down
    }
  }
}

const consoleLogger = {
  debug() {},
  info() {},
  warn: (obj: object, msg?: string) => log(`WARN ${msg ?? ''} ${JSON.stringify(obj)}`),
  error: (obj: object, msg?: string) => log(`ERROR ${msg ?? ''} ${JSON.stringify(obj)}`),
}

main().catch((err: unknown) => {
  log(`fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
  process.exit(1)
})
