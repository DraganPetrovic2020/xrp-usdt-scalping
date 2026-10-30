/**
 * Bot service (TOOL): the always-on process the dashboard talks to. Starts and stops maker-probe-v3 runs.
 *
 *   cd bot && node --import tsx tools/bot-service.ts
 *
 *   GET  /bot/stream    SSE: `hello`, `service` (state, allowLive, current/last run), `holdings`, then — while a run is
 *                       active — everything the run itself streams (its own `hello` is dropped), relayed per client.
 *
 * Holdings: with MEXC keys in bot/.env, the account (free + locked per coin, ≈ USD) is read every 3 s, idle or running
 * (read-only: GET /api/v3/account and public prices). The reading at a run's start is the baseline for "change".
 *   POST /bot/command   Bearer BOT_CONTROL_TOKEN.  {"cmd":"start","mode":"paper"|"live","hours"?,"roundTrips"?,"orderUsd"?,"guard"?,"pairs"?,"earlyWarning"?,"quietHourly"?}
 *                       {"cmd":"stop"}
 *
 * Safety:
 *   - live starts need ALLOW_LIVE=true in bot/.env; every command needs the token; one run at a time;
 *   - the service never starts or resumes a run on its own — not even after a restart;
 *   - a run is a separate process (the unchanged probe, its own dashboard on SERVICE_CHILD_PORT, default 8788);
 *     stop = the probe's own clean shutdown via bot/data/STOP (re-requested every 2 s until it exits, removed once it
 *     has); the service never kills a run;
 *   - a run found already listening on the child port at service start (service restarted mid-run) is adopted:
 *     shown and stoppable, never restarted;
 *   - commands act first and log afterwards, and console output goes through a separate thread: a console window
 *     frozen by a click (Windows QuickEdit, title "Select …") can no longer delay a STOP or the reply to the dashboard.
 *     service.log gets every line at once either way.
 *
 * Binds to 127.0.0.1 only.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { CommandSchema, PROTOCOL_VERSION, type CommandResult, type ServiceEvent, type ServiceLastRun, type ServiceRun } from '@xrp/shared'
import { fail, json, readBody, sse, tokenMatches } from './dashboard-server.js'
import { accountReader, toHoldingsEvent, type AccountRead } from './holdings.js'
import { measureServerOffset, SignedClient } from './maker-probe.js'

export interface LaunchSpec {
  live: boolean
  hours: number
  roundTrips: number
  orderUsd: number
  /** Momentum guard switch (--guard). */
  guard: boolean
  /** Pairs to quote (--pairs). */
  pairs: string[]
  /** Binance early-warning switch (--early-warning). */
  earlyWarning: boolean
  /** Hourly quiet-window switch (--quiet-hourly). */
  quietHourly: boolean
  childPort: number
}

export interface RunExit {
  code: number | null
  verdict: string | null
  error: string | null
}

export interface ChildHandle {
  pid: number | null
  /** Called once when the run's process exits. */
  onExit(cb: (r: RunExit) => void): void
}

export interface ServiceOptions {
  port: number
  childPort: number
  token: string | null
  allowLive: boolean
  launch: (spec: LaunchSpec) => ChildHandle
  /** Ask the running probe to stop cleanly (the STOP file). Idempotent. */
  requestChildStop: () => void
  /** Withdraw the stop request once the run has exited, so no stale request is left for a later run. */
  clearChildStop: () => void
  log: (msg: string) => void
  /** Retry interval for child connections (ms). */
  retryMs?: number
  /** An adopted run is considered gone after this long unreachable (ms). */
  adoptedGoneMs?: number
  /** Reads the account (read-only); null = no keys, no holdings. */
  readAccount?: (() => Promise<AccountRead>) | null
  /** Holdings refresh interval (ms). */
  holdingsEveryMs?: number
}

export const DEFAULT_HOURS = 4
export const DEFAULT_ROUND_TRIPS = 30
export const DEFAULT_ORDER_USD = 2
export const DEFAULT_PAIRS = ['XRPUSD1', 'XRPUSDC']
export const HOLDINGS_EVERY_MS = 3_000
/** A reading older than this is not used as a run's baseline: the next one is. */
const BASELINE_MAX_AGE_MS = 10_000

type State = ServiceEvent['state']

