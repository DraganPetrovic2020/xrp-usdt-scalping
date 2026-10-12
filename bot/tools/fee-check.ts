/**
 * Fee check (READ-ONLY ANALYSIS TOOL — no orders).
 *
 *   pnpm --filter @xrp/bot fee-check [--max-legs 40]
 *
 * Question: what does THIS account pay as a taker on the liquid pairs we would hedge on, via the API?
 * Listed fees (exchangeInfo) are defaults and promotions; GET /api/v3/tradeFee returns the account's own rate.
 *
 * 1. exchangeInfo + ticker/24hr + bookTicker (public): liquid legs = USDT/USDC pairs with ≥ $5M 24h volume.
 * 2. GET /api/v3/tradeFee for each leg (signed, weight 20, paced ~1.5 calls/s), plus the thin pairs we quote on.
 * 3. Re-rank cross-pricing candidates (thin pair priced via two legs) by the hedge cost this account would pay:
 *    hedgeCostBps = Σ account taker (bps) + Σ half-spread (bps) over both legs.
 *
 * Output: human table → stderr; one JSON line → stdout; docs-ready JSON via --out.
 * Credentials: MEXC_API_KEY / MEXC_API_SECRET from bot/.env (needs read permission).
 */
import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { findTriangles, fetchUniverse, spreadBps, type Triangle, type Universe } from './screen-triangles.js'
import { measureServerOffset, SignedClient } from './maker-probe.js'

export interface AccountFee {
  symbol: string
  makerBps: number
  takerBps: number
  rpiTakerBps: number | null
}

/** Parse GET /api/v3/tradeFee. Values are fractions (0.0005 = 5 bps); MEXC may send 0E-18 for zero. */
export function parseTradeFee(symbol: string, body: unknown): AccountFee {
  const d = (body as { data?: Record<string, unknown> } | null)?.data
  if (!d) throw new Error(`${symbol}: unexpected tradeFee response ${JSON.stringify(body).slice(0, 200)}`)
  const bps = (x: unknown) => {
    const v = typeof x === 'number' ? x : Number(x)
    if (!Number.isFinite(v)) throw new Error(`${symbol}: non-numeric fee ${String(x)}`)
    return Math.round(v * 1e4 * 1e6) / 1e6
  }
  return {
    symbol,
    makerBps: bps(d.makerCommission),
    takerBps: bps(d.takerCommission),
    rpiTakerBps: d.rpiTakerCommission === null || d.rpiTakerCommission === undefined ? null : bps(d.rpiTakerCommission),
  }
}

export interface CandidateCost {
  wide: string
  via: string
  wideSpreadBps: number
  wideVolumeUsd: number
  legs: { symbol: string; accountTakerBps: number | null; halfSpreadBps: number }[]
  /** null if any leg's account fee is unknown. */
  hedgeCostBps: number | null
}

/** Hedge cost per candidate with the ACCOUNT's taker fees; sorted cheapest first (unknowns last). */
export function rankByHedgeCost(triangles: Triangle[], fees: Map<string, AccountFee>, u: Universe): CandidateCost[] {
  const seen = new Set<string>()
  const out: CandidateCost[] = []
  for (const t of triangles) {
    const key = `${t.wide}|${t.via}`
    if (seen.has(key)) continue
    seen.add(key)
    const legs = t.legs.map((l) => {
      const top = u.tops.get(l.symbol)
      return { symbol: l.symbol, accountTakerBps: fees.get(l.symbol)?.takerBps ?? null, halfSpreadBps: top ? spreadBps(top.bid, top.ask) / 2 : Number.NaN }
    })
    const known = legs.every((l) => l.accountTakerBps !== null && Number.isFinite(l.halfSpreadBps))
    out.push({
      wide: t.wide,
      via: t.via,
      wideSpreadBps: t.wideSpreadBps,
      wideVolumeUsd: t.wideVolumeUsd,
      legs,
      hedgeCostBps: known ? legs.reduce((s, l) => s + l.accountTakerBps! + l.halfSpreadBps, 0) : null,
    })
  }
  return out.sort((a, b) => (a.hedgeCostBps ?? Number.POSITIVE_INFINITY) - (b.hedgeCostBps ?? Number.POSITIVE_INFINITY) || b.wideSpreadBps - a.wideSpreadBps)
}

