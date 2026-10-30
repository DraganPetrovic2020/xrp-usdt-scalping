import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { ServerEventSchema, type ServerEvent } from '@xrp/shared'
import { BotService, type ChildHandle, type LaunchSpec, type RunExit } from '../tools/bot-service.js'
import { DashboardServer } from '../tools/dashboard-server.js'
import type { AccountRead } from '../tools/holdings.js'
import type { DashboardState } from '../tools/maker-probe-v3.js'

const TOKEN = 'svc-token'

function state(live: boolean): DashboardState {
  return {
    ts: Date.now(),
    live,
    running: true,
    stopReason: null,
    startedAt: Date.now(),
    durationMs: 3_600_000,
    targetRoundTrips: 30,
    streams: { market: true, private: true },
    hedge: { symbol: 'XRPUSDT', bid: 1.3612, ask: 1.3613 },
    pairs: [],
    exposure: { xrp: 0, usd: 0, maxUsd: 0, blocked: false },
    guard: { bidsOffMs: 0, asksOffMs: 0, triggers: 0, leaderTriggers: 0, momentumOn: false, leaderOn: false },
    quiet: { on: false, active: false, count: 0 },
    outage: { paused: false, forMs: 0, count: 0 },
    balances: {},
    totals: { quoteFills: 0, roundTrips: 0, realizedUsd: 0, meanPnlBps: null, meanEdgeAtFillBps: null, meanHedgeSlippageBps: null, hedgeDelayP50Ms: null, raceLost: 0, hedgeFailures: 0, rebalances: 0, placements: 0, cancels: 0 },
    verdict: '',
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port
      s.close(() => resolve(p))
    })
  })
}

/** A fake run: a real DashboardServer on the child port, with an exit the test controls. */
class FakeRun implements ChildHandle {
  pid = 4242
  dash: DashboardServer | null = null
  private exitCb: ((r: RunExit) => void) | null = null
  constructor(spec: LaunchSpec) {
    this.dash = new DashboardServer({ port: spec.childPort, token: null, botVersion: 'child', getState: () => state(spec.live), onStop: () => {}, log: () => {}, snapshotEveryMs: 20 })
    void this.dash.start()
  }
  onExit(cb: (r: RunExit) => void): void {
    this.exitCb = cb
  }
  async exit(r: RunExit): Promise<void> {
    await this.dash?.stop()
    this.exitCb?.(r)
  }
}

async function collect(base: string, until: (evs: ServerEvent[]) => boolean, timeoutMs = 5_000): Promise<ServerEvent[]> {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  const out: ServerEvent[] = []
  try {
    const res = await fetch(`${base}/bot/stream`, { signal: ac.signal })
    const reader = res.body!.getReader()
    const dec = new TextDecoder()
    let buf = ''
    while (!until(out)) {
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf
          .slice(0, i)
          .split('\n')
          .find((l) => l.startsWith('data: '))
        buf = buf.slice(i + 2)
        if (data) out.push(ServerEventSchema.parse(JSON.parse(data.slice(6))))
      }
    }
  } catch {
    // timed out: return what arrived
  } finally {
    clearTimeout(t)
    ac.abort()
  }
  return out
}

const until = async (cond: () => boolean, ms = 5_000) => {
  const end = Date.now() + ms
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20))
  expect(cond()).toBe(true)
}

