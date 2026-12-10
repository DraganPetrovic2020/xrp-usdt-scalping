/**
 * Clock-offset probe against MEXC (throwaway-quality tooling, no persistence).
 *
 *   pnpm --filter @xrp/bot time-sync [--samples <n>] [--interval <ms>]
 *
 * For each sample: t0 = local before, serverTime from GET /api/v3/time, t1 = local after.
 *   offset = serverTime − (t0 + t1) / 2     (server minus local; + means our clock is behind)
 *   rtt    = t1 − t0                        (measured on the monotonic clock)
 * Each offset is uncertain by ±rtt/2 (unknown path asymmetry), so the min-RTT sample gives
 * the tightest bound (NTP-style "best" estimate). MEXC serverTime has 1 ms resolution.
 *
 * Interpreting recorder data: recvTs − sendTime = oneWayLatency − offset,
 * so oneWayLatency ≈ (recvTs − sendTime) + offset.
 *
 * stdout: one line of JSON. stderr: human-readable summary.
 */
import { parseArgs } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { z } from 'zod'
import { loadConfig } from '../config.js'

const TIME_PATH = '/api/v3/time'
const REQUEST_TIMEOUT_MS = 5_000
/** Samples whose RTT exceeds the best by more than this are excluded from the drift trend. */
const GOOD_SAMPLE_EXCESS_RTT_MS = 10
const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const ServerTime = z.object({ serverTime: z.number().int().positive() })

interface Sample {
  i: number
  /** Local wall clock (ms, sub-ms precision) before / after. */
  t0: number
  t1: number
  serverTime: number
  rttMs: number
  offsetMs: number
  /** Monotonic time of the midpoint, ms since the first sample (for trend fitting). */
  atMs: number
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { samples: { type: 'string' }, interval: { type: 'string' } }, strict: true })
  const n = z.coerce.number().int().min(3).max(1_000).default(10).parse(values.samples)
  const intervalMs = z.coerce.number().int().min(0).max(60_000).default(500).parse(values.interval)
  const cfg = loadConfig(process.env, BOT_ROOT)
  const url = cfg.mexc.restUrl + TIME_PATH

  // Warm-up: DNS + TCP + TLS on the first request would inflate sample 1's RTT. Discarded.
  // Wait one interval so the kept-alive socket is back in the pool before sample 0.
  const warm = await probe(url)
  await sleep(Math.max(intervalMs, 100))

  const samples: Sample[] = []
  const errors: string[] = []
  const wall0 = Date.now()
  const mono0 = performance.now()
  for (let i = 0; i < n; i++) {
    if (i > 0) await sleep(intervalMs)
    try {
      const p = await probe(url)
      samples.push({ i, ...p, atMs: (p.mono0 + p.mono1) / 2 - mono0 })
    } catch (err) {
      errors.push(`sample ${i}: ${String(err)}`)
    }
  }
  const wallElapsed = Date.now() - wall0
  const monoElapsed = performance.now() - mono0

  if (samples.length < 3) throw new Error(`only ${samples.length}/${n} samples succeeded: ${errors.join('; ')}`)

  const rtts = samples.map((s) => s.rttMs)
  const offsets = samples.map((s) => s.offsetMs)
  const best = samples.reduce((a, b) => (b.rttMs < a.rttMs ? b : a))
  // Trend only over samples close to the best RTT; high-RTT samples carry large asymmetry error.
  const good = samples.filter((s) => s.rttMs - best.rttMs <= GOOD_SAMPLE_EXCESS_RTT_MS)
  const trend = good.length >= 3 ? slope(good.map((s) => s.atMs), good.map((s) => s.offsetMs)) : 0 // ms per ms
  const goodSpread = Math.max(...good.map((s) => s.offsetMs)) - Math.min(...good.map((s) => s.offsetMs))
  const goodWindow = good.length ? Math.max(...good.map((s) => s.atMs)) - Math.min(...good.map((s) => s.atMs)) : 0
  // Significant only if the implied change across the window exceeds the noise among good samples.
  const trendSignificant = good.length >= 3 && Math.abs(trend * goodWindow) > goodSpread

  const result = {
    endpoint: url,
    at: new Date(wall0).toISOString(),
    samples: samples.length,
    failed: errors.length,
    warmupRttMs: r1(warm.rttMs),
    offsetMs: {
      median: r1(median(offsets)),
      best: r1(best.offsetMs),
      bestUncertainty: r1(best.rttMs / 2),
      min: r1(Math.min(...offsets)),
      max: r1(Math.max(...offsets)),
      spread: r1(Math.max(...offsets) - Math.min(...offsets)),
    },
    rttMs: {
      median: r1(median(rtts)),
      min: r1(Math.min(...rtts)),
      max: r1(Math.max(...rtts)),
      spread: r1(Math.max(...rtts) - Math.min(...rtts)),
    },
    drift: {
      /** OS wall clock vs monotonic clock over the run; non-zero = clock stepped/slewed during the run. */
      wallVsMonotonicMs: r1(wallElapsed - monoElapsed),
      /** Linear trend of offset vs elapsed time over low-RTT samples, in ppm (µs per second). */
      offsetTrendPpm: r1(trend * 1e6),
      trendSamples: good.length,
      /** False when the trend's implied change over the window is within sample noise. */
      trendSignificant,
      windowS: r1(monoElapsed / 1000),
    },
    perSample: samples.map((s) => ({ i: s.i, rttMs: r1(s.rttMs), offsetMs: r1(s.offsetMs), excessRttMs: r1(s.rttMs - best.rttMs) })),
    errors,
  }

  process.stdout.write(`${JSON.stringify(result)}\n`)
  process.stderr.write(summary(result))
}

