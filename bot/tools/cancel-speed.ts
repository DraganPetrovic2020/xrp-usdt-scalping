/**
 * Cancel-speed test (LIVE TOOL — places real orders that cannot fill; plain numbers).
 *
 *   cd bot && node --import tsx tools/cancel-speed.ts [--symbol XRPUSD1] [--count 50]
 *
 * How fast can this machine place and cancel an order on MEXC? The momentum guard and the Binance early warning are
 * only useful if a cancel lands before the price moves; the Japan VPS plan's go/no-go needs this number.
 *
 * Each round: read the best bid, place a ~$2 POST-ONLY BUY 5 % below it (it cannot trade: post-only never takes
 * liquidity, and the market would have to fall 5 % within ~0.1 s to reach it), cancel it at once, and time both
 * acknowledgements. One round per second. Safety: a price closer than 4 % to the bid is refused; any unexpected reply
 * stops the test; leftovers (clientOrderId "cspeed…") are cancelled at the end.
 *
 * Needs bot/.env (MEXC_API_KEY / MEXC_API_SECRET) and ~$2.2 free in the pair's quote currency.
 * PRE-REGISTERED (Japan VPS plan, phase 1): GO if the median cancel time is <= 60 ms.
 * Output: bot/data/screens/cancel-speed-<UTC stamp>/report.json + a summary on stdout.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { floorTo, measureServerOffset, mexcExchange, SignedClient, type ProbeExchange } from './maker-probe.js'
import { loadPairs, type V2Pair } from './maker-probe-v2.js'

export const AWAY = 0.05
export const MIN_AWAY = 0.04
export const ORDER_USD = 2
export const GO_CANCEL_MS = 60

export interface SpeedResult {
  rounds: { placeMs: number; cancelMs: number }[]
  errors: string[]
  leftoversCancelled: number
}

/** The test loop, with the exchange and clock injected (tested with a fake). */
export async function runCancelSpeed(
  ex: Pick<ProbeExchange, 'bookTop' | 'placeLimitMaker' | 'cancel' | 'openOrders'>,
  pair: Pick<V2Pair, 'symbol' | 'priceDecimals' | 'qtyDecimals' | 'minNotional'>,
  opts: { count: number; pauseMs: number; now?: () => number; sleep?: (ms: number) => Promise<void>; log: (m: string) => void },
): Promise<SpeedResult> {
  const now = opts.now ?? (() => performance.now())
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const result: SpeedResult = { rounds: [], errors: [], leftoversCancelled: 0 }
  try {
    for (let i = 0; i < opts.count; i++) {
      const top = await ex.bookTop(pair.symbol)
      if (!(top.bid > 0)) throw new Error(`no bid on ${pair.symbol}`)
      const price = floorTo(top.bid * (1 - AWAY), pair.priceDecimals)
      if (price > top.bid * (1 - MIN_AWAY)) throw new Error(`refusing: price ${price} is within ${MIN_AWAY * 100} % of the bid ${top.bid}`)
      const qty = floorTo(ORDER_USD / price, pair.qtyDecimals)
      if (price * qty < pair.minNotional) throw new Error(`order below the minimum notional (${price * qty} < ${pair.minNotional})`)
      const clientOrderId = `cspeed${Date.now().toString(36)}${i.toString(36)}`
      const req = { symbol: pair.symbol, side: 'BUY' as const, price: price.toFixed(pair.priceDecimals), quantity: qty.toFixed(pair.qtyDecimals), clientOrderId }
      const t0 = now()
      await ex.placeLimitMaker(req)
      const t1 = now()
      await ex.cancel(pair.symbol, clientOrderId)
      const t2 = now()
      result.rounds.push({ placeMs: t1 - t0, cancelMs: t2 - t1 })
      if ((i + 1) % 10 === 0) opts.log(`${i + 1}/${opts.count} rounds`)
      await sleep(opts.pauseMs)
    }
  } catch (err) {
    result.errors.push(String(err))
    opts.log(`STOPPED: ${String(err)}`)
  } finally {
    // Whatever happened, nothing of ours may stay on the book.
    try {
      for (const o of await ex.openOrders(pair.symbol)) {
        if (!o.clientOrderId?.startsWith('cspeed')) continue
        await ex.cancel(pair.symbol, o.clientOrderId)
        result.leftoversCancelled++
      }
    } catch (err) {
      result.errors.push(`cleanup: ${String(err)}`)
      opts.log(`!!! CLEANUP FAILED — check open orders on ${pair.symbol} manually: ${String(err)}`)
    }
  }
  return result
}