describe('bot service', () => {
  let service: BotService | null = null
  const runs: FakeRun[] = []
  afterEach(async () => {
    await service?.close()
    service = null
    for (const r of runs.splice(0)) await r.dash?.stop()
  })

  async function setup(over: { token?: string | null; allowLive?: boolean; readAccount?: (() => Promise<AccountRead>) | null; log?: (m: string) => void } = {}) {
    const childPort = await freePort()
    const launched: LaunchSpec[] = []
    let stopRequests = 0
    let stopPending = false
    service = new BotService({
      port: 0,
      childPort,
      token: over.token === undefined ? TOKEN : over.token,
      allowLive: over.allowLive ?? false,
      launch: (spec) => {
        launched.push(spec)
        const r = new FakeRun(spec)
        runs.push(r)
        return r
      },
      requestChildStop: () => {
        stopRequests++
        stopPending = true
      },
      clearChildStop: () => {
        stopPending = false
      },
      log: over.log ?? (() => {}),
      retryMs: 50,
      adoptedGoneMs: 300,
      readAccount: over.readAccount ?? null,
      holdingsEveryMs: 50,
    })
    const port = await service.start()
    const base = `http://127.0.0.1:${port}`
    const post = (body: unknown, auth = `Bearer ${TOKEN}`) =>
      fetch(`${base}/bot/command`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth }, body: JSON.stringify(body) })
    return { base, post, launched, childPort, stops: () => stopRequests, stopPending: () => stopPending }
  }

  it('on connect: hello, an idle service state and the holdings', async () => {
    const { base } = await setup()
    const evs = await collect(base, (e) => e.length >= 3)
    expect(evs.map((e) => e.type)).toEqual(['hello', 'service', 'holdings'])
    expect(evs[1]).toMatchObject({ state: 'idle', allowLive: false, commandsEnabled: true, run: null, lastRun: null })
  })

  it('starts a paper run with the defaults, relays its stream, and refuses a second start', async () => {
    const { base, post, launched } = await setup()
    const res = await post({ cmd: 'start', mode: 'paper' })
    expect(await res.json()).toEqual({ ok: true })
    expect(launched).toEqual([expect.objectContaining({ live: false, hours: 4, roundTrips: 30, orderUsd: 2, guard: false, pairs: ['XRPUSD1', 'XRPUSDC'], earlyWarning: false, quietHourly: false })])
    await until(() => service!.state === 'running')
    const evs = await collect(base, (e) => e.some((x) => x.type === 'probe'))
    expect(evs.filter((e) => e.type === 'hello')).toHaveLength(1) // the run's own hello is dropped
    expect(evs.some((e) => e.type === 'probeHistory')).toBe(true)
    expect(evs.find((e) => e.type === 'probe')).toMatchObject({ mode: 'paper' })
    const again = await post({ cmd: 'start', mode: 'paper' })
    expect(again.status).toBe(409)
    expect(launched).toHaveLength(1)
  })

  it('live is refused unless ALLOW_LIVE; allowed when it is', async () => {
    const a = await setup({ allowLive: false })
    const res = await a.post({ cmd: 'start', mode: 'live', hours: 1, roundTrips: 10 })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ ok: false, error: expect.stringMatching(/ALLOW_LIVE=true/) })
    expect(a.launched).toEqual([])
    await service!.close()
    const b = await setup({ allowLive: true })
    expect((await b.post({ cmd: 'start', mode: 'live', hours: 1, roundTrips: 10 })).status).toBe(200)
    expect(b.launched).toEqual([expect.objectContaining({ live: true, hours: 1, roundTrips: 10, orderUsd: 2 })])
    await b.post({ cmd: 'stop' })
    await runs.at(-1)!.exit({ code: 0, verdict: null, error: null })
    expect((await b.post({ cmd: 'start', mode: 'paper', orderUsd: 7.5, guard: true, pairs: ['XRPUSD1'], earlyWarning: true, quietHourly: true })).status).toBe(200)
    expect(b.launched.at(-1)).toMatchObject({ orderUsd: 7.5, guard: true, pairs: ['XRPUSD1'], earlyWarning: true, quietHourly: true })
    expect(service!.run).toMatchObject({ orderUsd: 7.5, guard: true, pairs: ['XRPUSD1'], earlyWarning: true, quietHourly: true })
  })

  it('stop asks the run to stop (re-asking while it winds down), then the exit returns the service to idle with the result', async () => {
    const { post, stops, stopPending } = await setup()
    await post({ cmd: 'start', mode: 'paper' })
    await until(() => service!.state === 'running')
    expect((await post({ cmd: 'stop' })).status).toBe(200)
    expect(service!.state).toBe('stopping')
    expect(stops()).toBe(1)
    expect(stopPending()).toBe(true)
    await runs[0]!.exit({ code: 0, verdict: 'paper run (no verdict)', error: null })
    expect(service!.state).toBe('idle')
    expect(stopPending()).toBe(false) // no stale stop request left for a later run
    expect(service!.serviceEvent()).toMatchObject({ run: null, lastRun: { mode: 'paper', exitCode: 0, verdict: 'paper run (no verdict)' } })
    expect((await post({ cmd: 'stop' })).status).toBe(409)
  })

  it('a run that dies on its own is reported with its error', async () => {
    const { post } = await setup()
    await post({ cmd: 'start', mode: 'paper' })
    await runs[0]!.exit({ code: 1, verdict: null, error: 'maker-probe-v3 failed: boom' })
    expect(service!.serviceEvent()).toMatchObject({ state: 'idle', lastRun: { exitCode: 1, error: 'maker-probe-v3 failed: boom' } })
  })

  it('commands need the token; without one they are disabled', async () => {
    const a = await setup()
    expect((await a.post({ cmd: 'start', mode: 'paper' }, 'Bearer wrong')).status).toBe(401)
    expect(a.launched).toEqual([])
    await service!.close()
    const b = await setup({ token: null })
    expect((await b.post({ cmd: 'start', mode: 'paper' })).status).toBe(403)
  })

  it('adopts a run already listening on the child port, and lets it go once it is unreachable', async () => {
    const childPort = await freePort()
    const orphan = new DashboardServer({ port: childPort, token: null, botVersion: 'child', getState: () => state(true), onStop: () => {}, log: () => {} })
    await orphan.start()
    let launches = 0
    service = new BotService({ port: 0, childPort, token: TOKEN, allowLive: false, launch: () => (launches++, null as never), requestChildStop: () => {}, clearChildStop: () => {}, log: () => {}, retryMs: 50, adoptedGoneMs: 300 })
    await service.start()
    expect(service.state).toBe('running')
    expect(service.run).toMatchObject({ mode: 'live', adopted: true, pid: null })
    expect(launches).toBe(0) // never restarted
    await orphan.stop()
    await until(() => service!.state === 'idle')
  })

  it('holdings: read on a timer, idle or running; the reading at a run start is the baseline for the change', async () => {
    let usdt = 5
    let reads = 0
    const readAccount = async (): Promise<AccountRead> => {
      reads++
      return { ts: Date.now(), balances: { XRP: { free: 3, locked: 1.5 }, USDT: { free: usdt, locked: 0 } }, prices: { XRP: 1.4, USDT: 1, USD1: 1, USDC: 1 } }
    }
    const { base, post } = await setup({ readAccount })
    const idle = await collect(base, (evs) => evs.some((e) => e.type === 'holdings' && e.ts > 0))
    const h = idle.find((e) => e.type === 'holdings' && e.ts > 0)
    expect(h).toMatchObject({ since: null, changeUsd: null, assets: expect.arrayContaining([expect.objectContaining({ asset: 'XRP', total: '4.500000' })]) })
    expect((await post({ cmd: 'start', mode: 'paper' })).status).toBe(200)
    usdt = 5.25
    const seen = await collect(base, (evs) => evs.some((e) => e.type === 'holdings' && e.changeUsd !== null && Number(e.changeUsd) > 0.2))
    const last = seen.filter((e) => e.type === 'holdings').at(-1)
    expect(last).toMatchObject({ changeUsd: '0.2500', since: expect.any(Number) })
    expect(reads).toBeGreaterThanOrEqual(2)
  })

  it('holdings without keys: the stream says why', async () => {
    const { base } = await setup()
    const evs = await collect(base, (e) => e.some((x) => x.type === 'holdings'))
    expect(evs.find((e) => e.type === 'holdings')).toMatchObject({ ts: 0, error: expect.stringContaining('no MEXC API keys') })
  })

  it('STOP writes the stop request before anything is logged (a frozen console cannot delay it)', async () => {
    const order: string[] = []
    const { post, stops } = await setup({ log: (m) => order.push(`log:${m.split(':')[0]} stops=${stops()}`) })
    expect((await post({ cmd: 'start', mode: 'paper' })).status).toBe(200)
    await until(() => service!.state === 'running')
    expect((await post({ cmd: 'stop' })).status).toBe(200)
    expect(order.find((l) => l.startsWith('log:STOP requested'))).toBe('log:STOP requested stops=1')
  })
})
