/**
 * Funding-carry PAPER-FORWARD test (ANALYSIS TOOL — public REST only, no orders, plain numbers).
 *
 *   cd bot && node --import tsx tools/funding-carry-forward.ts init     # once: freeze universe, rules and start time
 *   cd bot && node --import tsx tools/funding-carry-forward.ts update   # anytime: catch up and write the report
 *   cd bot && node --import tsx tools/funding-carry-forward.ts watch    # optional: update hourly + log live spreads
 *
 * Every input (funding settlements, hourly perp/index candles) is public and stays downloadable, so the test replays
 * the exact pre-registered backtest rules (PREREGISTERED in funding-carry-backtest.ts) from the start time on data
 * that did not exist when the rules were fixed. Missed hours are caught up exactly; the PC does not need to run 24/7.
 *
 * The universe is FROZEN at init (no survivorship bias: coins that later collapse or are delisted stay in; a held coin
 * without candles for 24 h is closed at its last prices). Costs are the frozen init-time assumptions, as in the
 * backtest; `watch` also records live spreads every hour to check that assumption.
 *
 * PRE-REGISTERED FORWARD VERDICT (fixed at commit time, before any forward data), judged at ≥ 90 days — CONTINUE only
 * if ALL hold, otherwise KILL; earlier reports are INTERIM and decide nothing:
 *   1. net APR on total capital ≥ 8 %
 *   2. worst calendar month ≥ −2 %
 *   3. worst single trade ≥ −1 % of total capital
 *   4. if live spreads were logged: median observed half-spread ≤ the assumed half-spread (per leg, over all logs)
 *
 * Files: bot/data/funding-carry/forward/{state.json, report.json, spreads.ndjson}. Stop `watch` with bot/data/STOP.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { coinHistory, getJson, loadUniverse, metrics, PREREGISTERED, simulate, toSeries, type CarryConfig, type Metrics, type SimResult, type UniverseEntry } from './funding-carry-backtest.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export const FORWARD_RULES = { minDays: 90, minApr: 0.08, worstMonth: -0.02, worstTradeOfCapital: -0.01, delistAfterH: 24 }

export interface ForwardState {
  version: 1
  /** First hour (ms, hour boundary) at which the forward test may trade. */
  startedAt: number
  createdAt: string
  config: CarryConfig
  rules: typeof FORWARD_RULES
  universe: UniverseEntry[]
}

export interface SpreadLog {
  t: number
  /** symbol → [spot half-spread, perp half-spread] (fractions). */
  s: Record<string, [number, number]>
}

/* ================= pure: evaluation ================= */

