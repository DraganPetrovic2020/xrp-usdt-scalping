import { describe, expect, it } from 'vitest'
import { createClock, measureClockOffset, type MeasureOptions } from '../src/state/clock.js'
import type { Logger } from '../src/util/logger.js'

const TIME_ORIGIN = 1_760_000_000_000

/**
 * Fake MEXC /api/v3/time over a fake monotonic clock. Each probe takes `rtt` ms; the server
 * stamps its time at (send + asym·rtt), so asym = 0.5 is a symmetric path.
 */
interface Step {
  rtt: number
  asym?: number
  fail?: boolean
}

function fakeServer(trueOffsetMs: number, plan: Step[], warmup: Step = { rtt: 400 }) {
  let mono = 0
  const all = [warmup, ...plan]
  let i = 0
  const calls: string[] = []
  const fetchFn = (async (url: string) => {
    calls.push(String(url))
    const p: Step = all[i++] ?? { rtt: 50 }
    const sentAt = mono
    mono += p.rtt
    if (p.fail) throw new Error('network down')
    const serverTime = Math.round(TIME_ORIGIN + sentAt + (p.asym ?? 0.5) * p.rtt + trueOffsetMs)
    return new Response(JSON.stringify({ serverTime }), { status: 200 })
  }) as unknown as typeof fetch
  const opts: MeasureOptions = {
    restUrl: 'https://api.example.test',
    fetchFn,
    monoNow: () => mono,
    timeOrigin: TIME_ORIGIN,
    sleep: async (ms) => {
      mono += ms
    },
  }
  return { opts, calls }
}

function capturingLogger() {
  const entries: { level: string; obj: object; msg?: string | undefined }[] = []
  const log: Logger = {
    debug: (obj, msg) => entries.push({ level: 'debug', obj, msg }),
    info: (obj, msg) => entries.push({ level: 'info', obj, msg }),
    warn: (obj, msg) => entries.push({ level: 'warn', obj, msg }),
    error: (obj, msg) => entries.push({ level: 'error', obj, msg }),
  }
  return { log, entries, warns: () => entries.filter((e) => e.level === 'warn') }
}

describe('measureClockOffset', () => {
  it('discards high-RTT outliers and returns the median offset of the fastest half', async () => {
    const plan = [
      { rtt: 90 },
      { rtt: 600, asym: 0.95 }, // slow, badly asymmetric — would skew the offset by ~+270 ms
      { rtt: 88 },
      { rtt: 92 },
      { rtt: 450, asym: 0.05 }, // slow the other way
      { rtt: 85 },
      { rtt: 91 },
      { rtt: 89 },
      { rtt: 500, asym: 0.9 },
      { rtt: 87 },
    ]
    const { opts, calls } = fakeServer(-223, plan)
    const m = await measureClockOffset({ ...opts, samples: 10 })
    expect(calls[0]).toBe('https://api.example.test/api/v3/time')
    expect(calls).toHaveLength(11) // warm-up + 10
    expect(m.samplesOk).toBe(10)
    expect(m.samplesKept).toBe(5)
    expect(Math.abs(m.offsetMs - -223)).toBeLessThanOrEqual(1)
    expect(m.uncertaintyMs).toBe(42.5)
  })

  it('throws when fewer than 3 samples succeed', async () => {
    const { opts } = fakeServer(0, [{ rtt: 50 }, { rtt: 50, fail: true }, { rtt: 50, fail: true }, { rtt: 50 }, { rtt: 50, fail: true }])
    await expect(measureClockOffset({ ...opts, samples: 5 })).rejects.toThrow(/only 2\/5/)
  })

  it('tolerates a failed warm-up', async () => {
    const { opts } = fakeServer(10, [{ rtt: 40 }, { rtt: 40 }, { rtt: 40 }], { rtt: 400, fail: true })
    const m = await measureClockOffset({ ...opts, samples: 3 })
    expect(Math.round(m.offsetMs)).toBe(10)
  })
})

describe('createClock', () => {
  it('uses CLOCK_OFFSET_MS when configured and never measures', async () => {
    const { opts, calls } = fakeServer(-500, [])
    const clock = await createClock({ configuredOffsetMs: -223, measure: opts, localNow: () => 10_000 })
    expect(calls).toHaveLength(0)
    expect(clock.source()).toBe('config')
    expect(clock.offsetMs()).toBe(-223)
    expect(clock.now()).toBe(10_000 - 223)
  })

  it('measures when unconfigured', async () => {
    const { opts } = fakeServer(-223, Array.from({ length: 10 }, () => ({ rtt: 90 })))
    const { log, entries } = capturingLogger()
    const clock = await createClock({ measure: opts, log, localNow: () => 0 })
    expect(clock.source()).toBe('measured')
    expect(clock.offsetMs()).toBe(-223)
    expect(entries.some((e) => e.level === 'info' && e.msg?.includes('measured'))).toBe(true)
  })

  it('falls back to 0 with a warning when measurement fails — never silently', async () => {
    const { opts } = fakeServer(0, Array.from({ length: 10 }, () => ({ rtt: 50, fail: true })))
    const { log, warns } = capturingLogger()
    const clock = await createClock({ measure: opts, log })
    expect(clock.source()).toBe('default')
    expect(clock.offsetMs()).toBe(0)
    expect(warns()).toHaveLength(1)
    expect(warns()[0]!.msg).toMatch(/assuming 0/)
  })

  it('warns when the offset exceeds 1 s', async () => {
    const { log, warns } = capturingLogger()
    const { opts } = fakeServer(0, [])
    await createClock({ configuredOffsetMs: 1_500, measure: opts, log })
    expect(warns().map((w) => w.msg)).toEqual([expect.stringMatching(/more than 1 s/)])
  })

  it('frameAge applies the offset: local clock 223 ms ahead, frame sent 280 ms "ago" locally → ~57 ms real age', async () => {
    const { opts } = fakeServer(0, [])
    const local = 1_760_000_000_500
    const clock = await createClock({ configuredOffsetMs: -223, measure: opts, localNow: () => local })
    const sendTime = local - 280
    expect(clock.frameAge(sendTime)).toBe(57)
    expect(clock.now()).toBe(local - 223)
  })
})
