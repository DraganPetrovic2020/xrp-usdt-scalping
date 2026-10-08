/**
 * Exchange-corrected clock. Every "how old is this frame, really?" question goes through here,
 * so all modules agree on one offset estimate.
 *
 *   offset = MEXC server time − local time   (+ means the local clock is behind)
 *   now()  = local time + offset             (≈ MEXC server time)
 *   frameAge(sendTime) = now() − sendTime    (≈ one-way latency + exchange-side delay)
 *
 * Source of the offset, in order: CLOCK_OFFSET_MS from config, else a startup measurement
 * against GET /api/v3/time, else 0 with a warning. The clock never silently assumes it is correct.
 *
 * Consumers: signal-engine latency gating (step 8), order timestamps (step 10).
 */
import { z } from 'zod'
import { noopLogger, type Logger } from '../util/logger.js'

export type ClockSource = 'config' | 'measured' | 'default'

export interface Clock {
  /** Corrected local time ≈ exchange time, epoch ms. */
  now(): number
  /** Age of an exchange-timestamped frame in ms (now() − sendTime). */
  frameAge(sendTime: number): number
  /** Current offset estimate (server − local), ms. */
  offsetMs(): number
  /** Where the offset came from. 'default' means it is an unverified 0. */
  source(): ClockSource
}

export interface OffsetSample {
  rttMs: number
  offsetMs: number
}

export interface OffsetMeasurement {
  offsetMs: number
  /** ± bound from the fastest kept sample (rtt / 2). */
  uncertaintyMs: number
  samplesOk: number
  samplesKept: number
  medianRttMs: number
}

export interface MeasureOptions {
  /** Base REST URL, e.g. https://api.mexc.com */
  restUrl: string
  samples?: number
  intervalMs?: number
  timeoutMs?: number
  fetchFn?: typeof fetch
  /** Monotonic ms clock (RTT) and its wall-clock origin (offset). Injectable for tests. */
  monoNow?: () => number
  timeOrigin?: number
  sleep?: (ms: number) => Promise<void>
}

export const TIME_PATH = '/api/v3/time'
const MIN_SAMPLES = 3
const ServerTime = z.object({ serverTime: z.number().int().positive() })

/**
 * Sample GET /api/v3/time, discard high-RTT outliers (keep the fastest half, at least 3),
 * and return the median offset of the kept samples. Throws if fewer than 3 samples succeed.
 */
export async function measureClockOffset(opts: MeasureOptions): Promise<OffsetMeasurement> {
  const n = opts.samples ?? 10
  const intervalMs = opts.intervalMs ?? 200
  const timeoutMs = opts.timeoutMs ?? 3_000
  const fetchFn = opts.fetchFn ?? fetch
  const monoNow = opts.monoNow ?? (() => performance.now())
  const timeOrigin = opts.timeOrigin ?? performance.timeOrigin
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const url = opts.restUrl + TIME_PATH

  const probe = async (): Promise<OffsetSample> => {
    const m0 = monoNow()
    const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
    const body: unknown = await res.json()
    const m1 = monoNow()
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const { serverTime } = ServerTime.parse(body)
    return { rttMs: m1 - m0, offsetMs: serverTime - (timeOrigin + (m0 + m1) / 2) }
  }

  // Warm-up (DNS/TCP/TLS) is discarded; a short pause lets the kept-alive socket return to the pool.
  try {
    await probe()
  } catch {
    // counted via the real samples below
  }
  await sleep(intervalMs)

  const ok: OffsetSample[] = []
  for (let i = 0; i < n; i++) {
    if (i > 0) await sleep(intervalMs)
    try {
      ok.push(await probe())
    } catch {
      // a failed sample is simply not counted
    }
  }
  if (ok.length < MIN_SAMPLES) throw new Error(`only ${ok.length}/${n} time samples succeeded`)

  const byRtt = [...ok].sort((a, b) => a.rttMs - b.rttMs)
  const kept = byRtt.slice(0, Math.max(MIN_SAMPLES, Math.ceil(ok.length / 2)))
  return {
    offsetMs: median(kept.map((s) => s.offsetMs)),
    uncertaintyMs: kept[0]!.rttMs / 2,
    samplesOk: ok.length,
    samplesKept: kept.length,
    medianRttMs: median(ok.map((s) => s.rttMs)),
  }
}

/** Offsets beyond this are suspicious enough to shout about (signed requests use a recvWindow). */
const LARGE_OFFSET_MS = 1_000

/**
 * TODO(periodic re-measurement): the offset is measured once at startup and then fixed. Over
 * days of uptime the host clock drifts (and NTP may step it), so re-measure hourly and swap
 * the offset in atomically, logging the change. Deferred until we know the VPS's actual drift
 * (run `pnpm time-sync --samples 120 --interval 5000` there). Not needed for step 7.
 *
 * Build the process clock. Uses `configuredOffsetMs` when set; otherwise measures; otherwise 0
 * with a warning. Never throws.
 */
export async function createClock(opts: {
  configuredOffsetMs?: number
  measure: MeasureOptions
  log?: Logger
  localNow?: () => number
}): Promise<Clock> {
  const log = opts.log ?? noopLogger
  const localNow = opts.localNow ?? Date.now

  let offset = 0
  let source: ClockSource
  if (opts.configuredOffsetMs !== undefined) {
    offset = opts.configuredOffsetMs
    source = 'config'
    log.info({ offsetMs: offset }, 'clock offset from CLOCK_OFFSET_MS')
  } else {
    try {
      const m = await measureClockOffset(opts.measure)
      offset = Math.round(m.offsetMs)
      source = 'measured'
      log.info(
        { offsetMs: offset, uncertaintyMs: Math.round(m.uncertaintyMs), samplesOk: m.samplesOk, samplesKept: m.samplesKept, medianRttMs: Math.round(m.medianRttMs) },
        'clock offset measured against MEXC',
      )
    } catch (err) {
      offset = 0
      source = 'default'
      log.warn({ err: String(err) }, 'clock offset measurement failed and CLOCK_OFFSET_MS is unset; assuming 0 — frame ages may be wrong')
    }
  }
  if (Math.abs(offset) > LARGE_OFFSET_MS) {
    log.warn({ offsetMs: offset }, 'local clock differs from MEXC by more than 1 s; fix NTP on this host')
  }

  return {
    now: () => localNow() + offset,
    frameAge: (sendTime) => localNow() + offset - sendTime,
    offsetMs: () => offset,
    source: () => source,
  }
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}
