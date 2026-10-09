/**
 * Triangle screen (ANALYSIS TOOL — public REST only, plain numbers, not a bot module).
 *
 *   pnpm --filter @xrp/bot screen-triangles [--sample-minutes 30] [--interval-s 30] [--out result.json]
 *
 * Question: does any MEXC spot pair S = A/B have a wide enough spread, enough volume, and a clean
 * pricing link through liquid pairs (A–C and C–B, C ∈ {USDT, USDC, BTC, ETH}) to justify recording it?
 *
 * 1. exchangeInfo → symbols (base/quote, tick from quotePrecision, min notional, listed fees, order types)
 * 2. ticker/24hr (all) → universe: lastPrice > 0, 24h quote volume ≥ $50k (USD via the quote asset's USDT pair)
 * 3. bookTicker (all) → spread bps = (ask − bid) / mid × 1e4
 * 4. triangles: S plus legs A–C and C–B (either orientation), each leg ≥ $5M 24h volume
 * 5. score = spread_bps × log10(volume_usd + 1); qualifies if spread ≥ 15 bps (and volume ≥ $50k)
 * 6. sample bookTicker for the top 10 qualifying pairs every 30 s for 30 min
 * 7. verdict: candidates that qualify statically AND keep a median sampled spread ≥ 15 bps
 *
 * Output: human table → stderr; one JSON line → stdout (and --out file if given).
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const BASE_URL = 'https://api.mexc.com'
export const PRICING_ASSETS = ['USDT', 'USDC', 'BTC', 'ETH'] as const
export const THRESHOLDS = {
  universeMinVolumeUsd: 50_000,
  legMinVolumeUsd: 5_000_000,
  wideMinVolumeUsd: 50_000,
  wideMinSpreadBps: 15,
  topTriangles: 20,
  sampleTop: 10,
}

/* ---------------- types ---------------- */

export interface SymbolInfo {
  symbol: string
  base: string
  quote: string
  tick: number
  minNotional: number
  makerFee: number
  takerFee: number
  orderTypes: string[]
  spotAllowed: boolean
}

export interface Ticker24 {
  symbol: string
  lastPrice: number
  quoteVolume: number
}

export interface Top {
  symbol: string
  bid: number
  ask: number
}

export interface Leg {
  symbol: string
  /** True if the listed pair is the inverse of the leg direction we need (e.g. USDC/USDT for USDT→USDC). */
  inverted: boolean
  volumeUsd: number
  spreadBps: number
  takerFee: number
}

export interface Triangle {
  wide: string
  base: string
  quote: string
  via: string
  legs: [Leg, Leg]
  wideVolumeUsd: number
  wideSpreadBps: number
  wideSpreadTicks: number
  wideTick: number
  wideMakerFee: number
  wideTakerFee: number
  wideOrderTypes: string[]
  score: number
  qualifies: boolean
  rejectReasons: string[]
}

export interface Universe {
  infos: Map<string, SymbolInfo>
  tickers: Map<string, Ticker24>
  tops: Map<string, Top>
}

/* ---------------- pure logic ---------------- */

export function spreadBps(bid: number, ask: number): number {
  const mid = (bid + ask) / 2
  return ((ask - bid) / mid) * 1e4
}

/** USD value of one unit of each asset, via ASSET/USDT (or USDT/ASSET); USDT ≡ 1. */
export function usdPrices(infos: Map<string, SymbolInfo>, tickers: Map<string, Ticker24>): Map<string, number> {
  const usd = new Map<string, number>([['USDT', 1]])
  for (const info of infos.values()) {
    const t = tickers.get(info.symbol)
    if (!t || t.lastPrice <= 0) continue
    if (info.quote === 'USDT' && !usd.has(info.base)) usd.set(info.base, t.lastPrice)
    else if (info.base === 'USDT' && !usd.has(info.quote)) usd.set(info.quote, 1 / t.lastPrice)
  }
  return usd
}

