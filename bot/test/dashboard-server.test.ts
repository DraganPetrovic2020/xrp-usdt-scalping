import { afterEach, describe, expect, it } from 'vitest'
import { ServerEventSchema, type ServerEvent } from '@xrp/shared'
import { DashboardServer, ds, toOwnFillEvent, toProbeEvent, toRoundTripEvent } from '../tools/dashboard-server.js'
import type { DashboardState } from '../tools/maker-probe-v3.js'

const STATE: DashboardState = {
  ts: 1_760_000_000_000,
  live: false,
  running: true,
  stopReason: null,
  startedAt: 1_759_999_000_000,
  durationMs: 14_400_000,
  targetRoundTrips: 30,
  streams: { market: true, private: true },
  hedge: { symbol: 'XRPUSDT', bid: 1.3612, ask: 1.3613 },
  pairs: [
    {
      symbol: 'XRPUSD1',
      quoteAsset: 'USD1',
      priceDecimals: 4,
      qtyDecimals: 2,
      fair: 1.360901234,
      bid: 1.359,
      ask: 1.364,
      pausedReason: null,
      quotes: [{ side: 'BUY', price: 1.3602, qty: 1.47, edgeBps: 5.1499, state: 'open' }],
    },
  ],
  exposure: { xrp: -0.0000001, usd: 0, maxUsd: 3.98, blocked: false },
  guard: { bidsOffMs: 0, asksOffMs: 0, triggers: 0, leaderTriggers: 0, momentumOn: false, leaderOn: false },
    quiet: { on: false, active: false, count: 0 },
    outage: { paused: false, forMs: 0, count: 0 },
  balances: { USDT: 10.5, XRP: 5.93 },
  totals: { quoteFills: 0, roundTrips: 0, realizedUsd: 0, meanPnlBps: null, meanEdgeAtFillBps: null, meanHedgeSlippageBps: null, hedgeDelayP50Ms: null, raceLost: 0, hedgeFailures: 0, rebalances: 0, placements: 4, cancels: 0 },
  verdict: 'paper run (no verdict)',
}

describe('dashboard wire conversion', () => {
  it('formats plain decimals, never "-0"', () => {
    expect(ds(1.36125, 4)).toBe('1.3613')
    expect(ds(-0.0000001, 4)).toBe('0.0000')
    expect(ds(-1.5, 2)).toBe('-1.50')
    expect(() => ds(Number.NaN, 2)).toThrow()
  })

  it('turns the engine state into a schema-valid probe snapshot', () => {
    const ev = toProbeEvent(STATE, 7)
    expect(ServerEventSchema.parse(ev)).toEqual(ev)
    expect(ev).toMatchObject({ mode: 'paper', seq: 7, hedge: { bid: '1.36120' }, exposure: { xrp: '0.0000' } })
    expect(ev.pairs[0]).toMatchObject({ fair: '1.360901', bid: '1.3590', quotes: [{ price: '1.3602', qty: '1.47', edgeBps: '5.15' }] })
  })

  it('converts round trips and fills', () => {
    const rt = toRoundTripEvent({ symbol: 'XRPUSDC', side: 'BUY', usd: 1.99, pnlUsd: -0.00052, pnlBps: -2.611, edgeAtFillBps: null, hedgeDelayMs: 486.4, hedgeSlippageBps: 1.1, jump: false, raceLost: true, smallLeftoverWait: false, netted: false }, 5)
    expect(ServerEventSchema.parse(rt)).toEqual(rt)
    expect(rt).toMatchObject({ pnlBps: '-2.61', edgeAtFillBps: null, hedgeDelayMs: 486 })
    const f = toOwnFillEvent({ kind: 'hedge', symbol: 'XRPUSDT', side: 'SELL', price: 1.3551, qty: 1.47, ts: 9 })
    expect(f).toMatchObject({ price: '1.3551', qty: '1.47' })
    expect(toOwnFillEvent({ kind: 'quote', symbol: 'X', side: 'BUY', price: 100, qty: 10, ts: 9 })).toMatchObject({ price: '100', qty: '10' })
  })
})

