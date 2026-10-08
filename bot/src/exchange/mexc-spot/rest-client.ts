/**
 * Minimal MEXC spot REST client: public, unsigned endpoints only (milestone 1).
 *
 *   getDepthSnapshot(symbol, limit) → BookSnapshot   GET /api/v3/depth
 *
 * - Every response body (success or error) is emitted to onRaw as source 'rest' BEFORE parsing,
 *   so the recorder captures exactly what MEXC sent.
 * - Parsing is the inbound decimal boundary: prices/quantities via dec(), lastUpdateId as bigint.
 * - Retries transient failures (timeout, network, HTTP 5xx/429, malformed body) with exponential
 *   backoff + jitter; client errors (other 4xx) fail immediately.
 * - No auth, no signing, no rate-limit tracking yet.
 */
import { z } from 'zod'
import type { BookLevel, BookSnapshot, RawFrame, Unsubscribe } from '../types.js'
import { backoffDelay } from '../../util/backoff.js'
import { dec } from '../../util/decimal.js'
import { noopLogger, type Logger } from '../../util/logger.js'

export interface MexcRestClientOptions {
  /** e.g. https://api.mexc.com (no trailing slash). */
  baseUrl: string
  /** Per-attempt timeout covering headers and body. Default 5 000 ms. */
  timeoutMs?: number
  /** Retries after the first attempt. Default 3 → up to 4 attempts, waiting 500 ms, 1 s, 2 s (±jitter). */
  retries?: number
  backoffBaseMs?: number
  backoffMaxMs?: number
  /** ±fraction. Default 0.2. */
  backoffJitter?: number
  fetchFn?: typeof fetch
  random?: () => number
  log?: Logger
}

export type RestErrorKind = 'timeout' | 'network' | 'http' | 'malformed'

export class RestError extends Error {
  constructor(
    readonly kind: RestErrorKind,
    message: string,
    readonly details: { path: string; attempts: number; status?: number; retryable: boolean },
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'RestError'
  }
}

const Level = z.tuple([z.string(), z.string()])
const DepthBody = z.object({
  lastUpdateId: z.number().int().nonnegative(),
  bids: z.array(Level),
  asks: z.array(Level),
})

export class MexcRestClient {
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly retries: number
  private readonly backoffBaseMs: number
  private readonly backoffMaxMs: number
  private readonly backoffJitter: number
  private readonly fetchFn: typeof fetch
  private readonly random: () => number
  private readonly log: Logger
  private readonly rawListeners = new Set<(f: RawFrame) => void>()

  constructor(opts: MexcRestClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '')
    this.timeoutMs = opts.timeoutMs ?? 5_000
    this.retries = opts.retries ?? 3
    this.backoffBaseMs = opts.backoffBaseMs ?? 500
    this.backoffMaxMs = opts.backoffMaxMs ?? 2_000
    this.backoffJitter = opts.backoffJitter ?? 0.2
    this.fetchFn = opts.fetchFn ?? fetch
    this.random = opts.random ?? Math.random
    this.log = opts.log ?? noopLogger
  }

  onRaw(cb: (f: RawFrame) => void): Unsubscribe {
    this.rawListeners.add(cb)
    return () => this.rawListeners.delete(cb)
  }

  /** GET /api/v3/depth. Rejects with RestError after retries are exhausted. */
  async getDepthSnapshot(symbol: string, limit: number): Promise<BookSnapshot> {
    const path = `/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=${limit}`
    return this.withRetries(path, (body) => parseDepth(symbol, body))
  }

  /* ---------------- internals ---------------- */

  private async withRetries<T>(path: string, parse: (body: string) => T): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(path, attempt + 1, parse)
      } catch (err) {
        const e = err instanceof RestError ? err : new RestError('network', String(err), { path, attempts: attempt + 1, retryable: true }, { cause: err })
        if (!e.details.retryable || attempt >= this.retries) throw e
        const delay = backoffDelay(attempt, this.backoffBaseMs, this.backoffMaxMs, this.backoffJitter, this.random)
        this.log.warn({ path, kind: e.kind, status: e.details.status, attempt: attempt + 1, retryInMs: delay, err: e.message }, 'REST request failed; retrying')
        await new Promise((r) => setTimeout(r, delay))
      }
    }
  }

  private async once<T>(path: string, attempts: number, parse: (body: string) => T): Promise<T> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs)
    let status: number
    let body: string
    try {
      const res = await this.fetchFn(this.baseUrl + path, { signal: ctrl.signal, headers: { accept: 'application/json' } })
      status = res.status
      body = await res.text()
    } catch (cause) {
      const timedOut = ctrl.signal.aborted
      throw new RestError(
        timedOut ? 'timeout' : 'network',
        timedOut ? `timed out after ${this.timeoutMs} ms` : `request failed: ${String(cause)}`,
        { path, attempts, retryable: true },
        { cause },
      )
    } finally {
      clearTimeout(timer)
    }

    // ── RAW FIRST ── exact body as received, before any status handling or parsing.
    const raw: RawFrame = { connId: 0, recvTs: Date.now(), source: 'rest', kind: 'text', data: body, meta: { path } }
    for (const cb of this.rawListeners) {
      try {
        cb(raw)
      } catch (err) {
        this.log.error({ err: String(err) }, 'onRaw listener threw')
      }
    }

    if (status < 200 || status >= 300) {
      const retryable = status >= 500 || status === 429
      throw new RestError('http', `HTTP ${status}: ${body.slice(0, 200)}`, { path, attempts, status, retryable })
    }
    try {
      return parse(body)
    } catch (cause) {
      throw new RestError('malformed', `malformed response: ${cause instanceof Error ? cause.message : String(cause)}`, { path, attempts, status, retryable: true }, { cause })
    }
  }
}

function parseDepth(symbol: string, body: string): BookSnapshot {
  const j = DepthBody.parse(JSON.parse(body))
  // JSON numbers above 2^53 lose precision during JSON.parse; refuse rather than mis-sequence.
  if (!Number.isSafeInteger(j.lastUpdateId)) throw new Error(`lastUpdateId ${j.lastUpdateId} exceeds safe integer range`)
  const level = ([p, q]: [string, string]): BookLevel => ({ price: dec(p), qty: dec(q) })
  return { symbol, lastUpdateId: BigInt(j.lastUpdateId), bids: j.bids.map(level), asks: j.asks.map(level) }
}
