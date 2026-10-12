/**
 * Maker probe (LIVE-CAPABLE ANALYSIS TOOL — plain numbers; not a bot module).
 *
 *   pnpm --filter @xrp/bot maker-probe                 # dry run: prints the orders it WOULD place
 *   pnpm --filter @xrp/bot maker-probe --live          # places real LIMIT_MAKER orders
 *       [--hours 4] [--order-usd 3] [--margin-bps 15]
 *
 * Question: does the (apparently programmatic) flow on thin MEXC pairs trade with OUR resting orders?
 * Per pair: rest a post-only BUY inside the spread at min(fair·(1−m), ask − tick); once inventory exists,
 * rest a post-only SELL of it at max(fair·(1+m), bid + tick). Fair = mid(A/USDT) / mid(B/USDT).
 * Re-price every 30 s if fair moved > 5 bps. No hedging; exposure is capped instead.
 *
 * Safety: dry run by default; LIMIT_MAKER is the only order type in this file; caps: $3/order,
 * $12 open buys, $6 inventory per pair, $60 cumulative filled notional (then stop); every order has a
 * 'probe' clientOrderId; leftover probe orders are cancelled at start; on exit/error all our open orders
 * are cancelled and verified gone. Credentials: MEXC_API_KEY / MEXC_API_SECRET from bot/.env
 * (use a separate trade-only, IP-whitelisted key without withdrawal permission).
 *
 * Writes bot/data/probes/<UTC timestamp>/{events.ndjson, session.log, summary.json}.
 * Every 60 s it prints a STATUS line (running totals + open orders) and rewrites summary.json,
 * so a long run can be watched without waiting for the end.
 */
import { createHmac } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

/* ================= signed REST client ================= */

export const BASE_URL = 'https://api.mexc.com'

export function sign(totalParams: string, secret: string): string {
  return createHmac('sha256', secret).update(totalParams).digest('hex')
}

export class MexcApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
  ) {
    super(message)
    this.name = 'MexcApiError'
  }
}

type Params = Record<string, string | number | undefined>

export interface SignedClientOptions {
  apiKey: string
  apiSecret: string
  /** Server time minus local time, ms. */
  timeOffsetMs?: number
  recvWindow?: number
  fetchFn?: typeof fetch
  baseUrl?: string
}

export class SignedClient {
  private readonly fetchFn: typeof fetch
  private readonly baseUrl: string
  /** Server time minus local time (ms); adjustable because the local clock drifts during long runs. */
  private offsetMs: number
  constructor(private readonly o: SignedClientOptions) {
    this.fetchFn = o.fetchFn ?? fetch
    this.baseUrl = o.baseUrl ?? BASE_URL
    this.offsetMs = o.timeOffsetMs ?? 0
  }

  setTimeOffset(ms: number): void {
    this.offsetMs = ms
  }

  get timeOffsetMs(): number {
    return this.offsetMs
  }