export function stats(xs: number[]) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const q = (f: number) => s[Math.min(s.length - 1, Math.floor(f * (s.length - 1)))]!
  return { n: s.length, p10: q(0.1), p50: q(0.5), p90: q(0.9), max: s.at(-1)! }
}

/* ================= CLI ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { symbol: { type: 'string' }, count: { type: 'string' } } })
  const symbol = (values.symbol ?? 'XRPUSD1').toUpperCase()
  const count = Math.min(values.count ? Number(values.count) : 50, 200)
  const log = (m: string) => process.stderr.write(`${new Date().toISOString()} ${m}\n`)
  const envFile = path.join(BOT_ROOT, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  const apiKey = process.env.MEXC_API_KEY
  const apiSecret = process.env.MEXC_API_SECRET
  if (!apiKey || !apiSecret) throw new Error('needs MEXC_API_KEY and MEXC_API_SECRET in bot/.env')
  const [pair] = await loadPairs(fetch, [symbol])
  const clock = await measureServerOffset(fetch)
  const ex = mexcExchange(fetch, new SignedClient({ apiKey, apiSecret, timeOffsetMs: clock.offsetMs }))
  const free = await ex.freeBalance(pair!.quote)
  if (free < ORDER_USD * 1.1) throw new Error(`needs ~$${(ORDER_USD * 1.1).toFixed(2)} free ${pair!.quote}, have ${free.toFixed(4)}`)
  log(`cancel-speed: ${count} rounds on ${symbol}, post-only BUY ${AWAY * 100} % below the bid (cannot fill); API round trip ${clock.rttMs.toFixed(0)} ms`)
  const r = await runCancelSpeed(ex, pair!, { count, pauseMs: 1_000, log })
  const place = stats(r.rounds.map((x) => x.placeMs))
  const cancel = stats(r.rounds.map((x) => x.cancelMs))
  const verdict = cancel ? (cancel.p50 <= GO_CANCEL_MS ? `GO (median cancel ${cancel.p50.toFixed(0)} ms <= ${GO_CANCEL_MS} ms)` : `NO-GO (median cancel ${cancel.p50.toFixed(0)} ms > ${GO_CANCEL_MS} ms)`) : 'NO DATA'
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const dir = path.join(BOT_ROOT, 'data', 'screens', `cancel-speed-${stamp}`)
  mkdirSync(dir, { recursive: true })
  const report = { at: new Date().toISOString(), symbol, apiRttMs: clock.rttMs, placeMs: place, cancelMs: cancel, errors: r.errors, leftoversCancelled: r.leftoversCancelled, verdict }
  writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  const f = (s: ReturnType<typeof stats>) => (s ? `p10 ${s.p10.toFixed(0)} / median ${s.p50.toFixed(0)} / p90 ${s.p90.toFixed(0)} / max ${s.max.toFixed(0)} ms (n=${s.n})` : '—')
  console.log(`\nAPI round trip ${clock.rttMs.toFixed(0)} ms`)
  console.log(`place  ${f(place)}`)
  console.log(`cancel ${f(cancel)}`)
  if (r.errors.length) console.log(`errors: ${r.errors.join(' | ')}`)
  console.log(`leftovers cancelled: ${r.leftoversCancelled}`)
  console.log(`VERDICT: ${verdict}\n→ ${dir}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`cancel-speed failed: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(1)
  })
}