export function findTriangles(u: Universe, th = THRESHOLDS): Triangle[] {
  const usd = usdPrices(u.infos, u.tickers)
  const byPair = new Map<string, SymbolInfo>()
  for (const info of u.infos.values()) if (info.spotAllowed) byPair.set(`${info.base}|${info.quote}`, info)

  const volUsd = (info: SymbolInfo) => {
    const t = u.tickers.get(info.symbol)
    const px = usd.get(info.quote)
    return t && px !== undefined ? t.quoteVolume * px : 0
  }
  const live = (info: SymbolInfo) => {
    const t = u.tickers.get(info.symbol)
    const top = u.tops.get(info.symbol)
    return !!t && t.lastPrice > 0 && !!top && top.bid > 0 && top.ask > top.bid
  }
  const leg = (x: string, y: string): Leg | null => {
    const direct = byPair.get(`${x}|${y}`)
    const inverse = byPair.get(`${y}|${x}`)
    const info = direct ?? inverse
    if (!info || !live(info)) return null
    const top = u.tops.get(info.symbol)!
    return { symbol: info.symbol, inverted: !direct, volumeUsd: volUsd(info), spreadBps: spreadBps(top.bid, top.ask), takerFee: info.takerFee }
  }

  const out: Triangle[] = []
  for (const s of byPair.values()) {
    if (!live(s)) continue
    const wideVol = volUsd(s)
    if (wideVol < th.universeMinVolumeUsd) continue
    for (const c of PRICING_ASSETS) {
      if (c === s.base || c === s.quote) continue
      const l1 = leg(s.base, c)
      const l2 = leg(c, s.quote)
      if (!l1 || !l2) continue
      if (l1.volumeUsd < th.legMinVolumeUsd || l2.volumeUsd < th.legMinVolumeUsd) continue // not a liquid pricing source
      const top = u.tops.get(s.symbol)!
      const bps = spreadBps(top.bid, top.ask)
      const rejectReasons: string[] = []
      if (wideVol < th.wideMinVolumeUsd) rejectReasons.push(`volume $${Math.round(wideVol)} < $${th.wideMinVolumeUsd}`)
      if (bps < th.wideMinSpreadBps) rejectReasons.push(`spread ${bps.toFixed(2)} bps < ${th.wideMinSpreadBps}`)
      out.push({
        wide: s.symbol,
        base: s.base,
        quote: s.quote,
        via: c,
        legs: [l1, l2],
        wideVolumeUsd: wideVol,
        wideSpreadBps: bps,
        wideSpreadTicks: Math.round((top.ask - top.bid) / s.tick),
        wideTick: s.tick,
        wideMakerFee: s.makerFee,
        wideTakerFee: s.takerFee,
        wideOrderTypes: s.orderTypes,
        score: bps * Math.log10(wideVol + 1),
        qualifies: rejectReasons.length === 0,
        rejectReasons,
      })
    }
  }
  return out.sort((a, b) => b.score - a.score)
}

/** One entry per wide symbol (its best-scoring route), qualifying only, top n. */
export function sampleCandidates(triangles: Triangle[], n = THRESHOLDS.sampleTop): Triangle[] {
  const seen = new Set<string>()
  const out: Triangle[] = []
  for (const t of triangles) {
    if (!t.qualifies || seen.has(t.wide)) continue
    seen.add(t.wide)
    out.push(t)
    if (out.length >= n) break
  }
  return out
}

export interface SpreadStats {
  symbol: string
  samples: number
  failed: number
  minBps: number | null
  medianBps: number | null
  maxBps: number | null
  shareAtLeastMinPct: number | null
  volumeUsdStart: number | null
  volumeUsdEnd: number | null
  meetsAll: boolean
}

export function spreadStats(symbol: string, spreads: number[], failed: number, volStart: number | null, volEnd: number | null, minSpread = THRESHOLDS.wideMinSpreadBps): SpreadStats {
  const s = [...spreads].sort((a, b) => a - b)
  const med = s.length ? (s.length % 2 ? s[s.length >> 1]! : (s[(s.length >> 1) - 1]! + s[s.length >> 1]!) / 2) : null
  return {
    symbol,
    samples: s.length,
    failed,
    minBps: s.length ? s[0]! : null,
    medianBps: med,
    maxBps: s.length ? s[s.length - 1]! : null,
    shareAtLeastMinPct: s.length ? (100 * s.filter((x) => x >= minSpread).length) / s.length : null,
    volumeUsdStart: volStart,
    volumeUsdEnd: volEnd,
    meetsAll: med !== null && med >= minSpread,
  }
}