  /** Builds query = params (insertion order) + recvWindow + timestamp, then appends &signature=… */
  buildQuery(params: Params, now = Date.now()): string {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v !== undefined) qs.append(k, String(v))
    qs.append('recvWindow', String(this.o.recvWindow ?? 5_000))
    qs.append('timestamp', String(Math.round(now + this.offsetMs)))
    const total = qs.toString()
    return `${total}&signature=${sign(total, this.o.apiSecret)}`
  }

  async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', p: string, params: Params = {}): Promise<T> {
    const url = `${this.baseUrl}${p}?${this.buildQuery(params)}`
    const res = await this.fetchFn(url, {
      method,
      headers: { 'X-MEXC-APIKEY': this.o.apiKey, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    const text = await res.text()
    let body: unknown
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    if (!res.ok) {
      const b = body as { code?: number; msg?: string } | null
      throw new MexcApiError(res.status, b?.code, `${method} ${p}: HTTP ${res.status} ${b?.msg ?? text.slice(0, 200)}`)
    }
    return body as T
  }
}

/** Server time minus local time, estimated at the midpoint of the request's round trip (whole ms: MEXC rejects fractional times). */
export async function measureServerOffset(fetchFn: typeof fetch = fetch, now: () => number = Date.now): Promise<{ offsetMs: number; rttMs: number }> {
  const t0 = now()
  const { serverTime } = await publicGet<{ serverTime: number }>(fetchFn, '/api/v3/time')
  const t1 = now()
  return { offsetMs: Math.round(serverTime - (t0 + t1) / 2), rttMs: t1 - t0 }
}

export async function publicGet<T>(fetchFn: typeof fetch, p: string): Promise<T> {
  const res = await fetchFn(BASE_URL + p, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`GET ${p}: HTTP ${res.status}`)
  return (await res.json()) as T
}

/* ================= exchange interface (fakeable) ================= */

export interface BookTop {
  bid: number
  ask: number
}
export interface PublicTrade {
  time: number
  price: number
  qty: number
  /** true → the seller was the aggressor (hits bids). */
  isBuyerMaker: boolean
}
export interface MyTrade {
  id: string
  orderId: string
  time: number
  price: number
  qty: number
  isBuyer: boolean
  isMaker: boolean
  commission: number
  commissionAsset: string
}
export interface OpenOrder {
  orderId: string
  clientOrderId: string
  side: 'BUY' | 'SELL'
  price: number
  origQty: number
}
export interface PlaceReq {
  symbol: string
  side: 'BUY' | 'SELL'
  price: string
  quantity: string
  clientOrderId: string
}

export interface ProbeExchange {
  bookTop(symbol: string): Promise<BookTop>
  publicTrades(symbol: string): Promise<PublicTrade[]>
  /** Live only. */
  placeLimitMaker(req: PlaceReq): Promise<{ orderId: string }>
  cancel(symbol: string, clientOrderId: string): Promise<void>
  openOrders(symbol: string): Promise<OpenOrder[]>
  myTrades(symbol: string, startTime: number): Promise<MyTrade[]>
  freeBalance(asset: string): Promise<number>
  /** All free balances from one account call (optional; v2 uses it to keep account calls rare). */
  freeBalances?(): Promise<Record<string, number>>
}

const n = (x: unknown) => (typeof x === 'number' ? x : Number(x))

export function mexcExchange(fetchFn: typeof fetch, signed: SignedClient | null): ProbeExchange {
  const need = () => {
    if (!signed) throw new Error('signed endpoint called in dry run')
    return signed
  }
  return {
    async bookTop(symbol) {
      const b = await publicGet<{ bidPrice: string; askPrice: string }>(fetchFn, `/api/v3/ticker/bookTicker?symbol=${symbol}`)
      return { bid: n(b.bidPrice), ask: n(b.askPrice) }
    },
    async publicTrades(symbol) {
      const ts = await publicGet<{ time: number; price: string; qty: string; isBuyerMaker: boolean }[]>(fetchFn, `/api/v3/trades?symbol=${symbol}&limit=1000`)
      return ts.map((t) => ({ time: n(t.time), price: n(t.price), qty: n(t.qty), isBuyerMaker: t.isBuyerMaker }))
    },
    async placeLimitMaker(r) {
      // The ONLY order-placing call in this tool: type is hard-coded to LIMIT_MAKER (post-only).
      const res = await need().request<{ orderId: string }>('POST', '/api/v3/order', {
        symbol: r.symbol,
        side: r.side,
        type: 'LIMIT_MAKER',
        quantity: r.quantity,
        price: r.price,
        newClientOrderId: r.clientOrderId,
      })
      return { orderId: String(res.orderId) }
    },
    async cancel(symbol, clientOrderId) {
      await need().request('DELETE', '/api/v3/order', { symbol, origClientOrderId: clientOrderId })
    },
    async openOrders(symbol) {
      const os = await need().request<{ orderId: string; clientOrderId: string; side: 'BUY' | 'SELL'; price: string; origQty: string }[]>('GET', '/api/v3/openOrders', { symbol })
      return os.map((o) => ({ orderId: String(o.orderId), clientOrderId: o.clientOrderId, side: o.side, price: n(o.price), origQty: n(o.origQty) }))
    },
    async myTrades(symbol, startTime) {
      const ts = await need().request<Record<string, unknown>[]>('GET', '/api/v3/myTrades', { symbol, startTime: Math.floor(startTime), limit: 100 })
      return ts.map((t) => ({
        id: String(t.id),
        orderId: String(t.orderId),
        time: n(t.time),
        price: n(t.price),
        qty: n(t.qty),
        isBuyer: t.isBuyer === true,
        isMaker: t.isMaker === true,
        commission: n(t.commission),
        commissionAsset: String(t.commissionAsset),
      }))
    },
    async freeBalance(asset) {
      const acc = await need().request<{ balances: { asset: string; free: string }[] }>('GET', '/api/v3/account')
      return n(acc.balances.find((b) => b.asset === asset)?.free ?? 0)
    },
    async freeBalances() {
      const acc = await need().request<{ balances: { asset: string; free: string }[] }>('GET', '/api/v3/account')
      return Object.fromEntries(acc.balances.map((b) => [b.asset, n(b.free)]))
    },
  }
}

/* ================= config ================= */

export interface PairSpec {
  symbol: string
  base: string
  quote: string
  /** Fair = mid(baseLeg) / mid(quoteLeg); both quoted in USDT. */
  baseLeg: string
  quoteLeg: string
  priceDecimals: number
  qtyDecimals: number
  minNotional: number
}

export const DEFAULT_PAIRS: PairSpec[] = [
  { symbol: 'BNBUSD1', base: 'BNB', quote: 'USD1', baseLeg: 'BNBUSDT', quoteLeg: 'USD1USDT', priceDecimals: 2, qtyDecimals: 4, minNotional: 1 },
  { symbol: 'SOLUSD1', base: 'SOL', quote: 'USD1', baseLeg: 'SOLUSDT', quoteLeg: 'USD1USDT', priceDecimals: 2, qtyDecimals: 2, minNotional: 1 },
  { symbol: 'LITUSDC', base: 'LIT', quote: 'USDC', baseLeg: 'LITUSDT', quoteLeg: 'USDCUSDT', priceDecimals: 4, qtyDecimals: 2, minNotional: 1 },
]

export interface ProbeConfig {
  live: boolean
  durationMs: number
  orderUsd: number
  marginBps: number
  repriceMoveBps: number
  maxOpenBuyUsd: number
  maxInventoryUsdPerPair: number
  maxFilledUsd: number
  hedgeFeeBps: number
  bookPollMs: number
  slowPollMs: number
  quoteEveryMs: number
  /** Running-totals STATUS line + summary rewrite interval. */
  statusEveryMs: number
  /** Transient errors are skipped; the run stops only if loop iterations keep failing this long. */
  maxErrorStreakMs: number
  pairs: PairSpec[]
}

export const DEFAULT_CONFIG: ProbeConfig = {
  live: false,
  durationMs: 4 * 3_600_000,
  orderUsd: 3,
  marginBps: 15,
  repriceMoveBps: 5,
  maxOpenBuyUsd: 12,
  maxInventoryUsdPerPair: 6,
  maxFilledUsd: 60,
  hedgeFeeBps: 5,
  bookPollMs: 2_000,
  slowPollMs: 10_000,
  quoteEveryMs: 30_000,
  statusEveryMs: 60_000,
  maxErrorStreakMs: 180_000,
  pairs: DEFAULT_PAIRS,
}

/* ================= pricing (pure) ================= */

const pow10 = (d: number) => 10 ** d
export const floorTo = (x: number, d: number) => Math.floor(x * pow10(d) + 1e-9) / pow10(d)
export const ceilTo = (x: number, d: number) => Math.ceil(x * pow10(d) - 1e-9) / pow10(d)

/** Post-only buy inside the spread: min(fair·(1−m), ask − tick), floored to the tick. */
export function buyPrice(fair: number, top: BookTop, marginBps: number, d: number): number {
  const tick = 1 / pow10(d)
  return floorTo(Math.min(fair * (1 - marginBps / 1e4), top.ask - tick), d)
}

/** Post-only sell: max(fair·(1+m), bid + tick), ceiled to the tick. */
export function sellPrice(fair: number, top: BookTop, marginBps: number, d: number): number {
  const tick = 1 / pow10(d)
  return ceilTo(Math.max(fair * (1 + marginBps / 1e4), top.bid + tick), d)
}

export const fairOf = (baseLeg: BookTop, quoteLeg: BookTop) => (baseLeg.bid + baseLeg.ask) / 2 / ((quoteLeg.bid + quoteLeg.ask) / 2)
const bpsDiff = (a: number, b: number) => (Math.abs(a - b) / b) * 1e4

/* ================= engine ================= */

interface Quote {
  clientOrderId: string
  orderId?: string
  symbol: string
  side: 'BUY' | 'SELL'
  price: number
  qty: number
  fairAtPlace: number
  placedAt: number
  closedAt?: number
}

interface Fill extends MyTrade {
  symbol: string
  fairAtFill: number | null
  hedgeCostBps: number | null
}

export interface ProbeDeps {
  ex: ProbeExchange
  now: () => number
  sleep: (ms: number) => Promise<void>
  log: (msg: string) => void
  event: (e: Record<string, unknown>) => void
  /** Called every statusEveryMs and once at the end with the current summary (e.g. to rewrite summary.json). */
  onStatus?: (summary: ProbeSummary) => void
}

export class MakerProbe {
  private readonly books = new Map<string, { t: number; top: BookTop }[]>()
  private readonly quotes: Quote[] = []
  private readonly open = new Map<string, Quote>() // clientOrderId → quote
  private readonly fills = new Map<string, Fill>() // trade id → fill
  private readonly publicTrades = new Map<string, Map<string, PublicTrade & { symbol: string }>>()
  private readonly inventory = new Map<string, number>() // base qty from our fills (net), plus seeded holdings
  private readonly startingInventory = new Map<string, number>()
  private filledUsd = 0
  private seq = 0
  private stopping = false
  private stopReason = ''
  readonly startedAt: number

  constructor(
    readonly cfg: ProbeConfig,
    private readonly d: ProbeDeps,
  ) {
    this.startedAt = d.now()
    for (const p of cfg.pairs) {
      this.inventory.set(p.symbol, 0)
      this.publicTrades.set(p.symbol, new Map())
    }
  }

  requestStop(reason: string): void {
    if (!this.stopping) this.d.log(`stop requested: ${reason}`)
    this.stopping = true
    this.stopReason ||= reason
  }

  /** Main loop. Always ends with cleanup (cancel + verify) in live mode. */
  async run(): Promise<ReturnType<MakerProbe['summary']>> {
    const { cfg, d } = this
    try {
      if (cfg.live) {
        await this.cancelLeftovers()
        await this.pollBooks()
        await this.seedInventory()
      }
      let lastSlow = Number.NEGATIVE_INFINITY
      let lastQuote = Number.NEGATIVE_INFINITY
      let lastStatus = this.startedAt
      let errorSince: number | null = null
      const endAt = this.startedAt + cfg.durationMs
      while (!this.stopping) {
        const loopStart = d.now()
        try {
          await this.pollBooks()
          if (loopStart - lastSlow >= cfg.slowPollMs) {
            await this.pollPublicTrades()
            if (cfg.live) await this.pollMyTrades()
            lastSlow = loopStart
          }
          const filledChanged = this.consumeFillFlag()
          if (filledChanged || loopStart - lastQuote >= cfg.quoteEveryMs) {
            await this.maintainQuotes()
            lastQuote = loopStart
          }
          errorSince = null
        } catch (err) {
          // Transient failures (timeouts, 5xx) skip this iteration; only a persistent streak stops the run.
          const msg = err instanceof Error ? err.message : String(err)
          errorSince ??= loopStart
          const streak = d.now() - errorSince
          d.log(`iteration error (streak ${(streak / 1000).toFixed(0)} s, continuing): ${msg}`)
          if (streak >= cfg.maxErrorStreakMs) this.requestStop(`errors persisted ${(streak / 1000).toFixed(0)} s: ${msg}`)
        }
        if (loopStart - lastStatus >= cfg.statusEveryMs) {
          lastStatus = loopStart
          this.emitStatus()
        }
        if (this.filledUsd >= cfg.maxFilledUsd) this.requestStop(`cumulative filled notional $${this.filledUsd.toFixed(2)} ≥ cap $${cfg.maxFilledUsd}`)
        if (d.now() >= endAt) this.requestStop('duration elapsed')
        if (!this.stopping) await d.sleep(Math.max(0, cfg.bookPollMs - (d.now() - loopStart)))
      }
    } catch (err) {
      this.stopReason ||= `error: ${err instanceof Error ? err.message : String(err)}`
      d.log(`ERROR ${this.stopReason}`)
    } finally {
      if (cfg.live) await this.cancelAllOurs()
      if (cfg.live) await this.pollMyTrades().catch((e: unknown) => d.log(`final myTrades failed: ${String(e)}`))
    }
    return this.emitStatus()
  }

  /** Log a one-line STATUS with running totals and open orders; hand the summary to onStatus. */
  private emitStatus(): ProbeSummary {
    const s = this.summary()
    this.d.log(statusLine(s, this.openQuotes()))
    try {
      this.d.onStatus?.(s)
    } catch (err) {
      this.d.log(`onStatus failed: ${String(err)}`)
    }
    return s
  }

  openQuotes(): { side: 'BUY' | 'SELL'; symbol: string; qty: number; price: number }[] {
    return [...this.open.values()].map((q) => ({ side: q.side, symbol: q.symbol, qty: q.qty, price: q.price }))
  }

  /* ---------- polling ---------- */

  private async pollBooks(): Promise<void> {
    const syms = new Set<string>()
    for (const p of this.cfg.pairs) [p.symbol, p.baseLeg, p.quoteLeg].forEach((s) => syms.add(s))
    for (const s of syms) {
      try {
        const top = await this.d.ex.bookTop(s)
        const arr = this.books.get(s) ?? []
        arr.push({ t: this.d.now(), top })
        if (arr.length > 20_000) arr.shift()
        this.books.set(s, arr)
      } catch (err) {
        this.d.log(`bookTop ${s} failed: ${String(err)}`)
      }
    }
  }

  private async pollPublicTrades(): Promise<void> {
    for (const p of this.cfg.pairs) {
      try {
        const ts = await this.d.ex.publicTrades(p.symbol)
        const m = this.publicTrades.get(p.symbol)!
        for (const t of ts) {
          if (t.time < this.startedAt) continue
          const key = `${t.time}|${t.price}|${t.qty}|${t.isBuyerMaker}`
          if (m.has(key)) continue
          m.set(key, { ...t, symbol: p.symbol })
          this.d.event({ type: 'publicTrade', symbol: p.symbol, ...t })
        }
      } catch (err) {
        this.d.log(`publicTrades ${p.symbol} failed: ${String(err)}`)
      }
    }
  }

  private fillFlag = false
  private consumeFillFlag(): boolean {
    const f = this.fillFlag
    this.fillFlag = false
    return f
  }

  private async pollMyTrades(): Promise<void> {
    for (const p of this.cfg.pairs) {
      const ts = await this.d.ex.myTrades(p.symbol, this.startedAt)
      for (const t of ts) {
        if (this.fills.has(t.id)) continue
        const ours = [...this.quotes].some((q) => q.orderId === t.orderId)
        if (!ours) continue // a manual trade on the same symbol is not ours
        const fair = this.fairAt(p, t.time)
        const fill: Fill = { ...t, symbol: p.symbol, fairAtFill: fair, hedgeCostBps: this.hedgeCostAt(p, t.time) }
        this.fills.set(t.id, fill)
        const baseDelta = (t.isBuyer ? t.qty : -t.qty) - (t.commissionAsset === p.base ? t.commission : 0)
        this.inventory.set(p.symbol, (this.inventory.get(p.symbol) ?? 0) + baseDelta)
        this.filledUsd += t.price * t.qty * this.quoteUsd(p, t.time)
        this.fillFlag = true
        this.d.event({ type: 'fill', ...fill })
        this.d.log(`FILL ${p.symbol} ${t.isBuyer ? 'BUY' : 'SELL'} ${t.qty} @ ${t.price} (maker=${t.isMaker}, fee ${t.commission} ${t.commissionAsset}); filled total $${this.filledUsd.toFixed(2)}`)
      }
    }
  }

  /* ---------- quoting ---------- */

  private latest(symbol: string): BookTop | undefined {
    return this.books.get(symbol)?.at(-1)?.top
  }

  private sampleAt(symbol: string, t: number): BookTop | undefined {
    const arr = this.books.get(symbol)
    if (!arr?.length) return undefined
    let lo = 0
    let hi = arr.length - 1
    let ans = -1
    while (lo <= hi) {
      const m = (lo + hi) >> 1
      if (arr[m]!.t <= t) {
        ans = m
        lo = m + 1
      } else hi = m - 1
    }
    return ans >= 0 ? arr[ans]!.top : undefined
  }

  private fairAt(p: PairSpec, t: number): number | null {
    const a = this.sampleAt(p.baseLeg, t)
    const b = this.sampleAt(p.quoteLeg, t)
    return a && b ? fairOf(a, b) : null
  }

  private hedgeCostAt(p: PairSpec, t: number): number | null {
    const a = this.sampleAt(p.baseLeg, t)
    const b = this.sampleAt(p.quoteLeg, t)
    if (!a || !b) return null
    const half = (x: BookTop) => ((x.ask - x.bid) / ((x.ask + x.bid) / 2) / 2) * 1e4
    return this.cfg.hedgeFeeBps + half(a) + half(b)
  }

  /** USD per unit of the pair's quote asset (via quoteLeg, quoted in USDT). */
  private quoteUsd(p: PairSpec, t: number): number {
    const b = this.sampleAt(p.quoteLeg, t) ?? this.latest(p.quoteLeg)
    return b ? (b.bid + b.ask) / 2 : 1
  }

  private openBuyUsd(): number {
    let s = 0
    for (const q of this.open.values()) if (q.side === 'BUY') s += q.price * q.qty
    return s
  }

  private async maintainQuotes(): Promise<void> {
    const t = this.d.now()
    for (const p of this.cfg.pairs) {
      const top = this.latest(p.symbol)
      const fair = this.fairAt(p, t)
      if (!top || fair === null || !(top.ask > top.bid)) continue
      const qUsd = this.quoteUsd(p, t)
      const inv = this.inventory.get(p.symbol) ?? 0
      const invUsd = inv * fair * qUsd

      // BUY: while inventory + one order stays within the per-pair cap and open buys within the global cap.
      const wantBuy = invUsd + this.cfg.orderUsd <= this.cfg.maxInventoryUsdPerPair
      const bp = buyPrice(fair, top, this.cfg.marginBps, p.priceDecimals)
      const bq = floorTo(this.cfg.orderUsd / qUsd / bp, p.qtyDecimals)
      await this.ensure(p, 'BUY', wantBuy && bq * bp >= p.minNotional, bp, bq, fair, (newUsd) => this.openBuyUsd() + newUsd <= this.cfg.maxOpenBuyUsd)

      // SELL: whatever inventory we hold, limited by the free balance in live mode.
      let sq = floorTo(Math.max(0, inv), p.qtyDecimals)
      if (this.cfg.live && sq > 0) sq = Math.min(sq, floorTo(await this.d.ex.freeBalance(p.base), p.qtyDecimals))
      const sp = sellPrice(fair, top, this.cfg.marginBps, p.priceDecimals)
      await this.ensure(p, 'SELL', sq * sp >= p.minNotional, sp, sq, fair, () => true)
    }
    if (this.cfg.live) await this.reconcileOpen()
  }

  /** Keep exactly one order on this side, re-placing it if price/qty changed materially. */
  private async ensure(p: PairSpec, side: 'BUY' | 'SELL', want: boolean, price: number, qty: number, fair: number, capOk: (newUsd: number) => boolean): Promise<void> {
    const cur = [...this.open.values()].find((q) => q.symbol === p.symbol && q.side === side)
    // Re-price only when fair moved > repriceMoveBps (no tick-by-tick churn); a SELL also follows inventory changes.
    const stale = cur && (bpsDiff(cur.fairAtPlace, fair) > this.cfg.repriceMoveBps || (side === 'SELL' && Math.abs(cur.qty - qty) > 1e-12))
    if (cur && (!want || stale)) await this.cancelQuote(cur)
    if (!want || (cur && !stale)) return
    const usd = price * qty * this.quoteUsd(p, this.d.now())
    if (side === 'BUY' && (usd > this.cfg.orderUsd * 1.0001 || !capOk(usd))) {
      this.d.log(`skip BUY ${p.symbol}: cap (order $${usd.toFixed(2)}, open buys $${this.openBuyUsd().toFixed(2)})`)
      return
    }
    const q: Quote = { clientOrderId: `probe${Date.now().toString(36)}${(this.seq++).toString(36)}`, symbol: p.symbol, side, price, qty, fairAtPlace: fair, placedAt: this.d.now() }
    const top = this.latest(p.symbol)
    const req: PlaceReq = { symbol: p.symbol, side, price: price.toFixed(p.priceDecimals), quantity: qty.toFixed(p.qtyDecimals), clientOrderId: q.clientOrderId }
    const edgeBps = ((side === 'BUY' ? fair - price : price - fair) / fair) * 1e4
    const inside = top ? price > top.bid && price < top.ask : false
    if (!this.cfg.live) {
      this.d.log(`DRY ${side} ${p.symbol} ${req.quantity} @ ${req.price} (fair ${fair.toFixed(p.priceDecimals + 2)}, edge ${edgeBps.toFixed(1)} bps, inside=${inside}, book ${top?.bid}/${top?.ask})`)
      this.d.event({ type: 'dryOrder', ...req, fair, edgeBps, inside })
      return
    }
    try {
      const { orderId } = await this.d.ex.placeLimitMaker(req)
      q.orderId = orderId
      this.quotes.push(q)
      this.open.set(q.clientOrderId, q)
      this.d.event({ type: 'place', ...req, orderId, fair, edgeBps, inside, at: q.placedAt })
      this.d.log(`PLACE ${side} ${p.symbol} ${req.quantity} @ ${req.price} (edge ${edgeBps.toFixed(1)} bps, inside=${inside})`)
    } catch (err) {
      this.d.event({ type: 'placeRejected', ...req, error: String(err) })
      this.d.log(`place rejected ${side} ${p.symbol} @ ${req.price}: ${String(err)}`)
    }
  }

  private async cancelQuote(q: Quote): Promise<void> {
    try {
      await this.d.ex.cancel(q.symbol, q.clientOrderId)
    } catch (err) {
      this.d.log(`cancel ${q.clientOrderId} failed (may already be filled/closed): ${String(err)}`)
    }
    q.closedAt = this.d.now()
    this.open.delete(q.clientOrderId)
    this.d.event({ type: 'cancel', clientOrderId: q.clientOrderId, symbol: q.symbol, side: q.side, at: q.closedAt })
  }

  /**
   * Treat coins already held (e.g. left over from an interrupted run) as inventory to sell, capped at
   * maxInventoryUsdPerPair per pair so the probe never touches more of the account than that.
   */
  private async seedInventory(): Promise<void> {
    for (const p of this.cfg.pairs) {
      const t = this.d.now()
      const fair = this.fairAt(p, t)
      if (fair === null) continue
      const free = await this.d.ex.freeBalance(p.base)
      const capQty = this.cfg.maxInventoryUsdPerPair / (fair * this.quoteUsd(p, t))
      const seeded = floorTo(Math.min(free, capQty), p.qtyDecimals)
      this.startingInventory.set(p.symbol, seeded)
      if (seeded <= 0) continue
      this.inventory.set(p.symbol, seeded)
      this.d.log(`starting inventory ${p.symbol}: ${seeded} ${p.base} (free ${free}, cap $${this.cfg.maxInventoryUsdPerPair}) will be offered for sale`)
      this.d.event({ type: 'seedInventory', symbol: p.symbol, qty: seeded, free })
    }
  }

  /**
   * Orders we think are open but the exchange no longer lists were filled (or closed): mark closed.
   * Probe orders the exchange lists but we don't know (a placement that timed out but went through)
   * are adopted, so their fills are attributed and they are re-priced/cancelled normally.
   */
  private async reconcileOpen(): Promise<void> {
    for (const p of this.cfg.pairs) {
      const orders = await this.d.ex.openOrders(p.symbol)
      const listed = new Set(orders.map((o) => o.clientOrderId))
      for (const o of orders) {
        if (!o.clientOrderId?.startsWith('probe') || this.open.has(o.clientOrderId)) continue
        if (this.quotes.some((q) => q.clientOrderId === o.clientOrderId)) continue // already closed by us
        const fair = this.fairAt(p, this.d.now()) ?? o.price
        const q: Quote = { clientOrderId: o.clientOrderId, orderId: o.orderId, symbol: p.symbol, side: o.side, price: o.price, qty: o.origQty, fairAtPlace: fair, placedAt: this.d.now() }
        this.quotes.push(q)
        this.open.set(q.clientOrderId, q)
        this.d.log(`adopted unknown probe order ${o.clientOrderId} (${o.side} ${o.origQty} @ ${o.price})`)
        this.d.event({ type: 'adopted', ...q })
      }
      for (const q of [...this.open.values()]) {
        if (q.symbol !== p.symbol || listed.has(q.clientOrderId)) continue
        q.closedAt = this.d.now()
        this.open.delete(q.clientOrderId)
        this.d.event({ type: 'closedByExchange', clientOrderId: q.clientOrderId, symbol: q.symbol, side: q.side, at: q.closedAt })
      }
    }
  }

  private async cancelLeftovers(): Promise<void> {
    for (const p of this.cfg.pairs) {
      for (const o of await this.d.ex.openOrders(p.symbol)) {
        if (!o.clientOrderId?.startsWith('probe')) continue
        this.d.log(`cancelling leftover ${o.clientOrderId} on ${p.symbol}`)
        await this.d.ex.cancel(p.symbol, o.clientOrderId)
      }
    }
  }

  /** Cancel every open probe order and verify none remain (3 attempts). */
  private async cancelAllOurs(): Promise<void> {
    for (let attempt = 1; attempt <= 3; attempt++) {
      let remaining = 0
      for (const p of this.cfg.pairs) {
        try {
          const listed = (await this.d.ex.openOrders(p.symbol)).filter((o) => o.clientOrderId?.startsWith('probe'))
          for (const o of listed) {
            try {
              await this.d.ex.cancel(p.symbol, o.clientOrderId)
            } catch (err) {
              this.d.log(`cancel ${o.clientOrderId} failed: ${String(err)}`)
            }
          }
          remaining += (await this.d.ex.openOrders(p.symbol)).filter((o) => o.clientOrderId?.startsWith('probe')).length
        } catch (err) {
          remaining++
          this.d.log(`cleanup ${p.symbol} failed: ${String(err)}`)
        }
      }
      for (const q of this.open.values()) q.closedAt ??= this.d.now()
      this.open.clear()
      if (remaining === 0) {
        this.d.log('cleanup: no probe orders remain open')
        return
      }
      this.d.log(`cleanup attempt ${attempt}: ${remaining} probe orders still open; retrying`)
      await this.d.sleep(1_000)
    }
    this.d.log('!!! CLEANUP INCOMPLETE — check open orders on MEXC manually')
  }

  /* ---------- summary ---------- */

  summary() {
    const now = this.d.now()
    const hours = (now - this.startedAt) / 3_600_000
    const perPair = this.cfg.pairs.map((p) => {
      const fills = [...this.fills.values()].filter((f) => f.symbol === p.symbol)
      const qs = this.quotes.filter((q) => q.symbol === p.symbol)
      const windows = qs.map((q) => ({ side: q.side, price: q.price, from: q.placedAt, to: q.closedAt ?? now }))
      const restingMs = (side: 'BUY' | 'SELL') => windows.filter((w) => w.side === side).reduce((s, w) => s + (w.to - w.from), 0)

      // Eligible public prints: while our order rested, an aggressor traded at or through our price.
      let eligibleUsd = 0
      for (const t of this.publicTrades.get(p.symbol)!.values()) {
        const hit = windows.some((w) => t.time >= w.from && t.time <= w.to && (w.side === 'BUY' ? t.isBuyerMaker && t.price <= w.price : !t.isBuyerMaker && t.price >= w.price))
        if (hit) eligibleUsd += t.price * t.qty * this.quoteUsd(p, t.time)
      }
      const ourUsd = fills.reduce((s, f) => s + f.price * f.qty * this.quoteUsd(p, f.time), 0)

      const fillStats = fills.map((f) => {
        const edge = f.fairAtFill === null ? null : ((f.isBuyer ? f.fairAtFill - f.price : f.price - f.fairAtFill) / f.fairAtFill) * 1e4
        const mk = (h: number) => {
          const fair = this.fairAt(p, f.time + h)
          return fair === null || f.time + h > now ? null : (((f.isBuyer ? 1 : -1) * (fair - f.price)) / f.price) * 1e4
        }
        return { side: f.isBuyer ? 'BUY' : 'SELL', usd: f.price * f.qty * this.quoteUsd(p, f.time), maker: f.isMaker, commission: f.commission, commissionAsset: f.commissionAsset, edgeBps: edge, netEdgeBps: edge === null || f.hedgeCostBps === null ? null : edge - f.hedgeCostBps, markout2s: mk(2_000), markout10s: mk(10_000), markout60s: mk(60_000) }
      })
      const mean = (xs: (number | null)[]) => {
        const v = xs.filter((x): x is number => x !== null && Number.isFinite(x))
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
      }
      return {
        symbol: p.symbol,
        quotes: qs.length,
        restingHours: { buy: restingMs('BUY') / 3_600_000, sell: restingMs('SELL') / 3_600_000 },
        fills: fills.length,
        fillsPerHour: hours > 0 ? fills.length / hours : 0,
        ourFilledUsd: ourUsd,
        eligiblePrintUsd: eligibleUsd,
        interceptionPct: eligibleUsd > 0 ? (100 * ourUsd) / eligibleUsd : null,
        meanEdgeBps: mean(fillStats.map((f) => f.edgeBps)),
        meanNetEdgeBps: mean(fillStats.map((f) => f.netEdgeBps)),
        meanMarkout: { '2s': mean(fillStats.map((f) => f.markout2s)), '10s': mean(fillStats.map((f) => f.markout10s)), '60s': mean(fillStats.map((f) => f.markout60s)) },
        commissions: fillStats.map((f) => `${f.commission} ${f.commissionAsset}`),
        allMaker: fills.every((f) => f.isMaker),
        startingInventoryBase: this.startingInventory.get(p.symbol) ?? 0,
        inventoryBase: this.inventory.get(p.symbol) ?? 0,
        publicPrints: this.publicTrades.get(p.symbol)!.size,
      }
    })

    const totalFills = perPair.reduce((s, x) => s + x.fills, 0)
    const ourUsd = perPair.reduce((s, x) => s + x.ourFilledUsd, 0)
    const eligibleUsd = perPair.reduce((s, x) => s + x.eligiblePrintUsd, 0)
    const interception = eligibleUsd > 0 ? (100 * ourUsd) / eligibleUsd : null
    const weightedNet = ourUsd > 0 ? perPair.reduce((s, x) => s + (x.meanNetEdgeBps ?? 0) * x.ourFilledUsd, 0) / ourUsd : null
    // Capacity projection: eligible flow per day × interception × mean net edge (independent of our tiny size).
    const projectedUsdPerDay = hours > 0 && interception !== null && weightedNet !== null ? (eligibleUsd / hours) * 24 * (interception / 100) * (weightedNet / 1e4) : null
    // Only a run that reached its planned end (or the filled-notional cap) yields a valid verdict.
    const complete = this.stopReason === 'duration elapsed' || this.stopReason.startsWith('cumulative filled')
    const kill: string[] = []
    if (totalFills < 10) kill.push(`fills ${totalFills} < 10`)
    if (interception === null || interception < 10) kill.push(`interception ${interception === null ? 'n/a' : interception.toFixed(1) + '%'} < 10%`)
    if (weightedNet === null || weightedNet <= 0) kill.push(`mean net edge ${weightedNet === null ? 'n/a' : weightedNet.toFixed(1)} bps ≤ 0`)
    if (projectedUsdPerDay === null || projectedUsdPerDay < 10) kill.push(`projected $${projectedUsdPerDay === null ? 'n/a' : projectedUsdPerDay.toFixed(2)}/day < $10`)

    return {
      live: this.cfg.live,
      startedAt: new Date(this.startedAt).toISOString(),
      hours,
      stopReason: this.stopReason,
      config: { ...this.cfg, pairs: this.cfg.pairs.map((p) => p.symbol) },
      totals: { fills: totalFills, ourFilledUsd: ourUsd, eligiblePrintUsd: eligibleUsd, interceptionPct: interception, meanNetEdgeBps: weightedNet, projectedUsdPerDay },
      perPair,
      complete,
      verdict: !this.cfg.live
        ? 'dry run (no verdict)'
        : `${complete ? '' : `INCOMPLETE (stopped: ${this.stopReason || 'still running'}) — not a valid verdict; `}${kill.length ? `KILL: ${kill.join('; ')}` : 'CONTINUE: all pre-registered thresholds met'}`,
    }
  }
}

export type ProbeSummary = ReturnType<MakerProbe['summary']>

const fmt = (x: number | null | undefined, digits = 1, suffix = '') => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : `${x.toFixed(digits)}${suffix}`)
const signed = (x: number | null, digits = 1) => (x === null || !Number.isFinite(x) ? 'n/a' : `${x >= 0 ? '+' : ''}${x.toFixed(digits)}`)

