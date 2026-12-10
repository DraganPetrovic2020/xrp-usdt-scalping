import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MexcRestClient, RestError } from '../src/exchange/mexc-spot/rest-client.js'
import type { RawFrame } from '../src/exchange/types.js'
import type { Logger } from '../src/util/logger.js'

const BASE = 'https://api.example.test'
const DEPTH_PATH = '/api/v3/depth?symbol=XRPUSDT&limit=5000'
const GOOD = JSON.stringify({
  lastUpdateId: 11532779563,
  bids: [
    ['1.3406', '1842.92'],
    ['1.3405', '10'],
  ],
  asks: [['1.3409', '348.35']],
  timestamp: 1791479117362,
})

type Step = { status?: number; body?: string; hang?: boolean; throws?: string }

/** Scripted fetch: each call consumes the next step. `hang` never resolves until aborted. */
function scriptedFetch(steps: Step[]) {
  const calls: string[] = []
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push(String(url))
    const s = steps[calls.length - 1] ?? steps[steps.length - 1]!
    if (s.throws) throw new TypeError(s.throws)
    if (s.hang) {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    }
    return new Response(s.body ?? '', { status: s.status ?? 200 })
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

function capturingLogger() {
  const warns: object[] = []
  const log: Logger = { debug() {}, info() {}, warn: (o) => warns.push(o), error() {} }
  return { log, warns }
}

function client(steps: Step[], extra: Partial<ConstructorParameters<typeof MexcRestClient>[0]> = {}) {
  const f = scriptedFetch(steps)
  const cap = capturingLogger()
  const raws: RawFrame[] = []
  const c = new MexcRestClient({ baseUrl: `${BASE}/`, fetchFn: f.fetchFn, random: () => 0.5, log: cap.log, ...extra })
  c.onRaw((r) => raws.push(r))
  return { c, raws, ...f, ...cap }
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_760_000_000_000 })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('MexcRestClient.getDepthSnapshot', () => {
  it('success: parses with Dec and bigint, emits the raw body first', async () => {
    const order: string[] = []
    const h = client([{ body: GOOD }])
    h.c.onRaw(() => order.push('raw'))
    const snap = await h.c.getDepthSnapshot('XRPUSDT', 5000).then((s) => {
      order.push('resolved')
      return s
    })

    expect(h.calls).toEqual([BASE + DEPTH_PATH])
    expect(snap.symbol).toBe('XRPUSDT')
    expect(snap.lastUpdateId).toBe(11532779563n)
    expect(snap.bids.map((l) => [l.price.toFixed(), l.qty.toFixed()])).toEqual([
      ['1.3406', '1842.92'],
      ['1.3405', '10'],
    ])
    expect(snap.asks[0]!.price.toFixed()).toBe('1.3409')
    expect(order).toEqual(['raw', 'resolved'])
    expect(h.raws).toEqual([
      { connId: 0, recvTs: 1_760_000_000_000, source: 'rest', kind: 'text', data: GOOD, meta: { path: DEPTH_PATH } },
    ])
  })

  it('timeout: aborts each attempt after timeoutMs and fails with kind timeout', async () => {
    const h = client([{ hang: true }], { timeoutMs: 5_000, retries: 0 })
    const p = h.c.getDepthSnapshot('XRPUSDT', 5000)
    const assertion = expect(p).rejects.toMatchObject({ kind: 'timeout', details: { attempts: 1, retryable: true } })
    await vi.advanceTimersByTimeAsync(4_999)
    expect(h.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await assertion
    expect(h.raws).toEqual([]) // nothing received, nothing recorded
  })

  it.each([
    ['invalid JSON', '{"lastUpdateId":1,"bids":[['],
    ['wrong shape', '{"lastUpdateId":"x","bids":[],"asks":[]}'],
    ['non-decimal price', '{"lastUpdateId":1,"bids":[["NaN","1"]],"asks":[]}'],
    ['float qty as number', '{"lastUpdateId":1,"bids":[[1.5,"1"]],"asks":[]}'],
    ['unsafe lastUpdateId', '{"lastUpdateId":9007199254740993,"bids":[],"asks":[]}'],
  ])('malformed response (%s): RestError kind malformed, raw body still recorded', async (_n, body) => {
    const h = client([{ body }], { retries: 0 })
    await expect(h.c.getDepthSnapshot('XRPUSDT', 5000)).rejects.toMatchObject({ kind: 'malformed' })
    expect(h.raws.map((r) => r.data)).toEqual([body])
  })

  it('retry then succeed: waits 500 ms, 1 s between attempts and returns the good snapshot', async () => {
    const h = client([{ status: 503, body: 'busy' }, { throws: 'ECONNRESET' }, { body: GOOD }])
    const p = h.c.getDepthSnapshot('XRPUSDT', 5000)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(499)
    expect(h.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.calls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.calls).toHaveLength(3)
    await expect(p).resolves.toMatchObject({ lastUpdateId: 11532779563n })
    expect(h.warns).toHaveLength(2)
    expect(h.raws.map((r) => r.data)).toEqual(['busy', GOOD]) // the network error had no body
  })

  it('retry then fail: 4 attempts (500 ms, 1 s, 2 s waits), then rejects with the last error', async () => {
    const h = client([{ status: 502, body: 'bad gateway' }])
    const p = h.c.getDepthSnapshot('XRPUSDT', 5000)
    const assertion = expect(p).rejects.toMatchObject({ kind: 'http', details: { status: 502, attempts: 4, retryable: true } })
    await vi.advanceTimersByTimeAsync(500 + 1_000 + 2_000)
    await assertion
    expect(h.calls).toHaveLength(4)
    expect(h.warns).toHaveLength(3)
  })

  it('retries HTTP 429', async () => {
    const h = client([{ status: 429, body: 'slow down' }, { body: GOOD }])
    const p = h.c.getDepthSnapshot('XRPUSDT', 5000)
    await vi.advanceTimersByTimeAsync(500)
    await expect(p).resolves.toBeDefined()
    expect(h.calls).toHaveLength(2)
  })

  it('does not retry other 4xx client errors', async () => {
    const h = client([{ status: 400, body: '{"code":-1121,"msg":"Invalid symbol."}' }])
    await expect(h.c.getDepthSnapshot('NOPE', 5000)).rejects.toMatchObject({ kind: 'http', details: { status: 400, attempts: 1, retryable: false } })
    expect(h.calls).toHaveLength(1)
  })

  it('jitter stays within ±20% and the 2 s cap is a ceiling', async () => {
    const h = client([{ status: 500, body: 'x' }], { random: () => 0.999999 })
    const p = h.c.getDepthSnapshot('XRPUSDT', 5000)
    const assertion = expect(p).rejects.toBeInstanceOf(RestError)
    await vi.advanceTimersByTimeAsync(599) // first wait = 600 ms at +20%
    expect(h.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.calls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_200) // second wait = 1 200 ms
    expect(h.calls).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(2_000) // third wait: 2 400 jittered → capped at 2 000
    expect(h.calls).toHaveLength(4)
    await assertion
  })
})