/* ---------------- REST ---------------- */

type FetchFn = typeof fetch

async function getJson<T>(fetchFn: FetchFn, pathAndQuery: string): Promise<T> {
  let lastErr: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchFn(BASE_URL + pathAndQuery, { signal: AbortSignal.timeout(10_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${pathAndQuery}`)
      return (await res.json()) as T
    } catch (err) {
      lastErr = err
      await sleep(500 * 2 ** attempt)
    }
  }
  throw lastErr
}

const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' && x !== '' ? Number(x) : Number.NaN)

export async function fetchUniverse(fetchFn: FetchFn = fetch): Promise<Universe> {
  const ex = await getJson<{ symbols: Record<string, unknown>[] }>(fetchFn, '/api/v3/exchangeInfo')
  const t24 = await getJson<Record<string, unknown>[]>(fetchFn, '/api/v3/ticker/24hr')
  const book = await getJson<Record<string, unknown>[]>(fetchFn, '/api/v3/ticker/bookTicker')

  const infos = new Map<string, SymbolInfo>()
  for (const s of ex.symbols) {
    if (s.status !== '1') continue
    const precision = num(s.quotePrecision)
    infos.set(String(s.symbol), {
      symbol: String(s.symbol),
      base: String(s.baseAsset),
      quote: String(s.quoteAsset),
      tick: Number.isFinite(precision) ? 10 ** -precision : Number.NaN,
      minNotional: num(s.quoteAmountPrecision),
      makerFee: num(s.makerCommission),
      takerFee: num(s.takerCommission),
      orderTypes: Array.isArray(s.orderTypes) ? (s.orderTypes as string[]) : [],
      spotAllowed: s.isSpotTradingAllowed === true,
    })
  }
  const tickers = new Map<string, Ticker24>()
  for (const t of t24) tickers.set(String(t.symbol), { symbol: String(t.symbol), lastPrice: num(t.lastPrice), quoteVolume: num(t.quoteVolume) })
  const tops = new Map<string, Top>()
  for (const b of book) tops.set(String(b.symbol), { symbol: String(b.symbol), bid: num(b.bidPrice), ask: num(b.askPrice) })
  return { infos, tickers, tops }
}

/**
 * Sample top-of-book for each candidate every intervalMs for durationMs (one weight-1 call per
 * symbol per sample: ≤ 10 calls per 30 s, far under public limits), plus 24h volume at start/end.
 */
export async function sampleSpreads(
  fetchFn: FetchFn,
  candidates: Triangle[],
  usd: Map<string, number>,
  durationMs: number,
  intervalMs: number,
  log: (msg: string) => void = () => {},
): Promise<SpreadStats[]> {
  const vol = async (c: Triangle) => {
    try {
      const t = await getJson<Record<string, unknown>>(fetchFn, `/api/v3/ticker/24hr?symbol=${c.wide}`)
      return num(t.quoteVolume) * (usd.get(c.quote) ?? Number.NaN)
    } catch {
      return null
    }
  }
  const volStart = await Promise.all(candidates.map(vol))
  const spreads = candidates.map(() => [] as number[])
  const failed = candidates.map(() => 0)
  const rounds = Math.max(1, Math.floor(durationMs / intervalMs))
  for (let r = 0; r < rounds; r++) {
    const started = Date.now()
    for (const [i, c] of candidates.entries()) {
      try {
        const b = await getJson<Record<string, unknown>>(fetchFn, `/api/v3/ticker/bookTicker?symbol=${c.wide}`)
        const bid = num(b.bidPrice)
        const ask = num(b.askPrice)
        if (bid > 0 && ask > bid) spreads[i]!.push(spreadBps(bid, ask))
        else failed[i]!++
      } catch {
        failed[i]!++
      }
      await sleep(100)
    }
    log(`sample ${r + 1}/${rounds} done`)
    if (r < rounds - 1) await sleep(Math.max(0, intervalMs - (Date.now() - started)))
  }
  const volEnd = await Promise.all(candidates.map(vol))
  return candidates.map((c, i) => spreadStats(c.wide, spreads[i]!, failed[i]!, volStart[i]!, volEnd[i]!))
}

/* ---------------- report ---------------- */

const f1 = (x: number | null) => (x === null || !Number.isFinite(x) ? '—' : x.toFixed(1))
const usdK = (x: number | null) => (x === null || !Number.isFinite(x) ? '—' : `$${Math.round(x / 1000)}k`)

export function humanReport(top: Triangle[], stats: SpreadStats[], verdict: string, minutes: number): string {
  const L: string[] = []
  L.push(`Triangle screen — top ${top.length} by score (spread_bps × log10(volume_usd + 1))`)
  L.push(`  costs assumed elsewhere: maker 0 %, taker 0.05 %; 'legFees' shows MEXC's LISTED taker fee per leg for reference`)
  L.push(`   #  wide         via   spread(bps) ticks  vol24h     score  ok  legs (vol, listed taker fee)`)
  top.forEach((t, i) => {
    const legs = t.legs.map((l) => `${l.symbol}${l.inverted ? '⁻¹' : ''} ${usdK(l.volumeUsd)} ${(l.takerFee * 100).toFixed(2)}%`).join(' | ')
    L.push(
      `  ${String(i + 1).padStart(2)}  ${t.wide.padEnd(12)} ${t.via.padEnd(5)} ${t.wideSpreadBps.toFixed(1).padStart(10)} ${String(t.wideSpreadTicks).padStart(6)}  ${usdK(t.wideVolumeUsd).padStart(8)} ${t.score.toFixed(1).padStart(8)}  ${t.qualifies ? 'Y' : 'n'}   ${legs}`,
    )
  })
  L.push('')
  L.push(`Spread sampling (${minutes} min): top ${stats.length} qualifying pairs`)
  L.push(`  symbol        n  fail   min   med   max  ≥15bps%  vol start → end   meets all`)
  for (const s of stats) {
    L.push(
      `  ${s.symbol.padEnd(12)} ${String(s.samples).padStart(3)} ${String(s.failed).padStart(5)} ${f1(s.minBps).padStart(5)} ${f1(s.medianBps).padStart(5)} ${f1(s.maxBps).padStart(5)} ${f1(s.shareAtLeastMinPct).padStart(8)}  ${usdK(s.volumeUsdStart).padStart(7)} → ${usdK(s.volumeUsdEnd).padEnd(7)}  ${s.meetsAll ? 'YES' : 'no'}`,
    )
  }
  L.push('')
  L.push(`VERDICT: ${verdict}`)
  return L.join('\n')
}

/* ---------------- CLI ---------------- */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'sample-minutes': { type: 'string' }, 'interval-s': { type: 'string' }, out: { type: 'string' } } })
  const minutes = values['sample-minutes'] === undefined ? 30 : Number(values['sample-minutes'])
  const intervalS = values['interval-s'] === undefined ? 30 : Number(values['interval-s'])
  const log = (m: string) => process.stderr.write(`${new Date().toISOString()} ${m}\n`)

  log('fetching exchangeInfo, ticker/24hr, bookTicker …')
  const u = await fetchUniverse()
  const triangles = findTriangles(u)
  const top = triangles.slice(0, THRESHOLDS.topTriangles)
  const candidates = sampleCandidates(triangles)
  log(`${u.infos.size} symbols, ${triangles.length} liquid-leg triangles, ${triangles.filter((t) => t.qualifies).length} qualify statically; sampling ${candidates.length} pairs for ${minutes} min`)
  const stats = candidates.length ? await sampleSpreads(fetch, candidates, usdPrices(u.infos, u.tickers), minutes * 60_000, intervalS * 1_000, log) : []

  const passing = stats.filter((s) => s.meetsAll)
  const verdict = passing.length ? `${passing.length} candidates meet all criteria: ${passing.map((s) => s.symbol).join(', ')}` : 'no candidate meets all criteria'
  const result = {
    at: new Date().toISOString(),
    thresholds: THRESHOLDS,
    universe: { symbols: u.infos.size, triangles: triangles.length, qualifyingStatic: triangles.filter((t) => t.qualifies).length },
    top,
    sampled: stats,
    verdict,
    meetsAll: passing.map((s) => s.symbol),
  }
  process.stderr.write(`${humanReport(top, stats, verdict, minutes)}\n`)
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (values.out) writeFileSync(path.resolve(values.out), `${JSON.stringify(result, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`screen failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