async function probe(url: string): Promise<{ t0: number; t1: number; mono0: number; mono1: number; serverTime: number; rttMs: number; offsetMs: number }> {
  // Wall times derived from the monotonic clock + timeOrigin give sub-ms precision for both ends.
  const mono0 = performance.now()
  const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), cache: 'no-store' })
  const body: unknown = await res.json()
  const mono1 = performance.now()
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const { serverTime } = ServerTime.parse(body)
  const t0 = performance.timeOrigin + mono0
  const t1 = performance.timeOrigin + mono1
  return { t0, t1, mono0, mono1, serverTime, rttMs: mono1 - mono0, offsetMs: serverTime - (t0 + t1) / 2 }
}

function summary(r: {
  samples: number
  failed: number
  warmupRttMs: number
  offsetMs: { median: number; best: number; bestUncertainty: number; spread: number }
  rttMs: { median: number; min: number; max: number; spread: number }
  drift: { wallVsMonotonicMs: number; offsetTrendPpm: number; trendSamples: number; trendSignificant: boolean; windowS: number }
}): string {
  const o = r.offsetMs
  const sign = (x: number) => (x > 0 ? `+${x}` : `${x}`)
  const behind = o.median > 0 ? 'BEHIND' : 'AHEAD OF'
  const clockStepped = Math.abs(r.drift.wallVsMonotonicMs) >= 1
  return [
    '',
    `MEXC time sync — ${r.samples} samples${r.failed ? ` (${r.failed} failed)` : ''} over ${r.drift.windowS}s`,
    `  offset (server − local): median ${sign(o.median)} ms, best ${sign(o.best)} ± ${o.bestUncertainty} ms (min-RTT sample), spread ${o.spread} ms`,
    `  → local clock is ${Math.abs(o.median)} ms ${behind} MEXC`,
    `  RTT: median ${r.rttMs.median} ms, min ${r.rttMs.min} ms, max ${r.rttMs.max} ms (warm-up ${r.warmupRttMs} ms, discarded)`,
    `  OS clock vs monotonic over the run: ${sign(r.drift.wallVsMonotonicMs)} ms ${clockStepped ? '⚠ clock was adjusted during the run' : '(no step/slew detected)'}`,
    r.drift.trendSignificant
      ? `  offset trend: ${sign(r.drift.offsetTrendPpm)} ppm over ${r.drift.trendSamples} low-RTT samples ⚠ local clock is drifting relative to MEXC`
      : `  offset trend: ${sign(r.drift.offsetTrendPpm)} ppm over ${r.drift.trendSamples} low-RTT samples — not significant (within sample noise; run longer, e.g. --samples 120 --interval 5000, to resolve < 50 ppm)`,
    `  recorder: one-way latency ≈ (recvTs − sendTime) + (${sign(o.median)} ms)`,
    '',
  ].join('\n')
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** Least-squares slope of y over x. */
function slope(xs: number[], ys: number[]): number {
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my)
    den += (xs[i]! - mx) ** 2
  }
  return den === 0 ? 0 : num / den
}

const r1 = (x: number) => Math.round(x * 10) / 10
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

main().catch((err: unknown) => {
  process.stderr.write(`time-sync failed: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