describe('dashboard server', () => {
  let server: DashboardServer | null = null
  afterEach(async () => {
    await server?.stop()
    server = null
  })

  const start = async (token: string | null, onStop = () => {}) => {
    const logs: string[] = []
    server = new DashboardServer({ port: 0, token, botVersion: 'test', getState: () => STATE, onStop, log: (m) => logs.push(m), snapshotEveryMs: 20 })
    const port = await server.start()
    return { port, logs, base: `http://127.0.0.1:${port}` }
  }

  /** Read SSE events from the stream until `n` have arrived. */
  async function readEvents(base: string, n: number, during?: () => void): Promise<ServerEvent[]> {
    const ac = new AbortController()
    const res = await fetch(`${base}/bot/stream`, { signal: ac.signal })
    expect(res.headers.get('content-type')).toBe('text/event-stream')
    const reader = res.body!.getReader()
    const dec = new TextDecoder()
    let buf = ''
    const out: ServerEvent[] = []
    let triggered = false
    while (out.length < n) {
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, i)
        buf = buf.slice(i + 2)
        const data = frame.split('\n').find((l) => l.startsWith('data: '))
        if (data) out.push(ServerEventSchema.parse(JSON.parse(data.slice(6))))
      }
      if (!triggered && out.length >= 3 && during) {
        triggered = true
        during()
      }
    }
    ac.abort()
    return out
  }

  it('sends hello, history and the latest snapshot on connect, then live events — all schema-valid', async () => {
    const { base } = await start(null)
    server!.logLine('info', 'before connect')
    server!.order({ type: 'probeOrder', ts: 1, action: 'placed', kind: 'quote', symbol: 'XRPUSD1', side: 'BUY', orderType: 'LIMIT_MAKER', price: '1.3600', qty: '1.47', reason: 'edge 5.10 bps from fair', clientOrderId: 'q1' })
    const evs = await readEvents(base, 8, () => {
      server!.fill(toOwnFillEvent({ kind: 'quote', symbol: 'XRPUSD1', side: 'BUY', price: 1.3602, qty: 1.47, ts: 1 }))
      server!.logLine('warn', 'after connect')
    })
    expect(evs.slice(0, 3).map((e) => e.type)).toEqual(['hello', 'probeHistory', 'probe'])
    const hist = evs[1] as Extract<ServerEvent, { type: 'probeHistory' }>
    expect(hist.logs.map((l) => l.msg)).toEqual(['before connect'])
    expect(hist.orders?.map((o) => o.clientOrderId)).toEqual(['q1'])
    const types = evs.slice(3).map((e) => e.type)
    expect(types).toContain('ownFill')
    expect(types).toContain('log')
  })

  it('stop needs the token; a wrong token is refused; other commands are not supported', async () => {
    let stops = 0
    const { base } = await start('s3cret', () => stops++)
    const post = (body: unknown, auth?: string) =>
      fetch(`${base}/bot/command`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify(body) })
    expect((await post({ cmd: 'stop' })).status).toBe(401)
    expect((await post({ cmd: 'stop' }, 'Bearer nope')).status).toBe(401)
    const start2 = await post({ cmd: 'start', mode: 'paper' }, 'Bearer s3cret')
    expect(start2.status).toBe(400)
    expect(await start2.json()).toMatchObject({ ok: false, error: expect.stringMatching(/not supported/) })
    expect(stops).toBe(0)
    const ok = await post({ cmd: 'stop' }, 'Bearer s3cret')
    expect(await ok.json()).toEqual({ ok: true })
    expect(stops).toBe(1)
  })

  it('without a token, commands are disabled', async () => {
    const { base } = await start(null)
    const res = await fetch(`${base}/bot/command`, { method: 'POST', headers: { Authorization: 'Bearer x' }, body: '{"cmd":"stop"}' })
    expect(res.status).toBe(403)
  })

  it('binds to localhost only and 404s anything else', async () => {
    const { base } = await start(null)
    expect((await fetch(`${base}/`)).status).toBe(404)
  })
})

describe('dashboard chart samples', () => {
  it('a sample carries every pair with its market, fair value and our OPEN quotes only', async () => {
    const { toSample } = await import('../tools/dashboard-server.js')
    const snap = toProbeEvent(
      {
        ...STATE,
        pairs: [
          {
            ...STATE.pairs[0]!,
            quotes: [
              { side: 'BUY', price: 1.3602, qty: 1.47, edgeBps: 5, state: 'open' },
              { side: 'SELL', price: 1.3616, qty: 1.46, edgeBps: 5, state: 'placing' },
            ],
          },
        ],
      },
      1,
    )
    const s = toSample(snap)
    expect(s).toEqual({ ts: snap.ts, hedge: { bid: '1.36120', ask: '1.36130' }, pairs: [{ symbol: 'XRPUSD1', bid: '1.3590', ask: '1.3640', fair: '1.360901', quoteBid: '1.3602', quoteAsk: null }] })
    expect(ServerEventSchema.parse({ type: 'probeHistory', points: [], roundTrips: [], fills: [], logs: [], samples: [s] })).toBeTruthy()
  })
})