/* ---------------- CLI ---------------- */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'max-legs': { type: 'string' }, out: { type: 'string' } } })
  const maxLegs = values['max-legs'] ? Number(values['max-legs']) : 40
  const log = (m: string) => process.stderr.write(`${m}\n`)

  const envFile = path.join(BOT_ROOT, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  const apiKey = process.env.MEXC_API_KEY
  const apiSecret = process.env.MEXC_API_SECRET
  if (!apiKey || !apiSecret) throw new Error('requires MEXC_API_KEY and MEXC_API_SECRET in bot/.env')
  const { offsetMs } = await measureServerOffset(fetch)
  const signed = new SignedClient({ apiKey, apiSecret, timeOffsetMs: offsetMs })

  log('fetching public market data …')
  const u = await fetchUniverse()
  // Every pricing leg of every candidate (no spread/volume filter on the thin pair: we want all routes).
  const triangles = findTriangles(u, { universeMinVolumeUsd: 50_000, legMinVolumeUsd: 5_000_000, wideMinVolumeUsd: 50_000, wideMinSpreadBps: 0, topTriangles: 1e9, sampleTop: 0 })
  const legVol = new Map<string, number>()
  for (const t of triangles) for (const l of t.legs) legVol.set(l.symbol, Math.max(legVol.get(l.symbol) ?? 0, l.volumeUsd))
  const legs = [...legVol.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s)
  const must = ['XRPUSDT', 'USD1USDT', 'USDCUSDT', 'BNBUSDT', 'SOLUSDT', 'DOGEUSDT', 'TRXUSDT', 'LITUSDT', 'ZECUSDT', 'NEARUSDT', 'XRPUSD1', 'XRPUSDC', 'SOLUSD1', 'BNBUSD1']
  const toQuery = [...new Set([...must.filter((s) => u.infos.has(s)), ...legs.slice(0, maxLegs)])]

  log(`querying this account's fees for ${toQuery.length} symbols (GET /api/v3/tradeFee, paced) …`)
  const fees = new Map<string, AccountFee>()
  const failures: string[] = []
  for (const s of toQuery) {
    try {
      fees.set(s, parseTradeFee(s, await signed.request('GET', '/api/v3/tradeFee', { symbol: s })))
    } catch (err) {
      failures.push(`${s}: ${err instanceof Error ? err.message : String(err)}`)
    }
    await sleep(700)
  }

  const listed = (s: string) => u.infos.get(s)
  const feeRows = toQuery.map((s) => ({
    symbol: s,
    listedMakerBps: (listed(s)?.makerFee ?? Number.NaN) * 1e4,
    listedTakerBps: (listed(s)?.takerFee ?? Number.NaN) * 1e4,
    account: fees.get(s) ?? null,
  }))
  const ranked = rankByHedgeCost(triangles, fees, u).filter((c) => c.hedgeCostBps !== null)

  const f = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '   —' : x.toFixed(2).padStart(6))
  log('\nAccount fees vs listed fees (bps; 5 bps = 0.05 %)')
  log('  symbol        listed mk/tk    ACCOUNT mk/tk   rpi-tk')
  for (const r of feeRows) log(`  ${r.symbol.padEnd(12)} ${f(r.listedMakerBps)} ${f(r.listedTakerBps)}   ${f(r.account?.makerBps)} ${f(r.account?.takerBps)}  ${f(r.account?.rpiTakerBps)}`)
  log('\nCheapest hedge routes for this account (hedge cost = Σ account taker + Σ half-spread over both legs)')
  log('  wide pair     via    wide spread  wide vol   hedge cost   legs')
  for (const c of ranked.slice(0, 15)) {
    log(
      `  ${c.wide.padEnd(12)} ${c.via.padEnd(5)} ${c.wideSpreadBps.toFixed(1).padStart(9)} bps ${`$${Math.round(c.wideVolumeUsd / 1000)}k`.padStart(8)}  ${c.hedgeCostBps!.toFixed(2).padStart(7)} bps   ` +
        c.legs.map((l) => `${l.symbol} tk ${l.accountTakerBps} + ½spr ${l.halfSpreadBps.toFixed(2)}`).join(' | '),
    )
  }
  const zeroTakerLegs = feeRows.filter((r) => r.account && r.account.takerBps === 0).map((r) => r.symbol)
  log(`\nLegs where THIS account pays 0 taker via API: ${zeroTakerLegs.length ? zeroTakerLegs.join(', ') : 'none'}`)
  if (failures.length) log(`Failures (${failures.length}): ${failures.slice(0, 5).join('; ')}`)

  const result = { at: new Date().toISOString(), queried: toQuery.length, fees: feeRows, zeroTakerLegs, cheapestRoutes: ranked.slice(0, 30), failures }
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (values.out) writeFileSync(path.resolve(values.out), `${JSON.stringify(result, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`fee-check failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