/** e.g. "STATUS 01:02:00 | fills 3 ($8.70) | interception 22.0% | net edge +11.2 bps | proj $4.10/day | open: BUY SOLUSD1 0.02@110.08" */
export function statusLine(s: ProbeSummary, open: { side: string; symbol: string; qty: number; price: number }[]): string {
  const secs = Math.floor(s.hours * 3600)
  const hms = [Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60].map((v) => String(v).padStart(2, '0')).join(':')
  const t = s.totals
  const openTxt = open.length ? open.map((o) => `${o.side} ${o.symbol} ${o.qty}@${o.price}`).join(', ') : 'none'
  return (
    `STATUS ${hms} | fills ${t.fills} ($${t.ourFilledUsd.toFixed(2)}) | interception ${fmt(t.interceptionPct, 1, '%')} | ` +
    `net edge ${signed(t.meanNetEdgeBps)} bps | proj ${t.projectedUsdPerDay === null ? 'n/a' : `$${t.projectedUsdPerDay.toFixed(2)}`}/day | open: ${openTxt}`
  )
}

/* ================= CLI ================= */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { live: { type: 'boolean' }, hours: { type: 'string' }, 'order-usd': { type: 'string' }, 'margin-bps': { type: 'string' } },
  })
  const cfg: ProbeConfig = {
    ...DEFAULT_CONFIG,
    live: values.live === true,
    durationMs: (values.hours ? Number(values.hours) : 4) * 3_600_000,
    orderUsd: values['order-usd'] ? Math.min(Number(values['order-usd']), 3) : DEFAULT_CONFIG.orderUsd, // hard ceiling $3
    marginBps: values['margin-bps'] ? Number(values['margin-bps']) : DEFAULT_CONFIG.marginBps,
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const dir = path.join(BOT_ROOT, 'data', 'probes', `${stamp}${cfg.live ? '' : '-dry'}`)
  mkdirSync(dir, { recursive: true })
  const log = (m: string) => {
    const line = `${new Date().toISOString()} ${m}\n`
    process.stderr.write(line)
    appendFileSync(path.join(dir, 'session.log'), line)
  }
  const event = (e: Record<string, unknown>) => appendFileSync(path.join(dir, 'events.ndjson'), `${JSON.stringify({ t: Date.now(), ...e })}\n`)

  let signed: SignedClient | null = null
  if (cfg.live) {
    const envFile = path.join(BOT_ROOT, '.env')
    if (existsSync(envFile)) process.loadEnvFile(envFile)
    const apiKey = process.env.MEXC_API_KEY
    const apiSecret = process.env.MEXC_API_SECRET
    if (!apiKey || !apiSecret) throw new Error('--live requires MEXC_API_KEY and MEXC_API_SECRET in bot/.env')
    const { serverTime } = await publicGet<{ serverTime: number }>(fetch, '/api/v3/time')
    signed = new SignedClient({ apiKey, apiSecret, timeOffsetMs: serverTime - Date.now() })
  }

  const writeSummary = (s: ProbeSummary) => writeFileSync(path.join(dir, 'summary.json'), `${JSON.stringify(s, null, 2)}\n`)
  const probe = new MakerProbe(cfg, { ex: mexcExchange(fetch, signed), now: Date.now, sleep, log, event, onStatus: writeSummary })
  let interrupts = 0
  const onSignal = (sig: string) => {
    interrupts++
    if (interrupts > 1) {
      log('second interrupt: exiting immediately — CHECK OPEN ORDERS ON MEXC')
      process.exit(130)
    }
    probe.requestStop(sig)
  }
  process.on('SIGINT', () => onSignal('SIGINT'))
  process.on('SIGTERM', () => onSignal('SIGTERM'))

  log(`maker probe ${cfg.live ? 'LIVE' : 'DRY RUN'}: ${cfg.pairs.map((p) => p.symbol).join(', ')}; $${cfg.orderUsd}/order, margin ${cfg.marginBps} bps, ${cfg.durationMs / 3_600_000} h → ${dir}`)
  const summary = await probe.run() // final summary.json is written via onStatus
  process.stdout.write(`[maker-probe] ${JSON.stringify(summary)}\n`)
  log(`VERDICT: ${summary.verdict}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`maker-probe failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