export class BotService {
  state: State = 'idle'
  run: ServiceRun | null = null
  lastRun: ServiceLastRun | null = null
  private child: ChildHandle | null = null
  private runId = 0
  private server: Server | null = null
  private readonly clients = new Set<ServerResponse>()
  private timers: NodeJS.Timeout[] = []
  private closed = false
  private holdingsNow: AccountRead | null = null
  private holdingsStart: AccountRead | null = null
  /** Take the next reading as the baseline (a run started without a fresh one). */
  private baselinePending = false
  private holdingsError: string | null = null
  private holdingsTimer: NodeJS.Timeout | null = null

  constructor(private readonly o: ServiceOptions) {}

  private get retryMs(): number {
    return this.o.retryMs ?? 1_000
  }

  /** Listen, then adopt a run that is already up on the child port (service restarted mid-run). */
  async start(): Promise<number> {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => this.handle(req, res))
      server.once('error', reject)
      server.listen(this.o.port, '127.0.0.1', () => {
        this.server = server
        resolve((server.address() as AddressInfo).port)
      })
    })
    this.timers.push(setInterval(() => this.clients.forEach((c) => c.write(': keep-alive\n\n')), 15_000))
    this.timers.push(
      setInterval(() => {
        if (this.state === 'stopping' && this.child) this.o.requestChildStop() // the probe may have been starting
        this.broadcastService()
      }, 2_000),
    )
    if (this.o.readAccount) void this.pollHoldings()
    else this.holdingsError = 'no MEXC API keys in bot/.env: holdings are not read'
    const hello = await this.childHello(this.retryMs * 2)
    if (hello) {
      this.markBaseline()
      const runId = ++this.runId
      this.run = { mode: hello.mode, hours: 0, roundTrips: 0, startedAt: Date.now(), pid: null, adopted: true }
      this.state = 'running'
      this.o.log(`found a ${hello.mode} run already active on port ${this.o.childPort}: adopted (it can be stopped, never restarted)`)
      void this.watch(runId)
    }
    return port
  }

  async close(): Promise<void> {
    this.closed = true
    this.timers.forEach((t) => clearInterval(t))
    if (this.holdingsTimer) clearTimeout(this.holdingsTimer)
    for (const c of this.clients) c.end()
    this.clients.clear()
    this.server?.closeAllConnections()
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()))
  }

  /** Resolves when no run launched by this service is active (or after `timeoutMs`). */
  async waitIdle(timeoutMs: number): Promise<boolean> {
    const until = Date.now() + timeoutMs
    while (this.state !== 'idle' && this.child && Date.now() < until) await sleep(250)
    return this.state === 'idle' || !this.child
  }

  serviceEvent(): ServiceEvent {
    return { type: 'service', state: this.state, allowLive: this.o.allowLive, commandsEnabled: this.o.token !== null, run: this.run, lastRun: this.lastRun }
  }

  holdingsEvent() {
    return toHoldingsEvent(this.holdingsNow, this.holdingsStart, this.holdingsError)
  }

  /* ---------- holdings ---------- */

  /** One reading, then the next one after the interval (never two at once). */
  private async pollHoldings(): Promise<void> {
    try {
      this.holdingsNow = await this.o.readAccount!()
      if (this.holdingsError) this.o.log('holdings: account readable again')
      this.holdingsError = null
      if (this.baselinePending) {
        this.holdingsStart = this.holdingsNow
        this.baselinePending = false
      }
    } catch (err) {
      const msg = `could not read the account: ${err instanceof Error ? err.message : String(err)}`
      if (msg !== this.holdingsError) this.o.log(`holdings: ${msg}`)
      this.holdingsError = msg
    }
    if (this.closed) return
    this.broadcast(this.holdingsEvent())
    this.holdingsTimer = setTimeout(() => void this.pollHoldings(), this.o.holdingsEveryMs ?? HOLDINGS_EVERY_MS)
  }

  /** A run starts: the latest reading is the baseline if it is fresh, else the next one. */
  private markBaseline(): void {
    const fresh = this.holdingsNow && Date.now() - this.holdingsNow.ts <= BASELINE_MAX_AGE_MS
    this.holdingsStart = fresh ? this.holdingsNow : null
    this.baselinePending = !fresh
  }

  /* ---------- commands ---------- */

  startRun(cmd: { mode: 'paper' | 'live'; hours?: number; roundTrips?: number; orderUsd?: number; guard?: boolean; pairs?: string[]; earlyWarning?: boolean; quietHourly?: boolean }): { status: number; result: CommandResult } {
    if (this.state !== 'idle') return { status: 409, result: fail(`a run is already ${this.state}`) }
    if (cmd.mode === 'live' && !this.o.allowLive) return { status: 403, result: fail('live trading is disabled: set ALLOW_LIVE=true in bot/.env and restart the service') }
    const hours = cmd.hours ?? DEFAULT_HOURS
    const roundTrips = cmd.roundTrips ?? DEFAULT_ROUND_TRIPS
    const orderUsd = cmd.orderUsd ?? DEFAULT_ORDER_USD
    const guard = cmd.guard ?? false
    const pairs = cmd.pairs ?? DEFAULT_PAIRS
    const earlyWarning = cmd.earlyWarning ?? false
    const quietHourly = cmd.quietHourly ?? false
    let child: ChildHandle
    try {
      child = this.o.launch({ live: cmd.mode === 'live', hours, roundTrips, orderUsd, guard, pairs, earlyWarning, quietHourly, childPort: this.o.childPort })
    } catch (err) {
      return { status: 500, result: fail(`could not start the run: ${String(err)}`) }
    }
    const runId = ++this.runId
    this.markBaseline()
    this.child = child
    this.run = { mode: cmd.mode, hours, roundTrips, orderUsd, guard, pairs, earlyWarning, quietHourly, startedAt: Date.now(), pid: child.pid, adopted: false }
    this.state = 'starting'
    this.o.log(`START ${cmd.mode.toUpperCase()} run (pid ${child.pid ?? '?'}): ${pairs.join(' + ')}, $${orderUsd} quotes, momentum guard ${guard ? 'ON' : 'off'}, early warning ${earlyWarning ? 'ON' : 'off'}, quiet window ${quietHourly ? 'ON' : 'off'}, ${roundTrips > 0 ? `until ${roundTrips} round trips, ` : ''}at most ${hours} h`)
    child.onExit((r) => this.finish(runId, r))
    this.broadcastService()
    void this.watch(runId)
    return { status: 200, result: { ok: true } }
  }

  stopRun(): { status: number; result: CommandResult } {
    if (this.state === 'idle') return { status: 409, result: fail('no run is active') }
    if (this.state !== 'stopping') {
      this.state = 'stopping'
      this.o.requestChildStop() // act before logging: nothing may delay the stop request
      this.broadcastService()
      this.o.log('STOP requested: the run is cancelling its quotes and flattening')
    }
    return { status: 200, result: { ok: true } }
  }

  private finish(runId: number, r: RunExit): void {
    if (runId !== this.runId || !this.run) return
    this.lastRun = { mode: this.run.mode, startedAt: this.run.startedAt, endedAt: Date.now(), exitCode: r.code, verdict: r.verdict, error: r.error }
    this.o.log(`run finished (exit ${r.code ?? '?'})${r.verdict ? `: ${r.verdict}` : ''}${r.error ? ` — ${r.error}` : ''}`)
    this.run = null
    this.child = null
    this.state = 'idle'
    this.o.clearChildStop()
    this.broadcastService()
  }

  /* ---------- child connection ---------- */

  /** Connect once to the child's stream and return its hello (null if nothing is listening). */
  private async childHello(timeoutMs: number): Promise<{ mode: 'paper' | 'live' } | null> {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), timeoutMs)
    try {
      const res = await fetch(`http://127.0.0.1:${this.o.childPort}/bot/stream`, { signal: ac.signal })
      if (!res.ok || !res.body) return null
      for await (const frame of frames(res.body)) {
        const ev = parseFrame(frame)
        if (ev?.type === 'hello') return { mode: ev.mode === 'live' ? 'live' : 'paper' }
      }
      return null
    } catch {
      return null
    } finally {
      clearTimeout(t)
      ac.abort()
    }
  }

  /** Track the run: `starting` → `running` once its stream answers; an adopted run that stays unreachable is over. */
  private async watch(runId: number): Promise<void> {
    let unreachableSince: number | null = null
    while (!this.closed && runId === this.runId && this.state !== 'idle') {
      const hello = await this.childHello(this.retryMs * 3)
      if (runId !== this.runId) return
      if (hello) {
        unreachableSince = null
        if (this.state === 'starting') {
          this.state = 'running'
          this.broadcastService()
        }
      } else if (this.run?.adopted) {
        unreachableSince ??= Date.now()
        if (Date.now() - unreachableSince >= (this.o.adoptedGoneMs ?? 10_000)) {
          this.finish(runId, { code: null, verdict: null, error: null })
          return
        }
      }
      await sleep(this.state === 'running' ? this.retryMs * 5 : this.retryMs)
    }
  }

  /** Relay the active run's stream to one dashboard client, reconnecting as runs come and go. */
  private async relay(client: ServerResponse, gone: AbortSignal): Promise<void> {
    while (!gone.aborted && !this.closed) {
      if (this.state === 'idle') {
        await sleep(this.retryMs / 2)
        continue
      }
      try {
        const res = await fetch(`http://127.0.0.1:${this.o.childPort}/bot/stream`, { signal: gone })
        if (res.ok && res.body) {
          for await (const frame of frames(res.body)) {
            if (/^event: hello$/m.test(frame)) continue // the client already has the service's hello
            client.write(`${frame}\n\n`)
          }
        }
      } catch {
        // child not up yet, restarting, or the client left
      }
      await sleep(this.retryMs)
    }
  }

  /* ---------- HTTP ---------- */

  private broadcastService(): void {
    this.broadcast(this.serviceEvent())
  }

  private broadcast(ev: Parameters<typeof sse>[0]): void {
    const frame = sse(ev)
    for (const c of this.clients) c.write(frame)
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/bot/stream') return this.openStream(res)
    if (req.method === 'POST' && url.pathname === '/bot/command') return void this.command(req, res)
    json(res, 404, fail('not found'))
  }

  private openStream(res: ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    res.write(sse({ type: 'hello', v: PROTOCOL_VERSION, botVersion: 'bot-service', mode: this.run?.mode ?? 'paper', halted: false }))
    res.write(sse(this.serviceEvent()))
    res.write(sse(this.holdingsEvent()))
    this.clients.add(res)
    const ac = new AbortController()
    res.on('close', () => {
      this.clients.delete(res)
      ac.abort()
    })
    void this.relay(res, ac.signal)
  }

  private async command(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.o.token) return json(res, 403, fail('commands disabled: set BOT_CONTROL_TOKEN in bot/.env'))
    if (!tokenMatches(req.headers.authorization, this.o.token)) return json(res, 401, fail('unauthorized'))
    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch {
      return json(res, 400, fail('invalid JSON'))
    }
    const cmd = CommandSchema.safeParse(body)
    if (!cmd.success) return json(res, 400, fail('invalid command'))
    const out = cmd.data.cmd === 'start' ? this.startRun(cmd.data) : cmd.data.cmd === 'stop' ? this.stopRun() : { status: 400, result: fail(`'${cmd.data.cmd}' is not supported`) }
    json(res, out.status, out.result)
  }
}