export interface ForwardEvaluation {
  days: number
  status: 'INTERIM' | 'CONTINUE' | 'KILL'
  reasons: string[]
  worstTradeOfCapital: number
  spreadCheck: { logs: number; spotObservedMedian: number | null; spotAssumedMedian: number; perpObservedMedian: number | null; perpAssumedMedian: number } | null
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** Assumed half-spread used by the simulation (same formula as the backtest). */
export const assumedHalfSpread = (raw: number, cfg: CarryConfig) => Math.max(raw * cfg.spreadMultiplier, cfg.minHalfSpread)

export function evaluate(state: ForwardState, r: SimResult, m: Metrics, spreads: SpreadLog[]): ForwardEvaluation {
  const rules = state.rules
  const notional = 1 / (state.config.slots * (1 + 1 / state.config.leverage))
  const worstTradeOfCapital = r.trades.length ? Math.min(...r.trades.map((t) => t.pnl * notional)) : 0
  let spreadCheck: ForwardEvaluation['spreadCheck'] = null
  if (spreads.length) {
    const spotObs: number[] = []
    const perpObs: number[] = []
    for (const l of spreads)
      for (const [, [sp, pp]] of Object.entries(l.s)) {
        spotObs.push(sp)
        perpObs.push(pp)
      }
    spreadCheck = {
      logs: spreads.length,
      spotObservedMedian: median(spotObs),
      spotAssumedMedian: median(state.universe.map((u) => assumedHalfSpread(u.spotHalfSpread, state.config)))!,
      perpObservedMedian: median(perpObs),
      perpAssumedMedian: median(state.universe.map((u) => assumedHalfSpread(u.perpHalfSpread, state.config)))!,
    }
  }
  const days = m.days
  const reasons: string[] = []
  if (m.apr < rules.minApr) reasons.push(`APR ${(m.apr * 100).toFixed(1)} % < ${rules.minApr * 100} %`)
  if (m.worstMonth < rules.worstMonth) reasons.push(`worst month ${(m.worstMonth * 100).toFixed(2)} % < ${rules.worstMonth * 100} %`)
  if (worstTradeOfCapital < rules.worstTradeOfCapital) reasons.push(`worst trade ${(worstTradeOfCapital * 100).toFixed(2)} % of capital < ${rules.worstTradeOfCapital * 100} %`)
  if (spreadCheck?.spotObservedMedian != null && spreadCheck.spotObservedMedian > spreadCheck.spotAssumedMedian)
    reasons.push(`live spot spreads wider than assumed (${(spreadCheck.spotObservedMedian * 1e4).toFixed(1)} > ${(spreadCheck.spotAssumedMedian * 1e4).toFixed(1)} bps)`)
  if (spreadCheck?.perpObservedMedian != null && spreadCheck.perpObservedMedian > spreadCheck.perpAssumedMedian)
    reasons.push(`live perp spreads wider than assumed (${(spreadCheck.perpObservedMedian * 1e4).toFixed(1)} > ${(spreadCheck.perpAssumedMedian * 1e4).toFixed(1)} bps)`)
  const status = days < rules.minDays ? 'INTERIM' : reasons.length ? 'KILL' : 'CONTINUE'
  return { days, status, reasons, worstTradeOfCapital, spreadCheck }
}

/* ================= CLI ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIR = path.join(BOT_ROOT, 'data', 'funding-carry', 'forward')
const STATE = path.join(DIR, 'state.json')
const REPORT = path.join(DIR, 'report.json')
const SPREADS = path.join(DIR, 'spreads.ndjson')
const STOP_FILE = path.join(BOT_ROOT, 'data', 'STOP')
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)} %`
const day = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ')

function readState(): ForwardState {
  if (!existsSync(STATE)) throw new Error(`no forward test yet — run: node --import tsx tools/funding-carry-forward.ts init`)
  return JSON.parse(readFileSync(STATE, 'utf8')) as ForwardState
}

async function init(log: (m: string) => void, force: boolean): Promise<void> {
  if (existsSync(STATE) && !force) throw new Error(`a forward test already exists (${STATE}); it must not be restarted — pass --force only to discard it`)
  mkdirSync(DIR, { recursive: true })
  const universe = await loadUniverse(log)
  const startedAt = Math.ceil(Date.now() / HOUR) * HOUR
  const state: ForwardState = { version: 1, startedAt, createdAt: new Date().toISOString(), config: PREREGISTERED, rules: FORWARD_RULES, universe }
  writeFileSync(STATE, `${JSON.stringify(state, null, 2)}\n`)
  if (force && existsSync(SPREADS)) rmSync(SPREADS)
  log(`forward test initialised: ${universe.length} coins frozen, trading from ${day(startedAt)} UTC; verdict at ${FORWARD_RULES.minDays} days (${day(startedAt + FORWARD_RULES.minDays * DAY)} UTC)`)
}

async function update(log: (m: string) => void): Promise<void> {
  const state = readState()
  const coins = []
  let failed = 0
  for (const u of state.universe) {
    try {
      const raw = await coinHistory(u.symbol, 'incremental')
      if (raw) coins.push(toSeries(u, raw))
    } catch (err) {
      failed++
      log(`update ${u.symbol} failed (cached data used): ${String(err)}`)
      const raw = await coinHistory(u.symbol, 'cached').catch(() => null)
      if (raw) coins.push(toSeries(u, raw))
    }
  }
  if (Date.now() < state.startedAt + HOUR) {
    log(`forward test starts at ${day(state.startedAt)} UTC — nothing to report yet`)
    return
  }
  const r = simulate(coins, state.config, { from: state.startedAt, delistAfterH: state.rules.delistAfterH })
  const m = metrics(r, state.config)
  const spreads: SpreadLog[] = existsSync(SPREADS)
    ? readFileSync(SPREADS, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as SpreadLog)
    : []
  const ev = evaluate(state, r, m, spreads)
  // Positions still open at the end are closed by the simulation at the last prices ('end'): report them as open.
  const open = r.trades.filter((t) => t.reason === 'end')
  writeFileSync(REPORT, `${JSON.stringify({ updatedAt: new Date().toISOString(), startedAt: new Date(state.startedAt).toISOString(), coins: coins.length, fetchFailures: failed, evaluation: ev, metrics: m, open, trades: r.trades }, null, 2)}\n`)
  log(`forward ${ev.days.toFixed(1)} / ${state.rules.minDays} days since ${day(state.startedAt)} UTC — ${ev.status}${ev.reasons.length ? ` (${ev.reasons.join('; ')})` : ''}`)
  log(`  return ${pct(m.totalReturn, 2)} (APR ${pct(m.apr)}), worst month ${pct(m.worstMonth, 2)}, max drawdown ${pct(m.maxDrawdown, 2)}, worst trade ${pct(ev.worstTradeOfCapital, 2)} of capital`)
  log(`  closed trades ${r.trades.length - open.length} (liquidations ${m.liquidations}, delisted ${r.trades.filter((t) => t.reason === 'delisted').length}); open now: ${open.map((t) => `${t.symbol} since ${day(t.enteredAt)}`).join(', ') || 'none'}`)
  if (ev.spreadCheck)
    log(
      `  live spreads (${ev.spreadCheck.logs} logs): spot ${((ev.spreadCheck.spotObservedMedian ?? 0) * 1e4).toFixed(1)} vs assumed ${(ev.spreadCheck.spotAssumedMedian * 1e4).toFixed(1)} bps, ` +
        `perp ${((ev.spreadCheck.perpObservedMedian ?? 0) * 1e4).toFixed(1)} vs assumed ${(ev.spreadCheck.perpAssumedMedian * 1e4).toFixed(1)} bps (half-spreads)`,
    )
  log(`  → ${REPORT}`)
}

async function logSpreads(state: ForwardState): Promise<void> {
  const tickers = (await getJson<{ data: { symbol: string; bid1: number; ask1: number }[] }>('https://contract.mexc.com/api/v1/contract/ticker')).data
  const book = await getJson<{ symbol: string; bidPrice: string; askPrice: string }[]>('https://api.mexc.com/api/v3/ticker/bookTicker')
  const tk = new Map(tickers.map((t) => [t.symbol, t]))
  const bk = new Map(book.map((b) => [b.symbol, b]))
  const s: SpreadLog['s'] = {}
  for (const u of state.universe) {
    const t = tk.get(u.symbol)
    const b = bk.get(u.spotSymbol)
    if (!t || !b) continue
    const bid = Number(b.bidPrice)
    const ask = Number(b.askPrice)
    if (!(bid > 0 && ask > bid && t.bid1 > 0 && t.ask1 > t.bid1)) continue
    s[u.symbol] = [(ask - bid) / (ask + bid), (t.ask1 - t.bid1) / (t.ask1 + t.bid1)]
  }
  appendFileSync(SPREADS, `${JSON.stringify({ t: Date.now(), s })}\n`)
}

async function watch(log: (m: string) => void): Promise<void> {
  const state = readState()
  if (existsSync(STOP_FILE)) rmSync(STOP_FILE)
  log(`watching: hourly update + live spreads; stop with ${STOP_FILE}`)
  let lastHour = 0
  for (;;) {
    if (existsSync(STOP_FILE)) {
      rmSync(STOP_FILE)
      log('stop file: exiting')
      return
    }
    const hour = Math.floor(Date.now() / HOUR)
    if (hour !== lastHour && Date.now() % HOUR >= 5 * 60_000) {
      lastHour = hour
      await logSpreads(state).catch((e: unknown) => log(`spread log failed: ${String(e)}`))
      await update(log).catch((e: unknown) => log(`update failed (will retry next hour): ${String(e)}`))
    }
    await new Promise((r) => setTimeout(r, 10_000))
  }
}

async function main(): Promise<void> {
  const cmd = process.argv[2]
  const log = (m: string) => process.stderr.write(`${new Date().toISOString()} ${m}\n`)
  if (cmd === 'init') await init(log, process.argv.includes('--force'))
  else if (cmd === 'update') await update(log)
  else if (cmd === 'watch') await watch(log)
  else throw new Error('usage: funding-carry-forward.ts init | update | watch')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`funding-carry-forward failed: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(1)
  })
}