/* ================= SSE frame reading ================= */

async function* frames(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buf += dec.decode(value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, i)
        buf = buf.slice(i + 2)
        if (frame && !frame.startsWith(':')) yield frame
      }
    }
  } finally {
    reader.releaseLock()
  }
}

function parseFrame(frame: string): { type?: string; mode?: string } | null {
  const data = frame.split('\n').find((l) => l.startsWith('data: '))
  try {
    return data ? (JSON.parse(data.slice(6)) as { type?: string; mode?: string }) : null
  } catch {
    return null
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/* ================= CLI ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STOP_FILE = path.join(BOT_ROOT, 'data', 'STOP')
const LOG_DIR = path.join(BOT_ROOT, 'data', 'service')

/** The real launcher: the unchanged probe as a plain-node child process (Ctrl+C reaches it, cleanup runs). */
export function launchProbe(spec: LaunchSpec, log: (m: string) => void): ChildHandle {
  const args = [
    '--import',
    'tsx',
    'tools/maker-probe-v3.ts',
    ...(spec.live ? ['--live'] : []),
    '--hours',
    String(spec.hours),
    '--round-trips',
    String(spec.roundTrips),
    '--order-usd',
    String(spec.orderUsd),
    ...(spec.guard ? ['--guard'] : []),
    '--pairs',
    spec.pairs.join(','),
    ...(spec.earlyWarning ? ['--early-warning'] : []),
    ...(spec.quietHourly ? ['--quiet-hourly'] : []),
  ]
  const child = spawn(process.execPath, args, {
    cwd: BOT_ROOT,
    env: { ...process.env, DASHBOARD_PORT: String(spec.childPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const runLog = path.join(LOG_DIR, 'runs.log')
  const tail: string[] = []
  let verdict: string | null = null
  let errBuf = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    appendFileSync(runLog, chunk)
    errBuf += chunk
    const lines = errBuf.split('\n')
    errBuf = lines.pop() ?? ''
    for (const l of lines) if (l.trim()) tail.push(l.trim())
    if (tail.length > 20) tail.splice(0, tail.length - 20)
  })
  let outBuf = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    outBuf += chunk
    const lines = outBuf.split('\n')
    outBuf = lines.pop() ?? ''
    for (const l of lines) {
      if (!l.startsWith('[maker-probe-v3] ')) continue
      try {
        verdict = (JSON.parse(l.slice('[maker-probe-v3] '.length)) as { verdict?: string }).verdict ?? null
      } catch {
        // not the summary line
      }
    }
  })
  const handle: ChildHandle = {
    pid: child.pid ?? null,
    onExit(cb) {
      child.on('exit', (code) => cb({ code, verdict, error: code === 0 ? null : tail.slice(-3).join(' | ') || `exit code ${code}` }))
      child.on('error', (err) => {
        log(`run process error: ${String(err)}`)
        cb({ code: null, verdict: null, error: String(err) })
      })
    },
  }
  return handle
}

/**
 * Console output from a worker thread. On Windows a console write blocks while the window is in selection mode
 * (QuickEdit: a click in the window); the worker waits then, the service does not. Lines queue up and appear once the
 * window is released.
 */
export function consoleWriter(): (line: string) => void {
  try {
    const w = new Worker("const { parentPort } = require('node:worker_threads'); const { writeSync } = require('node:fs'); parentPort.on('message', (s) => { try { writeSync(2, s) } catch {} })", { eval: true })
    w.unref()
    return (line) => w.postMessage(line)
  } catch {
    return (line) => void process.stderr.write(line)
  }
}

async function main(): Promise<void> {
  const envFile = path.join(BOT_ROOT, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  mkdirSync(LOG_DIR, { recursive: true })
  const toConsole = consoleWriter()
  const log = (m: string) => {
    const line = `${new Date().toISOString()} ${m}\n`
    appendFileSync(path.join(LOG_DIR, 'service.log'), line)
    toConsole(line)
  }
  const port = process.env.DASHBOARD_PORT ? Number(process.env.DASHBOARD_PORT) : 8787
  const childPort = process.env.SERVICE_CHILD_PORT ? Number(process.env.SERVICE_CHILD_PORT) : 8788
  const token = process.env.BOT_CONTROL_TOKEN || null
  const allowLive = process.env.ALLOW_LIVE === 'true'
  // Holdings: read-only account reads with the same key as the runs (clock offset re-measured, MEXC checks timestamps).
  let readAccount: (() => Promise<AccountRead>) | null = null
  const apiKey = process.env.MEXC_API_KEY
  const apiSecret = process.env.MEXC_API_SECRET
  if (apiKey && apiSecret) {
    const signed = new SignedClient({ apiKey, apiSecret })
    const syncClock = () =>
      measureServerOffset()
        .then(({ offsetMs, rttMs }) => {
          if (rttMs < 1_000) signed.setTimeOffset(offsetMs)
        })
        .catch(() => {})
    await syncClock()
    setInterval(() => void syncClock(), 5 * 60_000).unref()
    readAccount = accountReader(signed)
  }
  const service = new BotService({
    port,
    childPort,
    token,
    allowLive,
    launch: (spec) => launchProbe(spec, log),
    requestChildStop: () => writeFileSync(STOP_FILE, ''),
    clearChildStop: () => rmSync(STOP_FILE, { force: true }),
    log,
    readAccount,
  })
  const bound = await service.start()
  log(`bot service on http://127.0.0.1:${bound} — live starts ${allowLive ? 'ALLOWED (ALLOW_LIVE=true)' : 'disabled (ALLOW_LIVE is not true)'}; commands ${token ? 'enabled' : 'DISABLED (no BOT_CONTROL_TOKEN in bot/.env)'}`)
  log('the service never starts a run by itself: use the dashboard (or POST /bot/command)')
  log(readAccount ? `holdings: reading the account every ${HOLDINGS_EVERY_MS / 1000} s (read-only)` : 'holdings: no MEXC API keys in bot/.env, not shown')

  let interrupts = 0
  const onSignal = async () => {
    interrupts++
    if (interrupts > 1) {
      log('second interrupt: exiting now (a running probe got the same Ctrl+C and cleans up on its own)')
      process.exit(130)
    }
    if (service.state !== 'idle' && !service.run?.adopted) {
      log('waiting for the run to finish its cleanup (Ctrl+C again to exit anyway)…')
      service.stopRun()
      await service.waitIdle(120_000)
    }
    await service.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void onSignal())
  process.on('SIGTERM', () => void onSignal())
  process.on('SIGHUP', () => void onSignal())
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`bot-service failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
