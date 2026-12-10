/**
 * Maker probe v3 — XRP-only two-sided quoting with a REAL hedge on XRPUSDT
 * (LIVE-CAPABLE ANALYSIS TOOL — plain numbers; not a bot module).
 *
 *   pnpm --filter @xrp/bot maker-probe-v3            # dry run: paper fills from public prints, paper hedges
 *   pnpm --filter @xrp/bot maker-probe-v3 --live     # real quotes + real MARKET hedges on XRPUSDT
 *   cd bot && node --import tsx tools/maker-probe-v3.ts --live   # LIVE on Windows: no .cmd launcher, so Ctrl+C
 *                                                                # reaches the probe and cleanup runs
 *   Stop cleanly at any time: create the file bot/data/STOP (or press Ctrl+C ONCE in a plain-node run).
 *   Dashboard: http://127.0.0.1:8787/bot/stream (DASHBOARD_PORT), STOP from the UI needs BOT_CONTROL_TOKEN in
 *   bot/.env; [--no-dashboard] turns it off. The probe never depends on the dashboard.
 *       [--hours 4] [--round-trips 30] [--order-usd 2 ($1.5-$50; size-based limits scale with it)] [--margin-bps 10] [--cancel-edge-bps 5] [--min-spread-bps 8]
 *       [--pairs XRPUSD1,XRPUSDC (default both; e.g. --pairs XRPUSD1)] [--guard (momentum guard on: 2 bps / 2 s)] [--guard-bps N]
 *       [--early-warning (Binance early warning on: 2 bps / 200 ms)] [--early-warning-bps N] [--leader binance-spot|binance-perp] [--no-rebalance]
 *       [--quiet-hourly (no quotes from HH:59:30 to HH:09:00)]
 *   Stops at --round-trips hedged round trips (0 = never) or after --hours, whichever comes first.
 *
 * Why XRP only: fee-check showed this account pays 0 taker via API on XRPUSDT, USD1USDT and USDCUSDT, so a fill
 * on XRPUSD1 / XRPUSDC can be hedged for ~0.8 bps (half-spreads) instead of ~5.5 bps.
 *
 * Quoting (from v2): fair = mid(XRPUSDT) / mid(QUOTEUSDT) from the 100 ms book-ticker stream; post-only bid at
 * fair·(1−m) and ask at fair·(1+m), kept inside the spread; cancelled IMMEDIATELY when the edge vs the current fair
 * leaves [cancelEdgeBps, tooFarEdgeBps], or when data is stale / a stream is down.
 *
 * Speed and cushion (introduced in v3.2):
 *   - prices come from the 10 ms book-ticker stream (was 100 ms): fair value reacts up to ~90 ms sooner;
 *   - momentum guard (OFF by default; --guard / the dashboard's Guard switch): when XRPUSDT's mid moves ≥ 2 bps
 *     (GUARD_ON_BPS) within guardWindowMs (1 s), the quotes on the side about to be run over are cancelled at once —
 *     XRP falling → our bids, rising → our asks — and that side stays off for guardPauseMs (2 s); the other side keeps
 *     quoting. (2026-10-23 paper A/B, 3 h: a 2 bps move did not predict the next 5 s — 30 % continued, 35 % reversed —
 *     so the former 5 s pause mostly cost fills: off earned +12 %, a 2 s pause +6 % vs 5 s. Paper cancels instantly,
 *     so the value of the cancel itself during a live race is untested: hence a switch, not a deletion.)
 *   - normal quotes sit marginBps (10) from fair and are cancelled below cancelEdgeBps (5) — a wider cushion, so a fill
 *     that slips through after a move still has edge left;
 *
 * v3.3 (Binance early warning; OFF by default since 2026-10-28, --early-warning / the dashboard switch):
 *   - Binance spot XRPUSDT moves ~55 ms before MEXC spot (lead-lag screen from the Tokyo VPS, where it beat the
 *     Binance perpetual: 55 vs 48 ms, follow rate 81 %, corr 0.43; --leader binance-perp switches); when its mid moves
 *     ≥ leaderGuardBps (2) within leaderWindowMs (200 ms), the quotes on the side about to be run over are pulled at
 *     once and that side stays off for leaderPauseMs (5 s) — the momentum guard, triggered by the faster market;
 *   - Binance connection lost, or no Binance price for > leaderStaleMs (10 s) → all quotes cancelled, no quoting until
 *     it is back. (Binance only sends a price when it changes: at quiet hours a 2 s limit raised false alarms.)
 *
 * Network outages (2026-10-28; a 3-minute MEXC timeout ended the first Tokyo live run after 49 h): network errors
 * (timeouts, refused or reset connections, recvWindow rejections of delayed requests, HTTP 5xx) for
 * outagePauseAfterMs (30 s) pause quoting — quotes cancelled, nothing new placed. When requests work again, open
 * orders are reconciled (strays cancelled), missed fills picked up and open hedges confirmed BEFORE quoting resumes.
 * The run stops if the outage lasts maxOutageMs (30 min). Since 2026-10-30 this holds with an open position too: the
 * 33 h run stopped because an unconfirmed hedge counted as one, and stopping cannot hedge either, while the pause
 * settles the position as soon as MEXC answers. Other errors (keys, permissions, …) keep the old rule: stop after
 * maxErrorStreakMs (180 s).
 *
 * Hedges "unknown to the exchange" (2026-10-30): after a timed-out send MEXC answered "unknown" for hedges it filled
 * 0.3 s later (3 times in the 33 h run). A hedge is now declared failed only after hedgeUnknownGraceMs (10 s) of
 * "unknown"; a fill that still arrives for a failed hedge is booked without releasing its quantity a second time.
 * Quote fills that offset each other (a buy and a sell still open while no hedge is in flight) are closed against
 * each other at the XRPUSDT mid ("netted"), so a later hedge is never paired with a fill from an hour ago; netted
 * round trips are left out of hedge speed and slippage.
 *
 * Hourly quiet window (OFF by default; --quiet-hourly / the dashboard switch): on the Tokyo VPS, network errors and
 * delayed requests cluster in minutes :00-:09 of every hour, and round trips there lost money (49 h run: -12.7 bps
 * vs +10.3 bps the rest of the hour). With the switch on, all quotes are cancelled from HH:59:30 to HH:09:00
 * (quietStartSec / quietEndSec, seconds into the hour) and nothing new is placed; hedging carries on as usual.
 *
 * Small leftovers: MEXC cannot hedge less than ~$1 (minHedgeUsd 1.05), so a partial fill below that waits for the next
 * fill. Those round trips are counted under smallLeftovers, not in hedgeDelayMs (which then shows real hedge speed).
 *
 * Warm connections: requests to MEXC reuse open connections for 60 s (Node's default closes them after 4 s idle, so
 * many orders paid for a new TLS connection: measured from the PC, 210-580 ms vs 81-96 ms per request), and a tiny
 * request every 10 s keeps one ready for the next order or hedge.
 *
 * v3.1 spread rule: a pair is quoted only while its market spread (best ask − best bid) is ≥ minMarketSpreadBps
 * (8 bps). Below that, someone else already quotes tighter than our margin, our quotes would sit behind them and
 * only fill when the price runs through them — the losing kind of fill — so the pair's quotes are cancelled and
 * quoting pauses until the spread widens again. When our own quotes are the touch the observed spread is ours
 * (≈ 2 × margin); startup refuses settings where that could fall below the minimum and pause the bot by itself.
 *
 * Hedge: our fills arrive on the private user-data stream (spot@private.deals.v3.api.pb, listenKey; myTrades polling
 * is the backup). Net XRP exposure vs the starting inventory is hedged with a MARKET order on XRPUSDT — the ONLY
 * market order in the code base, hard-coded to that symbol — once ≥ minHedgeUsd, capped at the exposure and at
 * maxHedgeUsd. Hedges in flight count toward exposure (no double hedge); an unconfirmed hedge is checked by
 * clientOrderId before any retry.
 *
 * Rebalancing: each hedge moves value between stablecoins (a bid filled on XRPUSD1 turns USD1 into USDT, an ask
 * the reverse), so without help a quote currency runs dry and its bid stops. Every 30 s the engine reads balances
 * (free + locked in our resting bids) and, if USD1 / USDC drops below rebalanceLowUsd or USDT below usdtLowUsd,
 * refills it towards its target from the stablecoin with the most to spare - one MARKET conversion per check, only on
 * the constant allowlist USD1USDT / USDCUSDT (0 taker fee on this account; the fee guard watches both), only while
 * the pair is within 50 bps of 1 and its spread <= 5 bps, <= $6 per order and <= $60 per run; three failures in a row
 * switch rebalancing off (the run continues). XRP is never converted: the hedge keeps its total constant.
 *
 * Kill switches: fee guard (tradeFee every 30 min; any taker > 0 on the route → stop, "fee regime changed"),
 * exposure > maxExposureUsd for > maxExposureMs → cancel quotes, realised loss < −lossLimitUsd → stop, private
 * stream down → cancel quotes, hedge failing after retries → stop. Cleanup cancels quotes and flattens exposure.
 *
 * Pre-registered verdict: ≥ 30 hedged round trips, mean realised P&L per round trip > 0, total > 0, no exposure breach.
 *
 * Writes bot/data/probes-v3/<UTC timestamp>/{events.ndjson, session.log, summary.json}.
 */
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { MexcWsClient, mexcBookTickerChannel, mexcDealsChannel } from '../src/exchange/mexc-spot/ws-client.js'
import { DashboardServer, toOwnFillEvent, toRoundTripEvent } from './dashboard-server.js'
import { parseTradeFee, type AccountFee } from './fee-check.js'
import { OrderFeed } from './order-feed.js'
import { jsonFeed } from './lead-lag.js'
import { Agent, setGlobalDispatcher } from 'undici'
import { ceilTo, floorTo, measureServerOffset, mexcExchange, publicGet, SignedClient, type BookTop, type MyTrade, type ProbeExchange } from './maker-probe.js'
import { edgeBps, loadPairs, type V2Pair } from './maker-probe-v2.js'

/* ================= exchange additions ================= */

export const HEDGE_SYMBOL = 'XRPUSDT'
/** Stablecoin -> its USDT conversion pair. The ONLY symbols the rebalancer may trade (MARKET). */
export const REBALANCE_SYMBOLS: Readonly<Record<string, string>> = { USD1: 'USD1USDT', USDC: 'USDCUSDT' }
/** Quantity decimals of the conversion pairs (verified against exchangeInfo at startup). */
export const REBALANCE_QTY_DECIMALS = 2
export const PRIVATE_DEALS_CHANNEL = 'spot@private.deals.v3.api.pb'

type Side = 'BUY' | 'SELL'

export interface V3Exchange extends ProbeExchange {
  /** MARKET order on XRPUSDT only (symbol is not a parameter). */
  placeHedgeMarket(r: { side: Side; quantity: string; clientOrderId: string }): Promise<{ orderId: string }>
  /** MARKET order on a stablecoin conversion pair; any symbol outside REBALANCE_SYMBOLS is refused. */
  placeConvertMarket(r: { symbol: string; side: Side; quantity: string; clientOrderId: string }): Promise<{ orderId: string }>
  /** null when the exchange does not know the order (never reached it). */
  orderStatus(symbol: string, clientOrderId: string): Promise<{ status: string; executedQty: number; orderId: string } | null>
  tradeFee(symbol: string): Promise<AccountFee>
  createListenKey(): Promise<string>
  keepAliveListenKey(key: string): Promise<void>
  closeListenKey(key: string): Promise<void>
}

export function mexcV3Exchange(fetchFn: typeof fetch, signed: SignedClient): V3Exchange {
  const base = mexcExchange(fetchFn, signed)
  return {
    ...base,
    async placeHedgeMarket(r) {
      // The ONLY market order in this code base. Symbol is a constant, never caller-supplied.
      const res = await signed.request<{ orderId: string }>('POST', '/api/v3/order', {
        symbol: HEDGE_SYMBOL,
        side: r.side,
        type: 'MARKET',
        quantity: r.quantity,
        newClientOrderId: r.clientOrderId,
      })
      return { orderId: String(res.orderId) }
    },
    async placeConvertMarket(r) {
      if (!Object.values(REBALANCE_SYMBOLS).includes(r.symbol)) throw new Error(`refusing conversion on ${r.symbol}: not a rebalance pair`)
      const res = await signed.request<{ orderId: string }>('POST', '/api/v3/order', {
        symbol: r.symbol,
        side: r.side,
        type: 'MARKET',
        quantity: r.quantity,
        newClientOrderId: r.clientOrderId,
      })
      return { orderId: String(res.orderId) }
    },
    async orderStatus(symbol, clientOrderId) {
      try {
        const o = await signed.request<Record<string, unknown>>('GET', '/api/v3/order', { symbol, origClientOrderId: clientOrderId })
        return { status: String(o.status), executedQty: Number(o.executedQty ?? 0), orderId: String(o.orderId ?? '') }
      } catch (err) {
        if (/not exist|-2013|unknown order/i.test(String(err))) return null
        throw err
      }
    },
    async tradeFee(symbol) {
      return parseTradeFee(symbol, await signed.request('GET', '/api/v3/tradeFee', { symbol }))
    },
    async createListenKey() {
      return (await signed.request<{ listenKey: string }>('POST', '/api/v3/userDataStream')).listenKey
    },
    async keepAliveListenKey(listenKey) {
      await signed.request('PUT', '/api/v3/userDataStream', { listenKey })
    },
    async closeListenKey(listenKey) {
      await signed.request('DELETE', '/api/v3/userDataStream', { listenKey })
    },
  }
}

/* ================= config ================= */

export interface HedgeSpec {
  symbol: string
  qtyDecimals: number
  minNotional: number
}

export interface V3Config {
  live: boolean
  durationMs: number
  orderUsd: number
  marginBps: number
  cancelEdgeBps: number
  /** v3.1: quote a pair only while its market spread is at least this (bps); 0 = always quote. */
  minMarketSpreadBps: number
  /** Book-ticker stream interval. */
  feedInterval: '100ms' | '10ms'
  /** Momentum guard: XRPUSDT mid move (bps) within guardWindowMs that pulls the endangered side; 0 = off. */
  guardMoveBps: number
  guardWindowMs: number
  guardPauseMs: number
  /** v3.3 Binance early warning: leader mid move (bps) within leaderWindowMs that pulls the endangered side; 0 = off. */
  leaderGuardBps: number
  leaderWindowMs: number
  leaderPauseMs: number
  /** No leader price for this long → no quoting (the warning would be blind). */
  leaderStaleMs: number
  /** Which Binance market gives the early warning. */
  leaderFeed: LeaderFeed
  tooFarEdgeBps: number
  placeThrottleMs: number
  staleDataMs: number
  minHedgeUsd: number
  maxHedgeUsd: number
  hedgeMaxSpreadBps: number
  hedgeMaxWaitMs: number
  hedgeConfirmTimeoutMs: number
  /** "Unknown to the exchange" for this long after a timed-out hedge send → declared failed (MEXC can lag). */
  hedgeUnknownGraceMs: number
  hedgeMaxRetries: number
  maxExposureUsd: number
  maxExposureMs: number
  lossLimitUsd: number
  feeGuardEveryMs: number
  myTradesPollMs: number
  reconcileMs: number
  statusEveryMs: number
  maxErrorStreakMs: number
  /** Network errors this long → pause quoting until requests work again (see the header). */
  outagePauseAfterMs: number
  /** A paused outage longer than this stops the run. */
  maxOutageMs: number
  /** Hourly quiet window switch (see the header): no quotes from quietStartSec to quietEndSec into every hour. */
  quietHourly: boolean
  quietStartSec: number
  quietEndSec: number
  minRoundTrips: number
  /** Stop as soon as this many hedged round trips are in (0 = run the full duration). durationMs is then only a cap. */
  targetRoundTrips: number
  rebalance: boolean
  rebalanceEveryMs: number
  /** USD1 / USDC (free + locked in our bids) below this -> refill to rebalanceTargetUsd. */
  rebalanceLowUsd: number
  rebalanceTargetUsd: number
  /** USDT pays for BUY hedges (two fills at once ~ $4), so it keeps a larger floor. */
  usdtLowUsd: number
  usdtTargetUsd: number
  rebalanceMaxOrderUsd: number
  /** Rebalance budget per rolling 24 h (runs can last up to 7 days). */
  rebalanceMaxTotalUsd: number
  rebalanceMaxDepegBps: number
  rebalanceMaxSpreadBps: number
  rebalanceMaxFailures: number
  /** Refuse to start with less XRP than this many sell quotes' worth (one per pair + one spare for hedge timing). */
  minXrpQuotes: number
}

export const DEFAULT_V3: V3Config = {
  live: false,
  durationMs: 4 * 3_600_000,
  orderUsd: 2,
  marginBps: 10,
  cancelEdgeBps: 5,
  minMarketSpreadBps: 8,
  feedInterval: '10ms',
  guardMoveBps: 0, // momentum guard off by default: --guard / the dashboard switch sets GUARD_ON_BPS
  guardWindowMs: 1_000,
  guardPauseMs: 2_000,
  leaderGuardBps: 0, // Binance early warning off by default: --early-warning / the dashboard switch sets EARLY_WARNING_ON_BPS
  leaderWindowMs: 200,
  leaderPauseMs: 5_000,
  leaderStaleMs: 10_000,
  leaderFeed: 'binance-spot',
  tooFarEdgeBps: 20,
  placeThrottleMs: 2_000,
  staleDataMs: 3_000,
  minHedgeUsd: 1.05,
  maxHedgeUsd: 5,
  hedgeMaxSpreadBps: 10,
  hedgeMaxWaitMs: 5_000,
  hedgeConfirmTimeoutMs: 5_000,
  hedgeUnknownGraceMs: 10_000,
  hedgeMaxRetries: 3,
  maxExposureUsd: 3,
  maxExposureMs: 10_000,
  lossLimitUsd: 1,
  feeGuardEveryMs: 30 * 60_000,
  myTradesPollMs: 5_000,
  reconcileMs: 15_000,
  statusEveryMs: 60_000,
  maxErrorStreakMs: 180_000,
  outagePauseAfterMs: 30_000,
  maxOutageMs: 30 * 60_000,
  quietHourly: false, // --quiet-hourly / the dashboard switch
  quietStartSec: 59 * 60 + 30,
  quietEndSec: 9 * 60,
  minRoundTrips: 30,
  targetRoundTrips: 30,
  rebalance: true,
  rebalanceEveryMs: 30_000,
  rebalanceLowUsd: 2.5,
  rebalanceTargetUsd: 4.5,
  usdtLowUsd: 4.5,
  usdtTargetUsd: 5.5,
  rebalanceMaxOrderUsd: 6,
  rebalanceMaxTotalUsd: 60,
  rebalanceMaxDepegBps: 50,
  rebalanceMaxSpreadBps: 5,
  rebalanceMaxFailures: 3,
  minXrpQuotes: 3,
}

/** v3.3 early-warning sources (both are real-time best bid/ask streams with the same message shape). */
export type LeaderFeed = 'binance-spot' | 'binance-perp'
export const LEADER_FEEDS: Record<LeaderFeed, { label: string; url: string }> = {
  'binance-spot': { label: 'Binance spot', url: 'wss://stream.binance.com:9443/ws/xrpusdt@bookTicker' },
  'binance-perp': { label: 'Binance perp', url: 'wss://fstream.binance.com/ws/xrpusdt@bookTicker' },
}

/** Momentum guard threshold when the switch is on (bps of XRPUSDT mid within guardWindowMs). */
export const GUARD_ON_BPS = 2
/** Binance early-warning threshold when the switch is on (bps of the leader mid within leaderWindowMs). */
export const EARLY_WARNING_ON_BPS = 2

/** Errors that mean "MEXC unreachable for now" (outage pause), as opposed to keys, permissions or bad requests. */
export function isNetworkError(msg: string): boolean {
  return /timeout|timed out|aborted|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|socket|network|recvWindow|HTTP 5\d\d/i.test(msg)
}

/** Quote size bounds (USD per quote): MEXC's minimum order is $1, so stay clear of it after rounding. */
export const MIN_ORDER_USD = 1.5
export const MAX_ORDER_USD = 50

/**
 * The dollar limits that were sized for $2 quotes, scaled to another quote size (identical at $2). The realised-loss
 * stop (lossLimitUsd) deliberately stays fixed.
 */
export function scaledToOrderSize(cfg: V3Config, orderUsd: number): V3Config {
  if (!(orderUsd >= MIN_ORDER_USD && orderUsd <= MAX_ORDER_USD)) throw new Error(`quote size must be $${MIN_ORDER_USD}-$${MAX_ORDER_USD}, got ${orderUsd}`)
  return {
    ...cfg,
    orderUsd,
    maxExposureUsd: Math.max(3, 1.5 * orderUsd),
    maxHedgeUsd: Math.max(5, 2.5 * orderUsd),
    rebalanceLowUsd: 1.25 * orderUsd,
    rebalanceTargetUsd: 2.25 * orderUsd,
    usdtLowUsd: 2.25 * orderUsd,
    usdtTargetUsd: 2.75 * orderUsd,
    rebalanceMaxOrderUsd: Math.max(6, 3 * orderUsd),
    rebalanceMaxTotalUsd: Math.max(60, 30 * orderUsd),
  }
}

export const V3_PAIRS = ['XRPUSD1', 'XRPUSDC']

/**
 * The pairs to quote: a comma list, a subset of V3_PAIRS (default all). Quoting, the funding check and the rebalancer
 * follow it, so with XRPUSD1 alone no USDC is needed or bought.
 */
export function parsePairs(arg: string | undefined): string[] {
  if (arg === undefined) return [...V3_PAIRS]
  const want = [...new Set(arg.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))]
  const bad = want.filter((s) => !V3_PAIRS.includes(s))
  if (want.length === 0 || bad.length > 0) throw new Error(`--pairs must be one or more of ${V3_PAIRS.join(', ')}${bad.length ? ` (unknown: ${bad.join(', ')})` : ''}`)
  return V3_PAIRS.filter((s) => want.includes(s))
}
/** Symbols whose fees the fee guard checks: hedge leg, stablecoin legs, and the quoted pairs. */
export const FEE_GUARD_SYMBOLS = ['XRPUSDT', 'USD1USDT', 'USDCUSDT', 'XRPUSD1', 'XRPUSDC']

/** Seconds into the hour as ":mm:ss". */
function mmss(sec: number): string {
  return `:${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`
}

/* ================= engine ================= */

type QuoteState = 'placing' | 'open' | 'cancelling' | 'closed'

interface Quote {
  clientOrderId: string
  orderId?: string
  symbol: string
  side: Side
  price: number
  qty: number
  placedAt: number
  openAt?: number
  closedAt?: number
  state: QuoteState
  cancelReason?: string
  cancelRequestedAt?: number
}

interface Hedge {
  clientOrderId: string
  orderId?: string
  side: Side
  qty: number
  executed: number
  placedAt: number
  state: 'sending' | 'sent' | 'done' | 'failed'
  /** First time the exchange answered "unknown" for it (after a timed-out send). */
  unknownSince?: number
}

/** One of our fills, normalised from the private stream or myTrades. side = OUR side. */
export interface OwnFill {
  symbol: string
  orderId: string
  clientOrderId?: string
  /** Exchange trade id (stream tradeId / myTrades id); the primary dedup key when present. */
  tradeId?: string
  side: Side
  price: number
  qty: number
  fee: number
  feeCurrency: string
  isMaker: boolean
  /** Exchange time (ms). */
  time: number
  source: 'stream' | 'rest' | 'paper'
}

interface QuoteFillRec {
  key: string
  symbol: string
  side: Side
  price: number
  qty: number
  /** USD per unit of the quote asset at fill time. */
  quoteUsd: number
  t: number
  fairAtFill: number | null
  fairMove1sBps: number | null
  raceLost: boolean
  xrpUsdtMidAtFill: number | null
  remaining: number
  pnlUsd: number
  hedgeNotionalUsd: number
  hedgeDoneAt?: number
  /** Part of it waited as a leftover below minHedgeUsd (unhedgeable) for the next fill. */
  smallLeftover?: boolean
  /** Part of it was closed against an opposite quote fill, not by a hedge. */
  netted?: boolean
}

export interface RoundTrip {
  symbol: string
  side: Side
  usd: number
  pnlUsd: number
  pnlBps: number
  edgeAtFillBps: number | null
  hedgeDelayMs: number
  hedgeSlippageBps: number | null
  jump: boolean
  raceLost: boolean
  /** It waited as a leftover below minHedgeUsd: its delay is not hedge speed (summary: smallLeftovers). */
  smallLeftoverWait: boolean
  /** (Partly) closed against an opposite quote fill at the XRPUSDT mid: no hedge speed or slippage (summary: netted). */
  netted: boolean
}

export interface Rebalance {
  symbol: string
  side: Side
  qty: number
  /** The stablecoin being refilled, and the one paying for it. */
  to: string
  from: string
  usd: number
  /** Half-spread paid vs the pair's mid, in USD (fees are 0 on this route). */
  estCostUsd: number
  /** When it was sent (local ms): the rebalance budget counts the last 24 h. */
  t: number
}

/** Read-only view of the engine for the dashboard (plain numbers; the dashboard server converts them for the wire). */
export interface DashboardState {
  ts: number
  live: boolean
  running: boolean
  stopReason: string | null
  startedAt: number
  durationMs: number
  targetRoundTrips: number
  streams: { market: boolean; private: boolean; leader?: boolean }
  hedge: { symbol: string; bid: number | null; ask: number | null }
  pairs: {
    symbol: string
    quoteAsset: string
    priceDecimals: number
    qtyDecimals: number
    fair: number | null
    bid: number | null
    ask: number | null
    /** Why the pair is not quoted right now (v3.1 spread rule), or null. */
    pausedReason: string | null
    quotes: { side: Side; price: number; qty: number; edgeBps: number | null; state: 'placing' | 'open' | 'cancelling' }[]
  }[]
  exposure: { xrp: number; usd: number; maxUsd: number; blocked: boolean }
  /** The momentum guard and the early warning (ms left per pulled side, trigger counts). */
  guard: { bidsOffMs: number; asksOffMs: number; triggers: number; leaderTriggers: number; momentumOn: boolean; leaderOn: boolean }
  /** Network-outage pause: paused now (for how long), and how many outages so far. */
  outage: { paused: boolean; forMs: number; count: number }
  /** Hourly quiet window: switch on, inside the window now, windows so far. */
  quiet: { on: boolean; active: boolean; count: number }
  balances: Record<string, number>
  totals: {
    quoteFills: number
    roundTrips: number
    realizedUsd: number
    meanPnlBps: number | null
    meanEdgeAtFillBps: number | null
    meanHedgeSlippageBps: number | null
    hedgeDelayP50Ms: number | null
    raceLost: number
    hedgeFailures: number
    rebalances: number
    placements: number
    cancels: number
  }
  verdict: string
}

export interface V3Deps {
  /** null = dry run (paper quotes, paper fills from public prints, paper hedges). */
  ex: V3Exchange | null
  marketPublic: Pick<ProbeExchange, 'bookTop'>
  now: () => number
  log: (msg: string) => void
  event: (e: Record<string, unknown>) => void
  serverOffsetMs: number
}

export class MakerProbeV3 {
  private readonly tops = new Map<string, { top: BookTop; t: number }>()
  private readonly fairLine = new Map<string, { t: number; fair: number }[]>()
  private readonly quotes = new Map<string, Quote>()
  private readonly hedges = new Map<string, Hedge>()
  private readonly seenFills = new Set<string>()
  /** Total filled quantity per order id — a fill that would exceed the order's size is a duplicate. */
  private readonly filledByOrder = new Map<string, number>()
  private duplicatesIgnored = 0
  private readonly quoteFills: QuoteFillRec[] = []
  readonly roundTrips: RoundTrip[] = []
  private readonly lastPlace = new Map<string, number>()
  private readonly backoffUntil = new Map<string, number>()
  private readonly lastSkipLog = new Map<string, number>()
  private readonly cancelReasons = new Map<string, number>()
  private readonly cancelLatencies: number[] = []
  private readonly pending = new Set<Promise<unknown>>()
  private readonly lastFillT = new Map<string, number>()
  private balances: { t: number; free: Record<string, number>; dirty: boolean } | null = null
  private seq = 0
  /** XRP vs the starting inventory: + = we hold extra XRP (from buy fills), − = we are short of it. */
  exposureXrp = 0
  /** Expected exposure change from hedges sent but not yet (fully) confirmed. */
  private pendingHedgeXrp = 0
  private hedgeWaitSince: number | null = null
  /** Exchange time of the latest quote fill (paper hedges are stamped no earlier than this). */
  private lastQuoteFillExchTime = 0
  private hedgeFailures = 0
  /** Failures since the last hedge fill: only a streak stops the run (a one-off "Oversold" retry is normal). */
  private hedgeFailStreak = 0
  private exposureOverSince: number | null = null
  private exposureBlocked = false
  private exposureBreaches = 0
  private maxExposureUsdSeen = 0
  private exposureUsdMs = 0
  private lastExposureSample: number
  private realizedUsd = 0
  private feesUsd = 0
  private filledUsd = 0
  private missedByStream = 0
  private privateUp: boolean
  private marketDown = false
  private lastMyTrades = Number.NEGATIVE_INFINITY
  private lastReconcile = Number.NEGATIVE_INFINITY
  private lastFeeGuard = Number.NEGATIVE_INFINITY
  private lastStatus: number
  private errorSince: number | null = null
  /** Network outage: quoting paused since outageStartedAt; recovery reconciles before quoting again. */
  private outagePaused = false
  private outageStartedAt: number | null = null
  private readonly outageDurations: number[] = []
  private lastErrorLog = Number.NEGATIVE_INFINITY
  /** Largest unhedgeable leftover seen (USD). */
  private maxSmallLeftoverUsd = 0
  /** Pairs currently paused by the v3.1 spread rule. */
  private readonly spreadPaused = new Set<string>()
  /** Recent XRPUSDT mids (for the momentum guard), oldest first. */
  private readonly hedgeMids: { t: number; mid: number }[] = []
  /** A side is pulled by the momentum guard or the early warning until this time. */
  private readonly guardUntil: Record<Side, number> = { BUY: 0, SELL: 0 }
  private guardTriggers = 0
  /** v3.3: recent leader (Binance) mids, oldest first; when the last one arrived; warnings. */
  private readonly leaderMids: { t: number; mid: number }[] = []
  private leaderLastAt = Number.NEGATIVE_INFINITY
  private leaderStale = true
  private leaderTriggers = 0
  private lastWarningAt = Number.NEGATIVE_INFINITY
  private fillsAfterWarning = 0
  private lastRebalance = Number.NEGATIVE_INFINITY
  private rebalanceBackoffUntil = 0
  private rebalanceFailures = 0
  private rebalanceDisabled = false
  readonly rebalances: Rebalance[] = []
  private resyncRequested = false
  private quietActive = false
  private quietWindows = 0
  private serverOffsetMs: number
  feeRegimeChanged = false
  stopReason = ''
  readonly startedAt: number

  constructor(
    readonly cfg: V3Config,
    readonly pairs: V2Pair[],
    readonly hedge: HedgeSpec,
    private readonly d: V3Deps,
  ) {
    this.startedAt = d.now()
    this.lastStatus = this.startedAt
    this.lastExposureSample = this.startedAt
    this.serverOffsetMs = d.serverOffsetMs
    this.privateUp = !d.ex // the paper engine has no private stream
    for (const p of pairs) this.fairLine.set(p.symbol, [])
  }

  get stopping(): boolean {
    return this.stopReason !== ''
  }

  requestStop(reason: string): void {
    if (this.stopping) return
    this.stopReason = reason
    this.d.log(`stop requested: ${reason}`)
  }

  setServerOffset(ms: number): void {
    this.serverOffsetMs = ms
  }

  consumeResyncRequest(): boolean {
    const r = this.resyncRequested
    this.resyncRequested = false
    return r
  }

  channels(): string[] {
    const syms = new Set<string>([this.hedge.symbol])
    for (const p of this.pairs) [p.symbol, p.baseLeg, p.quoteLeg].forEach((s) => syms.add(s))
    return [...[...syms].map((s) => mexcBookTickerChannel(s, this.cfg.feedInterval)), ...this.pairs.map((p) => mexcDealsChannel(p.symbol, this.cfg.feedInterval))]
  }

  /* ---------- market data ---------- */

  onTop(symbol: string, top: BookTop): void {
    if (!(top.bid > 0 && top.ask > top.bid)) return
    const t = this.d.now()
    this.tops.set(symbol, { top, t })
    if (symbol === this.hedge.symbol) this.onHedgeMid(mid(top), t)
    for (const p of this.pairs) {
      if (p.symbol !== symbol && p.baseLeg !== symbol && p.quoteLeg !== symbol) continue
      const fair = this.currentFair(p)
      if (fair === null) continue
      const line = this.fairLine.get(p.symbol)!
      if (line.at(-1)?.fair !== fair) line.push({ t, fair })
      this.react(p, fair)
    }
    if (symbol === this.hedge.symbol && this.netExposure() !== 0) this.maybeHedge()
  }

  /** Public deal on a quoted pair. In the paper engine, a print at/through a resting quote fills it. */
  onDeal(symbol: string, deal: { time: number; price: number; qty: number; side: 'buy' | 'sell' }): void {
    if (this.d.ex) return
    const t = deal.time - this.serverOffsetMs
    for (const q of [...this.quotes.values()]) {
      if (q.symbol !== symbol || q.state !== 'open' || q.openAt === undefined || t < q.openAt) continue
      const hits = q.side === 'BUY' ? deal.side === 'sell' && deal.price <= q.price : deal.side === 'buy' && deal.price >= q.price
      if (!hits) continue
      const qty = Math.min(q.qty, deal.qty)
      this.closeQuote(q, 'paper fill')
      this.onOwnFill({ symbol, orderId: q.clientOrderId, clientOrderId: q.clientOrderId, side: q.side, price: q.price, qty, fee: 0, feeCurrency: '', isMaker: true, time: deal.time, source: 'paper' })
    }
  }

  setMarketDown(down: boolean, reason: string): void {
    if (down === this.marketDown) return
    this.marketDown = down
    this.d.log(`market data ${down ? 'DOWN' : 'up'}: ${reason}`)
    if (down) this.cancelAllQuotes('market data down')
  }

  setPrivateUp(up: boolean, reason: string): void {
    if (up === this.privateUp) return
    this.privateUp = up
    this.d.log(`private stream ${up ? 'up' : 'DOWN'}: ${reason}`)
    if (!up) this.cancelAllQuotes('private stream down')
  }

  /** v3.3: a leader (Binance) top of book. Pulls the endangered side when the leader jumps. */
  onLeaderTop(top: BookTop): void {
    if (!(top.bid > 0 && top.ask > top.bid) || this.cfg.leaderGuardBps <= 0) return
    const t = this.d.now()
    const m = mid(top)
    this.leaderLastAt = t
    this.leaderMids.push({ t, mid: m })
    while (this.leaderMids.length > 2 && this.leaderMids[0]!.t < t - this.cfg.leaderWindowMs - 1_000) this.leaderMids.shift()
    let ref: number | null = null
    for (const x of this.leaderMids) {
      if (x.t > t - this.cfg.leaderWindowMs) break
      ref = x.mid
    }
    if (ref === null) return
    const moveBps = ((m - ref) / ref) * 1e4
    const side: Side | null = moveBps <= -this.cfg.leaderGuardBps ? 'BUY' : moveBps >= this.cfg.leaderGuardBps ? 'SELL' : null
    if (!side) return
    const wasOff = t < this.guardUntil[side]
    this.guardUntil[side] = Math.max(this.guardUntil[side], t + this.cfg.leaderPauseMs)
    this.lastWarningAt = t
    const dir = moveBps > 0 ? 'rising' : 'falling'
    if (!wasOff) {
      this.leaderTriggers++
      this.d.log(`EARLY WARNING: ${LEADER_FEEDS[this.cfg.leaderFeed].label} ${dir} ${moveBps.toFixed(1)} bps in ${this.cfg.leaderWindowMs} ms — ${side === 'BUY' ? 'bids' : 'asks'} pulled for ${this.cfg.leaderPauseMs / 1000} s`)
      this.d.event({ type: 'leaderGuard', side, moveBps })
    }
    for (const q of this.liveQuotes()) if (q.side === side) this.cancelQuote(q, `early warning (Binance ${dir})`)
  }

  /** v3.3: the leader's connection dropped: treat it as stale at once (the feed reconnects by itself). */
  onLeaderDisconnected(): void {
    if (this.cfg.leaderGuardBps <= 0) return
    this.leaderLastAt = Number.NEGATIVE_INFINITY
    this.leaderFresh(this.d.now())
  }

  /** v3.3: is the leader price fresh enough to rely on? Logs and cancels on each change. */
  private leaderFresh(t: number): boolean {
    if (this.cfg.leaderGuardBps <= 0) return true
    const stale = t - this.leaderLastAt > this.cfg.leaderStaleMs
    if (stale && !this.leaderStale) {
      this.d.log(`Binance price stale or disconnected (> ${this.cfg.leaderStaleMs / 1000} s without data) — quotes cancelled until it is back`)
      this.cancelAllQuotes('Binance price stale')
    } else if (!stale && this.leaderStale) this.d.log('Binance price live — quoting allowed')
    this.leaderStale = stale
    return !stale
  }

  /** Momentum guard, driven by every XRPUSDT top-of-book update. */
  private onHedgeMid(m: number, t: number): void {
    const keep = this.cfg.guardWindowMs + 1_000
    this.hedgeMids.push({ t, mid: m })
    while (this.hedgeMids.length > 2 && this.hedgeMids[0]!.t < t - keep) this.hedgeMids.shift()

    // Guard: compare with the mid one window ago (the latest sample at or before t − window).
    if (this.cfg.guardMoveBps > 0) {
      let ref: number | null = null
      for (const x of this.hedgeMids) {
        if (x.t > t - this.cfg.guardWindowMs) break
        ref = x.mid
      }
      if (ref !== null) {
        const moveBps = ((m - ref) / ref) * 1e4
        const side: Side | null = moveBps <= -this.cfg.guardMoveBps ? 'BUY' : moveBps >= this.cfg.guardMoveBps ? 'SELL' : null
        if (side) {
          const wasOff = t < this.guardUntil[side]
          this.guardUntil[side] = t + this.cfg.guardPauseMs
          if (!wasOff) {
            this.guardTriggers++
            this.d.log(`GUARD: XRP ${moveBps > 0 ? 'rising' : 'falling'} ${moveBps.toFixed(1)} bps in ${this.cfg.guardWindowMs} ms — ${side === 'BUY' ? 'bids' : 'asks'} pulled for ${this.cfg.guardPauseMs / 1000} s`)
            this.d.event({ type: 'guard', side, moveBps })
          }
          for (const q of this.liveQuotes()) if (q.side === side) this.cancelQuote(q, `momentum guard (XRP ${moveBps > 0 ? 'rising' : 'falling'})`)
        }
      }
    }

  }

  /** Market spread of a quoted pair in bps (null without a top of book). */
  private marketSpreadBps(symbol: string): number | null {
    const x = this.tops.get(symbol)
    return x ? ((x.top.ask - x.top.bid) / mid(x.top)) * 1e4 : null
  }

  /** True when one of our own open quotes IS the best bid or ask: the observed spread then includes us. */
  private weAreAtTouch(symbol: string): boolean {
    const top = this.tops.get(symbol)?.top
    if (!top) return false
    const eq = (a: number, b: number) => Math.abs(a - b) < 1e-9
    return [...this.quotes.values()].some((q) => q.symbol === symbol && q.state === 'open' && (q.side === 'BUY' ? eq(q.price, top.bid) : eq(q.price, top.ask)))
  }

  /**
   * v3.1 spread rule: pause a pair while OTHER traders' spread is below the minimum; logs each pause / resume once.
   * While one of our quotes is the touch we cannot see the others' price on that side (it is at most as good), so the
   * narrowness may be our own doing — no pause on that basis (it would cancel, look wide, re-quote, and churn).
   */
  private spreadTooNarrow(p: V2Pair): boolean {
    const spread = this.marketSpreadBps(p.symbol)
    const narrow = spread !== null && spread < this.cfg.minMarketSpreadBps && !this.weAreAtTouch(p.symbol)
    if (narrow && !this.spreadPaused.has(p.symbol)) {
      this.spreadPaused.add(p.symbol)
      this.d.log(`PAUSE ${p.symbol}: market spread ${spread.toFixed(1)} bps < ${this.cfg.minMarketSpreadBps} bps — quotes cancelled until it widens`)
      this.d.event({ type: 'spreadPause', symbol: p.symbol, spreadBps: spread })
    } else if (!narrow && spread !== null && this.spreadPaused.has(p.symbol)) {
      this.spreadPaused.delete(p.symbol)
      this.d.log(`RESUME ${p.symbol}: market spread ${spread.toFixed(1)} bps ≥ ${this.cfg.minMarketSpreadBps} bps`)
      this.d.event({ type: 'spreadResume', symbol: p.symbol, spreadBps: spread })
    }
    return narrow
  }

  private react(p: V2Pair, fair: number): void {
    if (this.spreadTooNarrow(p)) {
      this.cancelQuotesOf(p.symbol, 'market spread too narrow')
      return
    }
    for (const q of this.quotes.values()) {
      if (q.symbol !== p.symbol || q.state !== 'open') continue
      const e = edgeBps(q.side, q.price, fair)
      if (e < this.cfg.cancelEdgeBps) this.cancelQuote(q, 'edge below threshold')
      else if (e > this.cfg.tooFarEdgeBps) this.cancelQuote(q, 'too far from fair')
    }
  }

  private currentFair(p: V2Pair): number | null {
    const a = this.tops.get(p.baseLeg)
    const b = this.tops.get(p.quoteLeg)
    return a && b ? mid(a.top) / mid(b.top) : null
  }

  private fresh(symbols: string[], t: number): boolean {
    return symbols.every((s) => {
      const x = this.tops.get(s)
      return x !== undefined && t - x.t <= this.cfg.staleDataMs
    })
  }

  private fairAt(symbol: string, t: number): number | null {
    const line = this.fairLine.get(symbol)
    if (!line?.length) return null
    let lo = 0
    let hi = line.length - 1
    let ans = -1
    while (lo <= hi) {
      const m = (lo + hi) >> 1
      if (line[m]!.t <= t) {
        ans = m
        lo = m + 1
      } else hi = m - 1
    }
    return ans >= 0 ? line[ans]!.fair : null
  }

  private hedgeMid(): number | null {
    const x = this.tops.get(this.hedge.symbol)
    return x ? mid(x.top) : null
  }

  private quoteUsd(p: V2Pair): number {
    const q = this.tops.get(p.quoteLeg)
    return q ? mid(q.top) : 1
  }

  /* ---------- fills and hedging ---------- */

  /** Our fill (quote or hedge). Idempotent: the same fill from the stream and from myTrades is counted once. */
  onOwnFill(f: OwnFill): void {
    const key = f.tradeId ? `${f.symbol}|t${f.tradeId}` : `${f.orderId}|${f.time}|${f.price}|${f.qty}`
    if (this.seenFills.has(key)) return
    const h = [...this.hedges.values()].find((x) => (x.orderId !== undefined && x.orderId === f.orderId) || (f.clientOrderId !== undefined && x.clientOrderId === f.clientOrderId))
    const q = [...this.quotes.values()].find((x) => (x.orderId !== undefined && x.orderId === f.orderId) || (f.clientOrderId !== undefined && x.clientOrderId === f.clientOrderId))
    const ours = f.symbol === this.hedge.symbol ? h : q
    // Unknown order: possibly ours before its placement response arrived. Do NOT mark it seen, so a later poll
    // (once the order id is known) can still match it. Manual trades simply stay unmatched.
    if (!ours) return
    // Safety net against double counting (stream + REST in different formats): never exceed the order's size.
    const size = ours.qty
    const already = this.filledByOrder.get(f.orderId) ?? 0
    if (already + f.qty > size + 1e-9) {
      this.seenFills.add(key)
      this.duplicatesIgnored++
      this.d.event({ type: 'duplicateFill', ...f, t: f.time - this.serverOffsetMs, alreadyFilled: already })
      this.d.log(`ignored fill on ${f.symbol} order ${f.orderId}: would exceed order size (${already} + ${f.qty} > ${size}) — duplicate`)
      return
    }
    this.filledByOrder.set(f.orderId, already + f.qty)
    this.seenFills.add(key)
    if (f.source === 'rest') this.missedByStream++
    const t = f.time - this.serverOffsetMs
    this.lastFillT.set(f.symbol, Math.max(this.lastFillT.get(f.symbol) ?? 0, t))
    this.markBalancesDirty()
    const signed = f.side === 'BUY' ? f.qty : -f.qty
    this.feesUsd += this.feeUsd(f)
    this.realizedUsd -= this.feeUsd(f)

    // Hedge fill?
    if (f.symbol === this.hedge.symbol && h) {
      // A hedge declared failed already released its quantity: its late fill only moves the exposure.
      const late = h.state === 'failed'
      h.executed += f.qty
      this.hedgeFailStreak = 0
      this.exposureXrp += signed
      if (!late) this.pendingHedgeXrp -= signed
      if (!late && h.executed >= h.qty - 1e-9) h.state = 'done'
      this.allocateHedge(f, t)
      this.d.event({ type: 'hedgeFill', ...f, t, late })
      this.d.log(`HEDGE FILL ${f.side} ${f.qty} ${f.symbol} @ ${f.price} (${f.source}${late ? '; LATE: this hedge had been declared failed' : ''}); exposure ${this.exposureXrp.toFixed(4)} XRP`)
      return
    }

    // Quote fill.
    const p = this.pairs.find((x) => x.symbol === f.symbol)
    if (!q || !p) return
    const fair = this.fairAt(p.symbol, t)
    const fairBefore = this.fairAt(p.symbol, t - 1_000)
    const sign = f.side === 'BUY' ? 1 : -1
    if (t - this.lastWarningAt <= 1_000) this.fillsAfterWarning++
    const rec: QuoteFillRec = {
      key,
      symbol: p.symbol,
      side: f.side,
      price: f.price,
      qty: f.qty,
      quoteUsd: this.quoteUsd(p),
      t,
      fairAtFill: fair,
      fairMove1sBps: fair !== null && fairBefore !== null ? (sign * (fair - fairBefore) * 1e4) / fairBefore : null,
      raceLost: q.cancelRequestedAt !== undefined && q.cancelRequestedAt <= t + 250,
      xrpUsdtMidAtFill: this.hedgeMid(),
      remaining: f.qty,
      pnlUsd: 0,
      hedgeNotionalUsd: 0,
    }
    this.quoteFills.push(rec)
    this.lastQuoteFillExchTime = Math.max(this.lastQuoteFillExchTime, f.time)
    this.exposureXrp += signed
    this.filledUsd += f.price * f.qty * rec.quoteUsd
    this.d.event({ type: 'quoteFill', ...f, t, fairAtFill: fair, fairMove1sBps: rec.fairMove1sBps, raceLost: rec.raceLost })
    this.d.log(
      `FILL ${p.symbol} ${f.side} ${f.qty} @ ${f.price} (${f.source}; edge ${fair === null ? 'n/a' : edgeBps(f.side, f.price, fair).toFixed(1)} bps, ` +
        `fair 1s before ${fmtS(rec.fairMove1sBps)} bps${rec.raceLost ? ', RACE LOST' : ''}); exposure ${this.exposureXrp.toFixed(4)} XRP`,
    )
    this.maybeHedge()
  }

  /** Match a hedge execution FIFO against quote fills of the opposite direction; realise P&L per matched quantity. */
  private allocateHedge(f: OwnFill, t: number): void {
    let left = f.qty
    for (const r of this.quoteFills) {
      if (left <= 1e-12) break
      if (r.remaining <= 1e-12) continue
      // A BUY on the thin pair is hedged by a SELL on XRPUSDT, and vice versa.
      if ((r.side === 'BUY') === (f.side === 'BUY')) continue
      const take = Math.min(left, r.remaining)
      left -= take
      this.settle(r, take, f.price, t)
    }
  }

  /**
   * With no hedge in flight, the open quote fills ARE the exposure, so a buy and a sell still open offset each other:
   * close them against each other at the XRPUSDT mid (their combined P&L is exact; the mid only splits it).
   */
  private netOffsettingFills(): void {
    const m = this.hedgeMid()
    if (m === null) return
    const t = this.d.now()
    for (;;) {
      const b = this.quoteFills.find((r) => r.side === 'BUY' && r.remaining > 1e-12)
      const s = this.quoteFills.find((r) => r.side === 'SELL' && r.remaining > 1e-12)
      if (!b || !s) return
      const take = Math.min(b.remaining, s.remaining)
      b.netted = s.netted = true
      this.settle(b, take, m, t)
      this.settle(s, take, m, t)
    }
  }

  /** Close `take` of a quote fill at `hedgePx` (USDT per XRP); a fully closed fill becomes a round trip. */
  private settle(r: QuoteFillRec, take: number, hedgePx: number, t: number): void {
    const thinUsd = r.price * r.quoteUsd
    const pnl = r.side === 'BUY' ? take * (hedgePx - thinUsd) : take * (thinUsd - hedgePx)
    r.pnlUsd += pnl
    r.hedgeNotionalUsd += take * hedgePx
    r.remaining -= take
    this.realizedUsd += pnl
    if (r.remaining > 1e-12) return
    r.hedgeDoneAt = t
    const usd = r.qty * thinUsd
    const avgPx = r.hedgeNotionalUsd / r.qty
    const netted = r.netted === true
    this.roundTrips.push({
      symbol: r.symbol,
      side: r.side,
      usd,
      pnlUsd: r.pnlUsd,
      pnlBps: (r.pnlUsd / usd) * 1e4,
      edgeAtFillBps: r.fairAtFill === null ? null : edgeBps(r.side, r.price, r.fairAtFill),
      hedgeDelayMs: t - r.t,
      hedgeSlippageBps:
        netted || r.xrpUsdtMidAtFill === null ? null : ((r.side === 'BUY' ? r.xrpUsdtMidAtFill - avgPx : avgPx - r.xrpUsdtMidAtFill) / r.xrpUsdtMidAtFill) * 1e4,
      jump: r.fairMove1sBps !== null && r.fairMove1sBps < -5,
      raceLost: r.raceLost,
      smallLeftoverWait: r.smallLeftover === true,
      netted,
    })
    this.d.event({ type: 'roundTrip', ...this.roundTrips.at(-1)! })
  }

  private netExposure(): number {
    return this.exposureXrp + this.pendingHedgeXrp
  }

  private hedgeInFlight(): boolean {
    return [...this.hedges.values()].some((h) => h.state === 'sending' || h.state === 'sent')
  }

  /** Send a hedge if net exposure (incl. hedges in flight) is worth ≥ minHedgeUsd. Never more than the exposure. */
  maybeHedge(): void {
    if (this.hedgeInFlight()) return
    this.netOffsettingFills()
    const midPx = this.hedgeMid()
    const x = this.tops.get(this.hedge.symbol)
    if (midPx === null || !x) return
    const exp = this.netExposure()
    if (Math.abs(exp) * midPx < this.cfg.minHedgeUsd) {
      if (Math.abs(exp) > 1e-9) {
        // Unhedgeable until the next fill: mark the fills it belongs to, so their wait is not counted as hedge speed.
        for (const r of this.quoteFills) if (r.remaining > 1e-12) r.smallLeftover = true
        this.maxSmallLeftoverUsd = Math.max(this.maxSmallLeftoverUsd, Math.abs(exp) * midPx)
      }
      return
    }
    const t = this.d.now()
    const spread = ((x.top.ask - x.top.bid) / midPx) * 1e4
    if (spread > this.cfg.hedgeMaxSpreadBps) {
      this.hedgeWaitSince ??= t
      if (t - this.hedgeWaitSince < this.cfg.hedgeMaxWaitMs) return
    }
    this.hedgeWaitSince = null
    const qty = floorTo(Math.min(Math.abs(exp), this.cfg.maxHedgeUsd / midPx), this.hedge.qtyDecimals)
    if (qty <= 0 || qty * midPx < this.hedge.minNotional) return
    const side: Side = exp > 0 ? 'SELL' : 'BUY'
    const h: Hedge = { clientOrderId: `probe3h${Date.now().toString(36)}${(this.seq++).toString(36)}`, side, qty, executed: 0, placedAt: t, state: 'sending' }
    this.hedges.set(h.clientOrderId, h)
    this.pendingHedgeXrp += side === 'SELL' ? -qty : qty
    this.d.event({ type: 'hedgeSend', clientOrderId: h.clientOrderId, side, qty, mid: midPx, at: t })
    if (!this.d.ex) {
      // Paper hedge: immediate fill at the touch, stamped on the exchange clock no earlier than the fill it hedges
      // (paper fills carry exchange time; mixing in the local clock would make delays meaningless).
      h.state = 'sent'
      const time = Math.max(t + this.serverOffsetMs, this.lastQuoteFillExchTime)
      this.onOwnFill({ symbol: this.hedge.symbol, orderId: h.clientOrderId, clientOrderId: h.clientOrderId, side, price: side === 'SELL' ? x.top.bid : x.top.ask, qty, fee: 0, feeCurrency: '', isMaker: false, time, source: 'paper' })
      return
    }
    const ex = this.d.ex
    this.track(
      ex.placeHedgeMarket({ side, quantity: qty.toFixed(this.hedge.qtyDecimals), clientOrderId: h.clientOrderId }).then(
        ({ orderId }) => {
          h.orderId = orderId
          if (h.state === 'sending') h.state = 'sent'
        },
        (err: unknown) => this.onHedgeSendFailed(h, String(err)),
      ),
    )
  }

  private onHedgeSendFailed(h: Hedge, err: string): void {
    // A timeout may still have reached the exchange: confirmHedges() checks the order before any resend.
    if (/abort|timeout/i.test(err)) {
      h.state = 'sent'
      this.d.log(`hedge ${h.clientOrderId} send timed out; will confirm by clientOrderId before any retry`)
      return
    }
    this.failHedge(h, err)
  }

  private failHedge(h: Hedge, why: string): void {
    h.state = 'failed'
    const remaining = h.qty - h.executed
    this.pendingHedgeXrp -= h.side === 'SELL' ? -remaining : remaining
    this.hedgeFailures++
    this.hedgeFailStreak++
    this.d.log(`HEDGE FAILED ${h.side} ${h.qty} (${this.hedgeFailStreak}/${this.cfg.hedgeMaxRetries} in a row): ${why}`)
    this.d.event({ type: 'hedgeFailed', clientOrderId: h.clientOrderId, why })
    if (this.hedgeFailStreak >= this.cfg.hedgeMaxRetries) {
      this.cancelAllQuotes('hedge failing')
      this.requestStop(`hedge failed ${this.hedgeFailStreak} times in a row: ${why}`)
    }
  }

  /**
   * For hedges sent > confirm timeout ago and not fully executed: ask the exchange before doing anything else.
   * "Unknown" counts as failed only after hedgeUnknownGraceMs (MEXC has filled such hedges a moment later), unless
   * `final` (shutdown).
   */
  private async confirmHedges(t: number, final = false): Promise<void> {
    const ex = this.d.ex
    if (!ex) return
    for (const h of this.hedges.values()) {
      if (h.state !== 'sent' || t - h.placedAt < this.cfg.hedgeConfirmTimeoutMs) continue
      const st = await ex.orderStatus(this.hedge.symbol, h.clientOrderId)
      if (st?.orderId && !h.orderId) h.orderId = st.orderId // a timed-out send that did reach the exchange
      if (st === null && !final) {
        if (h.unknownSince === undefined) {
          h.unknownSince = t
          this.d.log(`hedge ${h.clientOrderId} not found on the exchange yet; checking again for ${this.cfg.hedgeUnknownGraceMs / 1000} s before declaring it failed`)
        }
        if (t - h.unknownSince < this.cfg.hedgeUnknownGraceMs) continue
      }
      if (st === null || st.status === 'CANCELED' || st.status === 'REJECTED' || st.status === 'EXPIRED') {
        // Never executed (or only partly; myTrades will deliver what did): release the rest and retry.
        if (st && st.executedQty > h.executed) await this.pollMyTrades()
        this.failHedge(h, st === null ? 'order unknown to the exchange' : `status ${st.status}`)
      } else if (st.status === 'FILLED' && h.executed < st.executedQty - 1e-9) {
        await this.pollMyTrades() // the deal is there; fetch it rather than guessing a price
      }
    }
  }

  private feeUsd(f: OwnFill): number {
    if (!f.fee) return 0
    if (f.feeCurrency === 'USDT') return f.fee
    if (f.feeCurrency === 'XRP') return f.fee * (this.hedgeMid() ?? 0)
    const p = this.pairs.find((x) => x.quote === f.feeCurrency)
    return p ? f.fee * this.quoteUsd(p) : f.fee
  }

  /* ---------- periodic work ---------- */

  async start(): Promise<void> {
    const ex = this.d.ex
    if (!ex) return
    await this.feeGuard(this.d.now())
    for (const sym of [...this.pairs.map((p) => p.symbol), this.hedge.symbol]) {
      for (const o of await ex.openOrders(sym)) {
        if (!o.clientOrderId?.startsWith('probe')) continue
        this.d.log(`cancelling leftover ${o.clientOrderId} on ${sym}`)
        await ex.cancel(sym, o.clientOrderId)
      }
    }
    await this.checkFunding()
  }

  /** Before any quote: enough XRP for every sell quote plus a spare, and report the stablecoins. */
  private async checkFunding(): Promise<void> {
    const ex = this.d.ex!
    const top = await this.d.marketPublic.bookTop(this.hedge.symbol)
    const xrpUsd = mid(top)
    const free = ex.freeBalances ? await ex.freeBalances() : { XRP: await ex.freeBalance('XRP') }
    const xrp = free.XRP ?? 0
    const needXrp = Math.ceil(((this.cfg.minXrpQuotes * this.cfg.orderUsd) / xrpUsd) * 1.01 * 100) / 100
    const stables = ['USDT', ...this.pairs.map((p) => p.quote)].map((a) => `${a} ${(free[a] ?? 0).toFixed(2)}`).join(', ')
    this.d.log(`funding: XRP ${xrp.toFixed(2)} (need >= ${needXrp.toFixed(2)}), ${stables}`)
    if (xrp < needXrp) {
      this.requestStop(
        `not enough XRP: have ${xrp.toFixed(2)}, need >= ${needXrp.toFixed(2)} (${this.cfg.minXrpQuotes} sell quotes of $${this.cfg.orderUsd}) - ` +
          `buy ${(needXrp - xrp + 0.05).toFixed(2)} XRP on ${this.hedge.symbol} and start again`,
      )
    }
  }

  async tick(): Promise<void> {
    const t = this.d.now()
    this.updateQuietWindow(t)
    // Fills can be reported up to minutes late (myTrades backup): keep 10 minutes of fair values, drop the rest.
    for (const line of this.fairLine.values()) {
      const cut = line.findIndex((x) => x.t >= t - 600_000)
      if (cut > 1) line.splice(0, cut - 1)
    }
    try {
      this.sampleExposure(t)
      for (const p of this.pairs) if (!this.fresh([p.symbol, p.baseLeg, p.quoteLeg], t)) this.cancelQuotesOf(p.symbol, 'stale market data')
      if (this.d.ex) {
        if (this.outagePaused) await this.recoverFromOutage(t)
        if (t - this.lastFeeGuard >= this.cfg.feeGuardEveryMs) await this.feeGuard(t)
        if (t - this.lastMyTrades >= this.cfg.myTradesPollMs) {
          await this.pollMyTrades()
          this.lastMyTrades = t
        }
        if (t - this.lastReconcile >= this.cfg.reconcileMs) {
          await this.reconcile()
          this.lastReconcile = t
        }
        await this.confirmHedges(t)
        if (this.cfg.rebalance && !this.stopping && t - this.lastRebalance >= this.cfg.rebalanceEveryMs) {
          this.lastRebalance = t
          await this.maybeRebalance(t)
        }
      }
      this.maybeHedge()
      const leaderOk = this.leaderFresh(t)
      if (!this.stopping && !this.outagePaused && !this.quietActive && !this.marketDown && this.privateUp && !this.exposureBlocked && leaderOk) await this.placeWanted(t)
      this.errorSince = null
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/recvWindow|timestamp/i.test(msg)) this.resyncRequested = true
      this.errorSince ??= t
      const streak = t - this.errorSince
      // While paused, one line per 30 s is enough (each failing request may take 10 s anyway).
      if (!this.outagePaused || t - this.lastErrorLog >= 30_000) {
        this.lastErrorLog = t
        this.d.log(`iteration error (streak ${(streak / 1000).toFixed(0)} s${this.outagePaused ? ', outage pause' : ', continuing'}): ${msg}`)
      }
      if (!isNetworkError(msg)) {
        // Not a network problem (keys, permissions, …): the old rule.
        if (streak >= this.cfg.maxErrorStreakMs) this.requestStop(`errors persisted ${(streak / 1000).toFixed(0)} s: ${msg}`)
      } else if (streak >= this.cfg.maxOutageMs) {
        this.requestStop(`network outage over ${this.cfg.maxOutageMs / 60_000} min: ${msg}`)
      } else if (!this.outagePaused && streak >= this.cfg.outagePauseAfterMs) {
        // Even with an open position: stopping could not hedge it either; the pause settles it once MEXC answers.
        const position = this.hasOpenPosition() ? 'open position or unconfirmed hedge (settled as soon as MEXC answers)' : 'no open position'
        this.outagePaused = true
        this.outageStartedAt = this.errorSince
        this.d.log(`OUTAGE: MEXC unreachable for ${(streak / 1000).toFixed(0)} s, ${position} — quoting paused, quotes cancelled; resumes when requests work again (stop after ${this.cfg.maxOutageMs / 60_000} min)`)
        this.d.event({ type: 'outage', state: 'paused', at: t })
        this.cancelAllQuotes('network outage')
      }
    }
    if (this.realizedUsd < -this.cfg.lossLimitUsd) this.requestStop(`loss limit: realised ${this.realizedUsd.toFixed(4)} USD < −${this.cfg.lossLimitUsd}`)
    if (this.cfg.targetRoundTrips > 0 && this.roundTrips.length >= this.cfg.targetRoundTrips) this.requestStop(`round-trip target reached (${this.roundTrips.length})`)
    if (t - this.startedAt >= this.cfg.durationMs) this.requestStop('duration elapsed')
    if (t - this.lastStatus >= this.cfg.statusEveryMs) {
      this.lastStatus = t
      this.d.log(this.statusLine())
    }
  }

  /** Exposure worth hedging (≥ minHedgeUsd) or a hedge in flight. Uses the last known price even if it is stale. */
  private hasOpenPosition(): boolean {
    if (this.hedgeInFlight()) return true
    const x = this.tops.get(this.hedge.symbol)
    const exp = Math.abs(this.netExposure())
    return x ? exp * mid(x.top) >= this.cfg.minHedgeUsd : exp > 1e-9
  }

  /** Requests work again after an outage: reconcile orders and fills BEFORE quoting resumes (throws → still paused). */
  private async recoverFromOutage(t: number): Promise<void> {
    await this.reconcile() // cancels quotes that were still open on the exchange (their cancels failed during the outage)
    await this.pollMyTrades() // fills made during the outage → exposure → hedged below
    this.lastReconcile = t
    this.lastMyTrades = t
    this.balances = null
    const ms = t - (this.outageStartedAt ?? t)
    this.outageDurations.push(ms)
    this.outagePaused = false
    this.outageStartedAt = null
    this.d.log(`network back: resumed after a ${(ms / 1000).toFixed(0)} s outage (open orders reconciled, missed fills picked up)`)
    this.d.event({ type: 'outage', state: 'resumed', at: t, durationMs: ms })
  }

  /** Inside the hourly quiet window (seconds into the hour in [quietStartSec, quietEndSec), wrapping past the hour). */
  inQuietWindow(t: number): boolean {
    if (!this.cfg.quietHourly) return false
    const s = Math.floor(t / 1000) % 3600
    const { quietStartSec: a, quietEndSec: b } = this.cfg
    return a <= b ? s >= a && s < b : s >= a || s < b
  }

  private updateQuietWindow(t: number): void {
    const quiet = this.inQuietWindow(t)
    if (quiet === this.quietActive) return
    this.quietActive = quiet
    if (quiet) {
      this.quietWindows++
      this.d.log(`QUIET: hourly window ${mmss(this.cfg.quietStartSec)}-${mmss(this.cfg.quietEndSec)} — quotes cancelled, hedging continues`)
      this.d.event({ type: 'quiet', state: 'on', at: t })
      this.cancelAllQuotes('hourly quiet window')
    } else {
      this.d.log('quiet window over: quoting resumes')
      this.d.event({ type: 'quiet', state: 'off', at: t })
    }
  }

  /** Exposure watchdog: over the cap for too long → cancel quotes and pause quoting until hedged back down. */
  private sampleExposure(t: number): void {
    const midPx = this.hedgeMid()
    if (midPx === null) return
    const usd = Math.abs(this.exposureXrp) * midPx
    this.exposureUsdMs += usd * (t - this.lastExposureSample)
    this.lastExposureSample = t
    this.maxExposureUsdSeen = Math.max(this.maxExposureUsdSeen, usd)
    if (usd > this.cfg.maxExposureUsd) {
      this.exposureOverSince ??= t
      if (!this.exposureBlocked && t - this.exposureOverSince > this.cfg.maxExposureMs) {
        this.exposureBlocked = true
        this.exposureBreaches++
        this.d.log(`EXPOSURE $${usd.toFixed(2)} > $${this.cfg.maxExposureUsd} for > ${this.cfg.maxExposureMs / 1000} s — cancelling quotes until hedged`)
        this.cancelAllQuotes('exposure over cap')
      }
    } else {
      this.exposureOverSince = null
      if (this.exposureBlocked && usd < this.cfg.minHedgeUsd) {
        this.exposureBlocked = false
        this.d.log('exposure back under control — quoting resumes')
      }
    }
  }

  private async feeGuard(t: number): Promise<void> {
    const ex = this.d.ex!
    this.lastFeeGuard = t
    const bad: string[] = []
    for (const s of FEE_GUARD_SYMBOLS) {
      const f = await ex.tradeFee(s)
      if (f.takerBps > 0 || f.makerBps > 0) bad.push(`${s} maker ${f.makerBps} / taker ${f.takerBps} bps`)
    }
    this.d.event({ type: 'feeGuard', ok: bad.length === 0, bad })
    if (bad.length) {
      this.feeRegimeChanged = true
      this.cancelAllQuotes('fee regime changed')
      this.requestStop(`fee regime changed: ${bad.join('; ')}`)
    } else this.d.log('fee guard: route fees still 0')
  }

  private async pollMyTrades(): Promise<void> {
    const ex = this.d.ex!
    for (const sym of [...this.pairs.map((p) => p.symbol), this.hedge.symbol]) {
      const from = (this.lastFillT.get(sym) ?? this.startedAt) + this.serverOffsetMs - 60_000
      const ts: MyTrade[] = await ex.myTrades(sym, from)
      for (const tr of ts) {
        this.onOwnFill({ symbol: sym, orderId: tr.orderId, tradeId: tr.id, side: tr.isBuyer ? 'BUY' : 'SELL', price: tr.price, qty: tr.qty, fee: tr.commission, feeCurrency: tr.commissionAsset, isMaker: tr.isMaker, time: tr.time, source: 'rest' })
      }
    }
  }

  private async reconcile(): Promise<void> {
    const ex = this.d.ex!
    for (const p of this.pairs) {
      const listed = await ex.openOrders(p.symbol)
      const ids = new Set(listed.map((o) => o.clientOrderId))
      for (const o of listed) {
        if (!o.clientOrderId?.startsWith('probe')) continue
        const known = this.quotes.get(o.clientOrderId)
        if (known && known.state !== 'closed') continue
        this.d.log(`cancelling stray probe order ${o.clientOrderId} on ${p.symbol}`)
        await ex.cancel(p.symbol, o.clientOrderId).catch((e: unknown) => this.d.log(`stray cancel failed: ${String(e)}`))
      }
      for (const q of this.quotes.values()) if (q.symbol === p.symbol && q.state === 'open' && !ids.has(q.clientOrderId)) this.closeQuote(q, 'exchange')
    }
  }

  async shutdown(): Promise<void> {
    await this.flush()
    this.cancelAllQuotes('shutdown')
    await this.flush()
    const ex = this.d.ex
    if (!ex) return
    for (let attempt = 1; attempt <= 3; attempt++) {
      let remaining = 0
      for (const p of this.pairs) {
        try {
          for (const o of (await ex.openOrders(p.symbol)).filter((x) => x.clientOrderId?.startsWith('probe'))) await ex.cancel(p.symbol, o.clientOrderId).catch(() => {})
          remaining += (await ex.openOrders(p.symbol)).filter((x) => x.clientOrderId?.startsWith('probe')).length
        } catch (err) {
          remaining++
          this.d.log(`cleanup ${p.symbol} failed: ${String(err)}`)
        }
      }
      if (remaining === 0) {
        this.d.log('cleanup: no probe quotes remain open')
        break
      }
      if (attempt === 3) this.d.log('!!! CLEANUP INCOMPLETE — check open orders on MEXC manually')
    }
    // Final flatten: pick up late fills, then hedge whatever exposure remains (≥ min notional).
    await this.pollMyTrades().catch((e: unknown) => this.d.log(`final myTrades failed: ${String(e)}`))
    for (let i = 0; i < 3 && this.hedgeInFlight(); i++) {
      await new Promise((r) => setTimeout(r, 1_500))
      await this.pollMyTrades().catch(() => {})
      await this.confirmHedges(this.d.now() + this.cfg.hedgeConfirmTimeoutMs, i === 2).catch(() => {})
    }
    this.maybeHedge()
    await this.flush()
    await new Promise((r) => setTimeout(r, 1_500))
    await this.pollMyTrades().catch(() => {})
    const midPx = this.hedgeMid() ?? 0
    this.d.log(`final exposure ${this.exposureXrp.toFixed(4)} XRP (≈ $${(Math.abs(this.exposureXrp) * midPx).toFixed(2)}; below $${this.cfg.minHedgeUsd} cannot be hedged)`)
  }

  async flush(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending])
  }

  /* ---------- stablecoin rebalancing ---------- */

  /** USD per unit of a stablecoin (mid of its USDT pair); USDT = 1. null when the pair's data is missing/stale. */
  private stableUsd(asset: string, t: number): number | null {
    if (asset === 'USDT') return 1
    const sym = REBALANCE_SYMBOLS[asset]
    const x = sym ? this.tops.get(sym) : undefined
    return x && t - x.t <= this.cfg.staleDataMs ? mid(x.top) : null
  }

  /** One conversion at most: refill the stablecoin with the largest shortfall from the one with the most to spare. */
  /** USD converted within the last 24 h: the budget is per day, so a week-long run keeps its rebalancer. */
  private rebalancedLast24h(t: number): number {
    return this.rebalances.reduce((s, r) => (r.t > t - 86_400_000 ? s + r.usd : s), 0)
  }

  private async maybeRebalance(t: number): Promise<void> {
    const ex = this.d.ex
    if (!ex || this.rebalanceDisabled || t < this.rebalanceBackoffUntil) return
    // Balances are ambiguous while an order is in flight (locked or not yet?) - try again next round.
    if (this.hedgeInFlight() || [...this.quotes.values()].some((q) => q.state === 'placing' || q.state === 'cancelling')) return
    const done = this.rebalancedLast24h(t)
    if (done >= this.cfg.rebalanceMaxTotalUsd) return
    const assets = ['USDT', ...Object.keys(REBALANCE_SYMBOLS).filter((a) => this.pairs.some((p) => p.quote === a))]
    this.balances = null
    await this.freeBalance('USDT', t)
    const free = this.balances!.free
    const st: { asset: string; px: number; free: number; totalUsd: number; low: number; target: number }[] = []
    for (const a of assets) {
      const px = this.stableUsd(a, t)
      if (px === null) return
      let locked = 0
      for (const q of this.quotes.values()) {
        if (q.state !== 'open' || q.side !== 'BUY') continue
        if (this.pairs.find((p) => p.symbol === q.symbol)?.quote === a) locked += q.price * q.qty
      }
      const f = free[a] ?? 0
      const isUsdt = a === 'USDT'
      st.push({
        asset: a,
        px,
        free: f,
        totalUsd: (f + locked) * px,
        low: isUsdt ? this.cfg.usdtLowUsd : this.cfg.rebalanceLowUsd,
        target: isUsdt ? this.cfg.usdtTargetUsd : this.cfg.rebalanceTargetUsd,
      })
    }
    const low = st.filter((x) => x.totalUsd < x.low).sort((a, b) => b.target - b.totalUsd - (a.target - a.totalUsd))[0]
    if (!low) return
    const needUsd = Math.min(low.target - low.totalUsd, this.cfg.rebalanceMaxOrderUsd, this.cfg.rebalanceMaxTotalUsd - done)
    const donors = st
      .filter((x) => x.asset !== low.asset)
      .map((x) => ({ ...x, spareUsd: Math.min(x.free * x.px, x.totalUsd - x.target) }))
      .sort((a, b) => b.spareUsd - a.spareUsd)
    // USDT refills a stablecoin in ONE conversion, so it donates whenever it can fund a minimum order (a short refill
    // is topped up on the next check); a two-step stable -> USDT -> stable refill only when USDT has nothing to spare.
    const usdt = donors.find((x) => x.asset === 'USDT')
    const donor = usdt && usdt.spareUsd >= 1.05 ? usdt : donors[0]
    const fmt = st.map((x) => `${x.asset} $${x.totalUsd.toFixed(2)}`).join(', ')
    const amountUsd = Math.min(needUsd, donor?.spareUsd ?? 0)
    if (!donor || amountUsd < 1.05) {
      this.logSkip('rebalance', t, `cannot rebalance ${low.asset} ($${low.totalUsd.toFixed(2)} < $${low.low}): no stablecoin has enough to spare (${fmt}) - top up USDT or lower --order-usd`)
      return
    }
    // Stable <- USDT: BUY the stable. USDT <- stable: SELL the stable. Stable <- stable: SELL the donor into USDT now;
    // the next check (a few seconds later) buys the low one from USDT.
    const viaStable = low.asset === 'USDT' || donor.asset !== 'USDT'
    const traded = viaStable ? donor.asset : low.asset
    const side: Side = viaStable ? 'SELL' : 'BUY'
    const sym = REBALANCE_SYMBOLS[traded]!
    // Both stablecoins involved must be on their peg - including the one a two-step refill buys next.
    for (const a of [low.asset, donor.asset]) {
      if (a === 'USDT') continue
      const y = this.tops.get(REBALANCE_SYMBOLS[a]!)!.top
      const ym = mid(y)
      const depegBps = Math.abs(ym - 1) * 1e4
      const spreadBps = ((y.ask - y.bid) / ym) * 1e4
      if (depegBps > this.cfg.rebalanceMaxDepegBps || spreadBps > this.cfg.rebalanceMaxSpreadBps) {
        this.logSkip('rebalance', t, `rebalance paused: ${REBALANCE_SYMBOLS[a]} mid ${ym.toFixed(5)} (${depegBps.toFixed(1)} bps from 1), spread ${spreadBps.toFixed(1)} bps`)
        return
      }
    }
    const x = this.tops.get(sym)!.top
    const m = mid(x)
    const px = side === 'BUY' ? x.ask : x.bid
    const qty = floorTo(amountUsd / px, REBALANCE_QTY_DECIMALS)
    if (qty * px < 1.05) return
    const clientOrderId = `probe3r${Date.now().toString(36)}${(this.seq++).toString(36)}`
    const to = viaStable && low.asset !== 'USDT' ? 'USDT' : low.asset
    const rec: Rebalance = { symbol: sym, side, qty, to, from: viaStable ? donor.asset : 'USDT', usd: qty * px, estCostUsd: qty * Math.abs(px - m), t }
    this.d.log(`REBALANCE ${side} ${qty} ${sym} (${rec.from} -> ${rec.to}; ${low.asset} low: ${fmt})`)
    try {
      await ex.placeConvertMarket({ symbol: sym, side, quantity: qty.toFixed(REBALANCE_QTY_DECIMALS), clientOrderId })
      this.rebalances.push(rec)
      this.rebalanceFailures = 0
      this.d.event({ type: 'rebalance', clientOrderId, ...rec, at: t })
      // A two-step (stable -> USDT -> stable) refill finishes on the next check, a few seconds from now.
      if (rec.to !== low.asset) this.lastRebalance = t - this.cfg.rebalanceEveryMs + 3_000
    } catch (err) {
      // A timed-out order may still have executed: balances are re-read before the next decision, so it is never repeated blindly.
      this.rebalanceFailures++
      this.rebalanceBackoffUntil = t + 60_000
      this.d.event({ type: 'rebalanceFailed', clientOrderId, ...rec, error: String(err) })
      this.d.log(`rebalance failed (${this.rebalanceFailures}/${this.cfg.rebalanceMaxFailures}, retry in 60 s): ${String(err)}`)
      if (this.rebalanceFailures >= this.cfg.rebalanceMaxFailures) {
        this.rebalanceDisabled = true
        this.d.log('!!! REBALANCING DISABLED for the rest of the run - top up stablecoins manually if quotes stop')
      }
    } finally {
      this.balances = null
    }
  }

  /* ---------- quotes ---------- */

  private track(p: Promise<unknown>): void {
    const q = p.catch((err: unknown) => this.d.log(`order call failed: ${String(err)}`)).finally(() => this.pending.delete(q))
    this.pending.add(q)
  }

  private liveQuotes(): Quote[] {
    return [...this.quotes.values()].filter((q) => q.state === 'open' || q.state === 'placing')
  }

  private cancelAllQuotes(reason: string): void {
    for (const q of this.liveQuotes()) this.cancelQuote(q, reason)
  }

  private cancelQuotesOf(symbol: string, reason: string): void {
    for (const q of this.liveQuotes()) if (q.symbol === symbol) this.cancelQuote(q, reason)
  }

  private cancelQuote(q: Quote, reason: string): void {
    if (q.state === 'cancelling' || q.state === 'closed') return
    if (q.state === 'placing') {
      q.cancelReason = reason
      return
    }
    q.state = 'cancelling'
    q.cancelReason = reason
    q.cancelRequestedAt = this.d.now()
    this.cancelReasons.set(reason, (this.cancelReasons.get(reason) ?? 0) + 1)
    if (!this.d.ex) {
      this.closeQuote(q, reason)
      return
    }
    const ex = this.d.ex
    this.track(
      ex
        .cancel(q.symbol, q.clientOrderId)
        .catch((err: unknown) => this.d.log(`cancel ${q.clientOrderId} (${reason}) failed (may be filled): ${String(err)}`))
        .finally(() => {
          this.cancelLatencies.push(this.d.now() - q.cancelRequestedAt!)
          this.closeQuote(q, reason)
        }),
    )
  }

  private closeQuote(q: Quote, reason: string): void {
    if (q.state === 'closed') return
    q.state = 'closed'
    q.closedAt = this.d.now()
    this.markBalancesDirty()
    this.d.event({ type: 'closed', clientOrderId: q.clientOrderId, symbol: q.symbol, side: q.side, reason, at: q.closedAt })
  }

  private async placeWanted(t: number): Promise<void> {
    for (const p of this.pairs) {
      if (!this.fresh([p.symbol, p.baseLeg, p.quoteLeg, this.hedge.symbol], t)) continue
      const fair = this.currentFair(p)
      const thin = this.tops.get(p.symbol)?.top
      if (fair === null || !thin) continue
      if (this.spreadTooNarrow(p)) continue
      const qUsd = this.quoteUsd(p)
      const tick = 10 ** -p.priceDecimals
      for (const side of ['BUY', 'SELL'] as const) {
        const key = `${p.symbol}|${side}`
        if (t < this.guardUntil[side]) continue // momentum guard / early warning: this side is pulled for now
        if (this.liveQuotes().some((q) => q.symbol === p.symbol && q.side === side)) continue
        const margin = this.cfg.marginBps
        const minEdge = this.cfg.cancelEdgeBps
        if (t - (this.lastPlace.get(key) ?? Number.NEGATIVE_INFINITY) < this.cfg.placeThrottleMs || t < (this.backoffUntil.get(key) ?? 0)) continue
        const price =
          side === 'BUY'
            ? floorTo(Math.min(fair * (1 - margin / 1e4), thin.ask - tick), p.priceDecimals)
            : ceilTo(Math.max(fair * (1 + margin / 1e4), thin.bid + tick), p.priceDecimals)
        const qty = floorTo(this.cfg.orderUsd / qUsd / price, p.qtyDecimals)
        if (qty <= 0 || price * qty < p.minNotional || edgeBps(side, price, fair) < minEdge) continue
        if (this.d.ex) {
          // BUY needs quote currency, SELL needs XRP — minus what quotes in flight may already have taken.
          const asset = side === 'BUY' ? p.quote : p.base
          const need = side === 'BUY' ? price * qty : qty
          const free = (await this.freeBalance(asset, t)) - this.reserved(asset)
          if (free < need * 1.001) {
            this.logSkip(key, t, `skip ${side} ${p.symbol}: free ${asset} ${free.toFixed(4)} < ${need.toFixed(4)}`)
            continue
          }
        }
        this.placeQuote(p, side, price, qty, fair, t)
      }
    }
  }

  private placeQuote(p: V2Pair, side: Side, price: number, qty: number, fair: number, t: number): void {
    const q: Quote = { clientOrderId: `probe3q${Date.now().toString(36)}${(this.seq++).toString(36)}`, symbol: p.symbol, side, price, qty, placedAt: t, state: 'placing' }
    this.quotes.set(q.clientOrderId, q)
    this.lastPlace.set(`${p.symbol}|${side}`, t)
    const req = { symbol: p.symbol, side, price: price.toFixed(p.priceDecimals), quantity: qty.toFixed(p.qtyDecimals), clientOrderId: q.clientOrderId }
    const edge = edgeBps(side, price, fair)
    if (!this.d.ex) {
      q.state = 'open'
      q.openAt = t
      q.orderId = q.clientOrderId
      this.d.event({ type: 'paperPlace', ...req, fair, edgeBps: edge })
      return
    }
    this.track(
      this.d.ex.placeLimitMaker(req).then(
        ({ orderId }) => {
          q.orderId = orderId
          q.state = 'open'
          q.openAt = this.d.now()
          this.markBalancesDirty()
          this.d.event({ type: 'place', ...req, orderId, fair, edgeBps: edge, at: q.openAt })
          if (q.cancelReason) this.cancelQuote(q, q.cancelReason)
          else {
            const f = this.currentFair(p)
            if (f !== null) this.react(p, f)
          }
        },
        (err: unknown) => {
          q.state = 'closed'
          q.closedAt = this.d.now()
          const insufficient = /insufficient/i.test(String(err))
          this.backoffUntil.set(`${p.symbol}|${side}`, this.d.now() + (insufficient ? 60_000 : 10_000))
          this.markBalancesDirty()
          this.d.event({ type: 'placeRejected', ...req, error: String(err) })
          this.d.log(`place rejected ${side} ${p.symbol} @ ${req.price} (backing off ${insufficient ? 60 : 10} s): ${String(err)}`)
        },
      ),
    )
  }

  /** Funds committed to quotes the balance snapshot may not reflect yet (see v2 for the reasoning). */
  private reserved(asset: string): number {
    if (!this.balances) return 0
    const since = this.balances.t - 2_000
    let sum = 0
    for (const q of this.quotes.values()) {
      if (q.state === 'closed' || q.placedAt < since) continue
      const p = this.pairs.find((x) => x.symbol === q.symbol)
      if (!p) continue
      if (q.side === 'BUY' && p.quote === asset) sum += q.price * q.qty
      if (q.side === 'SELL' && p.base === asset) sum += q.qty
    }
    return sum
  }

  private async freeBalance(asset: string, t: number): Promise<number> {
    const b = this.balances
    if (!b || t - b.t >= 10_000 || (b.dirty && t - b.t >= 1_000)) {
      const ex = this.d.ex!
      this.balances = { t, free: ex.freeBalances ? await ex.freeBalances() : { [asset]: await ex.freeBalance(asset) }, dirty: false }
    }
    return this.balances!.free[asset] ?? 0
  }

  private markBalancesDirty(): void {
    if (this.balances) this.balances.dirty = true
  }

  private logSkip(key: string, t: number, msg: string): void {
    if (t - (this.lastSkipLog.get(key) ?? Number.NEGATIVE_INFINITY) < 60_000) return
    this.lastSkipLog.set(key, t)
    this.d.log(msg)
  }

  /* ---------- reporting ---------- */

  summary() {
    const now = this.d.now()
    const hours = (now - this.startedAt) / 3_600_000
    const rts = this.roundTrips
    const mean = (xs: (number | null)[]) => {
      const v = xs.filter((x): x is number => x !== null && Number.isFinite(x))
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
    }
    const pct = (xs: number[], f: number) => {
      if (!xs.length) return null
      const s = [...xs].sort((a, b) => a - b)
      return s[Math.min(s.length - 1, Math.floor(f * (s.length - 1)))]!
    }
    const delays = rts.filter((r) => !r.smallLeftoverWait && !r.netted).map((r) => r.hedgeDelayMs)
    const leftoverWaits = rts.filter((r) => r.smallLeftoverWait).map((r) => r.hedgeDelayMs)
    const outages = [...this.outageDurations, ...(this.outagePaused && this.outageStartedAt !== null ? [now - this.outageStartedAt] : [])]
    const lat = [...this.cancelLatencies].sort((a, b) => a - b)
    const meanPnlBps = mean(rts.map((r) => r.pnlBps))
    const totalRtPnl = rts.reduce((s, r) => s + r.pnlUsd, 0)
    const complete = this.stopReason === 'duration elapsed' || this.stopReason.startsWith('round-trip target reached')
    const kill: string[] = []
    if (rts.length < this.cfg.minRoundTrips) kill.push(`round trips ${rts.length} < ${this.cfg.minRoundTrips}`)
    if (meanPnlBps === null || meanPnlBps <= 0) kill.push(`mean P&L ${meanPnlBps === null ? 'n/a' : meanPnlBps.toFixed(2)} bps ≤ 0`)
    if (totalRtPnl <= 0) kill.push(`total round-trip P&L $${totalRtPnl.toFixed(4)} ≤ 0`)
    if (this.exposureBreaches > 0) kill.push(`exposure breaches ${this.exposureBreaches}`)
    const perPair = this.pairs.map((p) => {
      const r = rts.filter((x) => x.symbol === p.symbol)
      return {
        symbol: p.symbol,
        quoteFills: this.quoteFills.filter((f) => f.symbol === p.symbol).length,
        roundTrips: r.length,
        pnlUsd: r.reduce((s, x) => s + x.pnlUsd, 0),
        meanPnlBps: mean(r.map((x) => x.pnlBps)),
        meanEdgeAtFillBps: mean(r.map((x) => x.edgeAtFillBps)),
      }
    })
    return {
      live: this.cfg.live,
      startedAt: new Date(this.startedAt).toISOString(),
      hours,
      stopReason: this.stopReason,
      complete,
      feeRegimeChanged: this.feeRegimeChanged,
      config: { ...this.cfg, pairs: this.pairs.map((p) => p.symbol), hedge: this.hedge.symbol },
      totals: {
        quoteFills: this.quoteFills.length,
        roundTrips: rts.length,
        realizedUsd: this.realizedUsd,
        roundTripPnlUsd: totalRtPnl,
        meanPnlBps,
        meanEdgeAtFillBps: mean(rts.map((r) => r.edgeAtFillBps)),
        meanHedgeSlippageBps: mean(rts.map((r) => r.hedgeSlippageBps)),
        hedgeDelayMs: { p50: pct(delays, 0.5), p90: pct(delays, 0.9), max: delays.length ? Math.max(...delays) : null },
        /** Round trips that waited as an unhedgeable leftover (< minHedgeUsd) for the next fill. */
        smallLeftovers: { roundTrips: leftoverWaits.length, maxWaitMs: leftoverWaits.length ? Math.max(...leftoverWaits) : null, maxUsd: this.maxSmallLeftoverUsd },
        outages: { count: outages.length, totalMs: outages.reduce((a, b) => a + b, 0), longestMs: outages.length ? Math.max(...outages) : null },
        /** Round trips closed against an opposite quote fill (no hedge involved). */
        netted: { roundTrips: rts.filter((r) => r.netted).length },
        /** Hourly quiet windows entered (0 with the switch off). */
        quietWindows: this.quietWindows,
        fillsAfterJump: rts.filter((r) => r.jump).length,
        fillsRaceLost: rts.filter((r) => r.raceLost).length,
        feesUsd: this.feesUsd,
        filledUsd: this.filledUsd,
        exposureXrp: this.exposureXrp,
        maxExposureUsd: this.maxExposureUsdSeen,
        avgExposureUsd: hours > 0 ? this.exposureUsdMs / (now - this.startedAt) : 0,
        exposureBreaches: this.exposureBreaches,
        hedgesSent: this.hedges.size,
        hedgeFailures: this.hedgeFailures,
        fillsMissedByStream: this.missedByStream,
        duplicateFillsIgnored: this.duplicatesIgnored,
        placements: this.quotes.size,
        cancels: Object.fromEntries(this.cancelReasons),
        rebalance: {
          conversions: this.rebalances.length,
          usd: this.rebalances.reduce((s, r) => s + r.usd, 0),
          estCostUsd: this.rebalances.reduce((s, r) => s + r.estCostUsd, 0),
          failures: this.rebalanceFailures,
          disabled: this.rebalanceDisabled,
        },
        roundTripPnlAfterRebalanceUsd: totalRtPnl - this.rebalances.reduce((s, r) => s + r.estCostUsd, 0),
        guardTriggers: this.guardTriggers,
        leaderGuardTriggers: this.leaderTriggers,
        fillsWithin1sOfWarning: this.fillsAfterWarning,
        cancelLatencyMs: lat.length ? { p50: lat[lat.length >> 1]!, p90: lat[Math.floor(0.9 * (lat.length - 1))]!, max: lat.at(-1)! } : null,
      },
      perPair,
      verdict: !this.cfg.live
        ? 'paper run (no verdict)'
        : this.feeRegimeChanged
          ? `FEE REGIME CHANGED (stopped: ${this.stopReason}) — not a strategy verdict`
          : `${complete ? '' : `INCOMPLETE (stopped: ${this.stopReason || 'still running'}) — not a valid verdict; `}${kill.length ? `KILL: ${kill.join('; ')}` : 'CONTINUE: all pre-registered thresholds met'}`,
    }
  }

  dashboardState(): DashboardState {
    const s = this.summary()
    const t = s.totals
    const hedgeTop = this.tops.get(this.hedge.symbol)?.top
    const assets = new Set(['USDT', 'XRP', ...this.pairs.map((p) => p.quote)])
    return {
      ts: this.d.now(),
      live: this.cfg.live,
      running: !this.stopping,
      stopReason: this.stopReason || null,
      startedAt: this.startedAt,
      durationMs: this.cfg.durationMs,
      targetRoundTrips: this.cfg.targetRoundTrips,
      streams: { market: !this.marketDown, private: this.privateUp, ...(this.cfg.leaderGuardBps > 0 ? { leader: this.d.now() - this.leaderLastAt <= this.cfg.leaderStaleMs } : {}) },
      hedge: { symbol: this.hedge.symbol, bid: hedgeTop?.bid ?? null, ask: hedgeTop?.ask ?? null },
      pairs: this.pairs.map((p) => {
        const fair = this.currentFair(p)
        const top = this.tops.get(p.symbol)?.top
        return {
          symbol: p.symbol,
          quoteAsset: p.quote,
          priceDecimals: p.priceDecimals,
          qtyDecimals: p.qtyDecimals,
          fair,
          bid: top?.bid ?? null,
          ask: top?.ask ?? null,
          pausedReason: this.spreadPaused.has(p.symbol) ? `market spread ${(this.marketSpreadBps(p.symbol) ?? 0).toFixed(1)} bps < ${this.cfg.minMarketSpreadBps} bps` : null,
          quotes: [...this.quotes.values()]
            .filter((q) => q.symbol === p.symbol && q.state !== 'closed')
            .map((q) => ({ side: q.side, price: q.price, qty: q.qty, edgeBps: fair === null ? null : edgeBps(q.side, q.price, fair), state: q.state as 'placing' | 'open' | 'cancelling' })),
        }
      }),
      exposure: { xrp: this.exposureXrp, usd: Math.abs(this.exposureXrp) * (this.hedgeMid() ?? 0), maxUsd: this.maxExposureUsdSeen, blocked: this.exposureBlocked },
      guard: { bidsOffMs: Math.max(0, this.guardUntil.BUY - this.d.now()), asksOffMs: Math.max(0, this.guardUntil.SELL - this.d.now()), triggers: this.guardTriggers, leaderTriggers: this.leaderTriggers, momentumOn: this.cfg.guardMoveBps > 0, leaderOn: this.cfg.leaderGuardBps > 0 },
      outage: { paused: this.outagePaused, forMs: this.outagePaused && this.outageStartedAt !== null ? this.d.now() - this.outageStartedAt : 0, count: this.outageDurations.length + (this.outagePaused ? 1 : 0) },
      quiet: { on: this.cfg.quietHourly, active: this.quietActive, count: this.quietWindows },
      balances: Object.fromEntries(Object.entries(this.balances?.free ?? {}).filter(([a]) => assets.has(a))),
      totals: {
        quoteFills: t.quoteFills,
        roundTrips: t.roundTrips,
        realizedUsd: t.realizedUsd,
        meanPnlBps: t.meanPnlBps,
        meanEdgeAtFillBps: t.meanEdgeAtFillBps,
        meanHedgeSlippageBps: t.meanHedgeSlippageBps,
        hedgeDelayP50Ms: t.hedgeDelayMs.p50,
        raceLost: t.fillsRaceLost,
        hedgeFailures: t.hedgeFailures,
        rebalances: t.rebalance.conversions,
        placements: t.placements,
        cancels: Object.values(t.cancels as Record<string, number>).reduce((a, b) => a + b, 0),
      },
      verdict: s.verdict,
    }
  }

  statusLine(): string {
    const s = this.summary()
    const secs = Math.floor(s.hours * 3600)
    const hms = [Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60].map((v) => String(v).padStart(2, '0')).join(':')
    const t = s.totals
    return (
      `STATUS ${hms} | fills ${t.quoteFills} round trips ${t.roundTrips} | P&L $${t.realizedUsd.toFixed(4)} (mean ${fmtS(t.meanPnlBps)} bps/rt) | ` +
      `edge@fill ${fmtS(t.meanEdgeAtFillBps)} | hedge p50 ${t.hedgeDelayMs.p50 ?? 'n/a'} ms slip ${fmtS(t.meanHedgeSlippageBps)} | ` +
      `exposure ${t.exposureXrp.toFixed(3)} XRP (max $${t.maxExposureUsd.toFixed(2)}) | jump ${t.fillsAfterJump} race ${t.fillsRaceLost} | ` +
      `placements ${t.placements} | open ${this.liveQuotes().length} | rebal ${t.rebalance.conversions}${t.rebalance.disabled ? ' (OFF)' : ''} | guard ${this.guardTriggers} | early ${this.leaderTriggers} | outages ${this.outageDurations.length}${this.outagePaused ? ' (PAUSED)' : ''}${this.cfg.quietHourly ? ` | quiet ${this.quietWindows}${this.quietActive ? ' (NOW)' : ''}` : ''}`
    )
  }
}

const mid = (x: BookTop) => (x.bid + x.ask) / 2
const fmtS = (x: number | null) => (x === null || !Number.isFinite(x) ? 'n/a' : `${x >= 0 ? '+' : ''}${x.toFixed(2)}`)

/* ================= CLI ================= */

const BOT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLOCK_RESYNC_MS = 5 * 60_000
/** A clock sample is only as good as rtt/2: during network trouble keep the previous offset. */
const CLOCK_MAX_RTT_MS = 300
const STOP_FILE = path.join(BOT_ROOT, 'data', 'STOP')

/** Best of three samples (lowest round trip). */
async function sampleServerOffset(fetchFn: typeof fetch): Promise<{ offsetMs: number; rttMs: number }> {
  let best: { offsetMs: number; rttMs: number } | null = null
  for (let i = 0; i < 3; i++) {
    const m = await measureServerOffset(fetchFn)
    if (!best || m.rttMs < best.rttMs) best = m
    if (m.rttMs <= 120) break
  }
  return best!
}
const LISTEN_KEY_KEEPALIVE_MS = 30 * 60_000

export async function loadHedgeSpec(fetchFn: typeof fetch): Promise<HedgeSpec> {
  const ex = await publicGet<{ symbols: Record<string, unknown>[] }>(fetchFn, `/api/v3/exchangeInfo?symbol=${HEDGE_SYMBOL}`)
  const s = ex.symbols[0]
  if (!s || s.status !== '1' || !((s.orderTypes as string[]) ?? []).includes('MARKET')) throw new Error(`${HEDGE_SYMBOL} not tradable with MARKET orders`)
  return { symbol: HEDGE_SYMBOL, qtyDecimals: Number(s.baseAssetPrecision), minNotional: Number(s.quoteAmountPrecision) }
}

/** The rebalancer hard-codes MARKET orders and 2 quantity decimals on these pairs: refuse to start if that changed. */
async function checkRebalanceSymbols(fetchFn: typeof fetch): Promise<void> {
  const syms = Object.values(REBALANCE_SYMBOLS)
  const ex = await publicGet<{ symbols: Record<string, unknown>[] }>(fetchFn, `/api/v3/exchangeInfo?symbols=${syms.join(',')}`)
  for (const sym of syms) {
    const s = ex.symbols.find((x) => x.symbol === sym)
    if (!s || s.status !== '1' || !((s.orderTypes as string[]) ?? []).includes('MARKET')) throw new Error(`${sym} not tradable with MARKET orders (rebalancing)`)
    if (Number(s.baseAssetPrecision) !== REBALANCE_QTY_DECIMALS) throw new Error(`${sym} quantity precision is ${String(s.baseAssetPrecision)}, expected ${REBALANCE_QTY_DECIMALS}`)
  }
}

/** Keep MEXC connections open (see the header): set before the first request. */
export const KEEP_ALIVE_MS = 60_000
export const WARM_EVERY_MS = 10_000

async function main(): Promise<void> {
  setGlobalDispatcher(new Agent({ keepAliveTimeout: KEEP_ALIVE_MS, keepAliveMaxTimeout: 10 * KEEP_ALIVE_MS }))
  const warm = setInterval(() => void fetch('https://api.mexc.com/api/v3/time', { signal: AbortSignal.timeout(5_000) }).then((r) => r.arrayBuffer()).catch(() => {}), WARM_EVERY_MS)
  const { values } = parseArgs({
    options: {
      live: { type: 'boolean' },
      hours: { type: 'string' },
      'order-usd': { type: 'string' },
      pairs: { type: 'string' },
      'margin-bps': { type: 'string' },
      'cancel-edge-bps': { type: 'string' },
      'min-spread-bps': { type: 'string' },
      guard: { type: 'boolean' },
      'guard-bps': { type: 'string' },
      'early-warning': { type: 'boolean' },
      'early-warning-bps': { type: 'string' },
      leader: { type: 'string' },
      'no-rebalance': { type: 'boolean' },
      'quiet-hourly': { type: 'boolean' },
      'round-trips': { type: 'string' },
      'no-dashboard': { type: 'boolean' },
    },
  })
  const base: V3Config = {
    ...DEFAULT_V3,
    live: values.live === true,
    durationMs: (values.hours ? Number(values.hours) : 4) * 3_600_000,
    marginBps: values['margin-bps'] ? Number(values['margin-bps']) : DEFAULT_V3.marginBps,
    cancelEdgeBps: values['cancel-edge-bps'] ? Number(values['cancel-edge-bps']) : DEFAULT_V3.cancelEdgeBps,
    minMarketSpreadBps: values['min-spread-bps'] !== undefined ? Number(values['min-spread-bps']) : DEFAULT_V3.minMarketSpreadBps,
    guardMoveBps: values['guard-bps'] !== undefined ? Number(values['guard-bps']) : values.guard === true ? GUARD_ON_BPS : DEFAULT_V3.guardMoveBps,
    leaderGuardBps:
      values['early-warning-bps'] !== undefined ? Number(values['early-warning-bps']) : values['early-warning'] === true ? EARLY_WARNING_ON_BPS : DEFAULT_V3.leaderGuardBps,
    leaderFeed: values.leader === undefined ? DEFAULT_V3.leaderFeed : values.leader === 'binance-perp' || values.leader === 'binance-spot' ? values.leader : (() => { throw new Error(`--leader must be binance-spot or binance-perp`) })(),
    rebalance: values['no-rebalance'] !== true,
    quietHourly: values['quiet-hourly'] === true,
    targetRoundTrips: values['round-trips'] ? Number(values['round-trips']) : DEFAULT_V3.targetRoundTrips,
  }
  const cfg = scaledToOrderSize(base, values['order-usd'] ? Number(values['order-usd']) : DEFAULT_V3.orderUsd)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const dir = path.join(BOT_ROOT, 'data', 'probes-v3', `${stamp}${cfg.live ? '' : '-paper'}`)
  mkdirSync(dir, { recursive: true })
  let dash: DashboardServer | null = null
  const orderFeed = new OrderFeed(HEDGE_SYMBOL)
  const log = (m: string) => {
    const line = `${new Date().toISOString()} ${m}\n`
    process.stderr.write(line)
    appendFileSync(path.join(dir, 'session.log'), line)
    dash?.logLine(/^(!!!|HEDGE FAILED|EXPOSURE|ERROR)/.test(m) ? 'error' : /(WARN|iteration error|failed|skipped|paused)/.test(m) ? 'warn' : 'info', m)
  }
  const event = (e: Record<string, unknown>) => {
    appendFileSync(path.join(dir, 'events.ndjson'), `${JSON.stringify({ t: Date.now(), ...e })}\n`)
    if (!dash) return
    try {
      if (e.type === 'quoteFill' || e.type === 'hedgeFill') {
        const f = e as unknown as OwnFill & { t: number }
        dash.fill(toOwnFillEvent({ kind: e.type === 'quoteFill' ? 'quote' : 'hedge', symbol: f.symbol, side: f.side, price: f.price, qty: f.qty, ts: f.t }))
      } else if (e.type === 'roundTrip') dash.roundTrip(toRoundTripEvent(e as unknown as RoundTrip, Date.now()))
      for (const ev of orderFeed.fromEvent(e, Date.now())) dash.order(ev)
    } catch (err) {
      process.stderr.write(`dashboard event failed: ${String(err)}\n`)
    }
  }

  const pairs = await loadPairs(fetch, parsePairs(values.pairs))
  const hedge = await loadHedgeSpec(fetch)
  if (cfg.rebalance) await checkRebalanceSymbols(fetch)
  const { offsetMs: serverOffsetMs, rttMs } = await sampleServerOffset(fetch)
  let signed: SignedClient | null = null
  let ex: V3Exchange | null = null
  if (cfg.live) {
    const envFile = path.join(BOT_ROOT, '.env')
    if (existsSync(envFile)) process.loadEnvFile(envFile)
    const apiKey = process.env.MEXC_API_KEY
    const apiSecret = process.env.MEXC_API_SECRET
    if (!apiKey || !apiSecret) throw new Error('--live requires MEXC_API_KEY and MEXC_API_SECRET in bot/.env')
    signed = new SignedClient({ apiKey, apiSecret, timeOffsetMs: serverOffsetMs })
    ex = mexcV3Exchange(fetch, signed)
  }
  // Our own two quotes form a spread of ≈ 2 × margin when they are the touch; below the minimum the rule would pause us.
  if (cfg.minMarketSpreadBps > 0 && cfg.minMarketSpreadBps >= 2 * cfg.marginBps) {
    throw new Error(`--min-spread-bps ${cfg.minMarketSpreadBps} must be below 2 × margin (${2 * cfg.marginBps} bps), or our own quotes would pause quoting`)
  }
  const engine = new MakerProbeV3(cfg, pairs, hedge, { ex, marketPublic: mexcExchange(fetch, null), now: Date.now, log, event, serverOffsetMs })

  if (values['no-dashboard'] !== true) {
    const envFile = path.join(BOT_ROOT, '.env')
    if (!cfg.live && existsSync(envFile)) process.loadEnvFile(envFile) // BOT_CONTROL_TOKEN only; paper needs no keys
    const port = process.env.DASHBOARD_PORT ? Number(process.env.DASHBOARD_PORT) : 8787
    const server = new DashboardServer({
      port,
      token: process.env.BOT_CONTROL_TOKEN || null,
      botVersion: 'maker-probe-v3',
      getState: () => engine.dashboardState(),
      onStop: () => engine.requestStop('dashboard STOP'),
      log,
    })
    try {
      const bound = await server.start()
      dash = server
      log(`dashboard stream on http://127.0.0.1:${bound}/bot/stream${process.env.BOT_CONTROL_TOKEN ? '' : ' (STOP button disabled: no BOT_CONTROL_TOKEN in bot/.env)'}`)
    } catch (err) {
      log(`dashboard not started (${String(err)}); the probe runs without it`)
    }
  }

  const wsLog = (tag: string) => ({ debug() {}, info() {}, warn: (o: object, m?: string) => log(`WARN ${tag} ${m ?? ''} ${JSON.stringify(o)}`), error: (o: object, m?: string) => log(`ERROR ${tag} ${m ?? ''} ${JSON.stringify(o)}`) })
  const common = { pingIntervalMs: 20_000, pongTimeoutMs: 10_000, rotateAfterMs: (23 * 60 + 50) * 60_000, backoffBaseMs: 1_000, backoffMaxMs: 30_000 }
  const market = new MexcWsClient({ url: 'wss://wbs-api.mexc.com/ws', channels: engine.channels(), ...common, log: wsLog('market') })
  market.onPush((push) => {
    const sym = push.symbol ?? push.channel.split('@').at(-1) ?? ''
    if (push.body.kind === 'aggreBookTicker') engine.onTop(sym, { bid: push.body.bidPrice.toNumber(), ask: push.body.askPrice.toNumber() })
    else if (push.body.kind === 'aggreDeals') for (const dl of push.body.deals) engine.onDeal(sym, { time: dl.time, price: dl.price.toNumber(), qty: dl.qty.toNumber(), side: dl.side })
  })
  market.onConnState((s, reason) => {
    log(`market ws ${s}${reason ? ` (${reason})` : ''}`)
    engine.setMarketDown(s !== 'live' && s !== 'rotating', `market ws ${s}`)
  })

  let leader: { stop: () => void } | null = null
  let listenKey: string | null = null
  let priv: MexcWsClient | null = null
  const startPrivate = async () => {
    if (!ex) return
    listenKey = await ex.createListenKey()
    priv = new MexcWsClient({ url: `wss://wbs-api.mexc.com/ws?listenKey=${listenKey}`, channels: [PRIVATE_DEALS_CHANNEL], ...common, log: wsLog('private') })
    priv.onPush((push) => {
      if (push.body.kind !== 'privateDeal') return
      const b = push.body
      engine.onOwnFill({
        symbol: push.symbol ?? '',
        orderId: b.orderId,
        clientOrderId: b.clientOrderId,
        ...(b.tradeId ? { tradeId: b.tradeId } : {}),
        side: b.side === 'buy' ? 'BUY' : 'SELL',
        price: b.price.toNumber(),
        qty: b.qty.toNumber(),
        fee: b.fee.toNumber(),
        feeCurrency: b.feeCurrency,
        isMaker: b.isMaker,
        time: b.time,
        source: 'stream',
      })
    })
    priv.onConnState((s, reason) => {
      log(`private ws ${s}${reason ? ` (${reason})` : ''}`)
      engine.setPrivateUp(s === 'live' || s === 'rotating', `private ws ${s}`)
    })
    priv.start()
  }

  let interrupts = 0
  const onSignal = (sig: string) => {
    interrupts++
    if (interrupts > 1) {
      log('second interrupt: exiting immediately — CHECK OPEN ORDERS AND XRP EXPOSURE ON MEXC')
      process.exit(130)
    }
    engine.requestStop(sig)
  }
  process.on('SIGINT', () => onSignal('SIGINT'))
  process.on('SIGTERM', () => onSignal('SIGTERM'))
  // Windows sends SIGHUP when the console window is closed (~10 s before it kills the process).
  process.on('SIGHUP', () => onSignal('SIGHUP'))
  if (existsSync(STOP_FILE)) {
    rmSync(STOP_FILE)
    log(`removed a stale stop file ${STOP_FILE}`)
  }

  const writeSummary = () => writeFileSync(path.join(dir, 'summary.json'), `${JSON.stringify(engine.summary(), null, 2)}\n`)
  log(
    `maker probe v3 ${cfg.live ? 'LIVE' : 'PAPER'}: quotes ${pairs.map((p) => p.symbol).join(', ')}, hedge ${hedge.symbol} (MARKET); ` +
      `$${cfg.orderUsd}/quote, margin ${cfg.marginBps} bps, cancel below ${cfg.cancelEdgeBps} bps; ` +
      `${cfg.targetRoundTrips > 0 ? `until ${cfg.targetRoundTrips} round trips, at most ` : ''}${cfg.durationMs / 3_600_000} h → ${dir}`,
  )
  log(
    cfg.rebalance
      ? `rebalancing ON: ${pairs.map((p) => p.quote).join('/')} < $${cfg.rebalanceLowUsd} -> $${cfg.rebalanceTargetUsd}, USDT < $${cfg.usdtLowUsd} -> $${cfg.usdtTargetUsd} via ${pairs.map((p) => REBALANCE_SYMBOLS[p.quote]).join('/')} (MARKET, <= $${cfg.rebalanceMaxOrderUsd}/order, <= $${cfg.rebalanceMaxTotalUsd}/24 h)`
      : 'rebalancing OFF (--no-rebalance)',
  )
  log(
    `${cfg.feedInterval} prices; quotes ${cfg.marginBps} bps from fair (cancel < ${cfg.cancelEdgeBps}); ` +
      (cfg.guardMoveBps > 0 ? `momentum guard ≥ ${cfg.guardMoveBps} bps in ${cfg.guardWindowMs / 1000} s pulls that side ${cfg.guardPauseMs / 1000} s` : 'momentum guard off'),
  )
  log(
    cfg.leaderGuardBps > 0
      ? `v3.3 early warning: ${LEADER_FEEDS[cfg.leaderFeed].label} ≥ ${cfg.leaderGuardBps} bps in ${cfg.leaderWindowMs} ms pulls that side ${cfg.leaderPauseMs / 1000} s; no quoting without a Binance price fresher than ${cfg.leaderStaleMs / 1000} s`
      : 'Binance early warning off',
  )
  log(cfg.quietHourly ? `hourly quiet window ON: no quotes from ${mmss(cfg.quietStartSec)} to ${mmss(cfg.quietEndSec)} of every hour` : 'hourly quiet window off')
  log(cfg.minMarketSpreadBps > 0 ? `spread rule (v3.1): a pair is quoted only while its market spread is ≥ ${cfg.minMarketSpreadBps} bps` : 'spread rule off (--min-spread-bps 0)')
  log(`clock offset vs MEXC ${serverOffsetMs.toFixed(0)} ms (rtt ${rttMs.toFixed(0)} ms)`)
  log(`to stop cleanly: create ${STOP_FILE} (or press Ctrl+C once when run with plain node)`)
  try {
    await engine.start()
    if (engine.stopping) throw new Error(engine.stopReason)
    await startPrivate()
    market.start()
    if (cfg.leaderGuardBps > 0) {
      type BT = { b?: string; a?: string }
      leader = jsonFeed(
        cfg.leaderFeed,
        LEADER_FEEDS[cfg.leaderFeed].url,
        () => {},
        (m) => engine.onLeaderTop({ bid: Number((m as BT).b), ask: Number((m as BT).a) }),
        log,
        undefined,
        () => engine.onLeaderDisconnected(),
      )
    }
    let lastSummary = Date.now()
    let lastClockSync = Date.now()
    let lastKeepAlive = Date.now()
    while (!engine.stopping) {
      await new Promise((r) => setTimeout(r, 1_000))
      if (existsSync(STOP_FILE)) {
        rmSync(STOP_FILE)
        engine.requestStop('stop file')
        break
      }
      await engine.tick()
      if (Date.now() - lastSummary >= cfg.statusEveryMs) {
        lastSummary = Date.now()
        writeSummary()
      }
      if (ex && listenKey && Date.now() - lastKeepAlive >= LISTEN_KEY_KEEPALIVE_MS) {
        lastKeepAlive = Date.now()
        await ex.keepAliveListenKey(listenKey).catch(async (err: unknown) => {
          log(`listenKey keepalive failed (${String(err)}); recreating the private stream`)
          ;(priv as MexcWsClient | null)?.stop()
          await startPrivate().catch((e: unknown) => log(`private stream restart failed: ${String(e)}`))
        })
      }
      if (engine.consumeResyncRequest() || Date.now() - lastClockSync >= CLOCK_RESYNC_MS) {
        lastClockSync = Date.now()
        try {
          const m = await sampleServerOffset(fetch)
          const prev = signed?.timeOffsetMs ?? serverOffsetMs
          if (m.rttMs > CLOCK_MAX_RTT_MS) {
            log(`clock re-sync skipped: network slow (best rtt ${m.rttMs.toFixed(0)} ms > ${CLOCK_MAX_RTT_MS}); keeping offset ${prev.toFixed(0)} ms`)
          } else {
            signed?.setTimeOffset(m.offsetMs)
            engine.setServerOffset(m.offsetMs)
            if (Math.abs(m.offsetMs - prev) >= 50) log(`clock re-sync: offset ${prev.toFixed(0)} → ${m.offsetMs.toFixed(0)} ms (rtt ${m.rttMs.toFixed(0)} ms)`)
          }
        } catch (err) {
          log(`clock re-sync failed (will retry): ${String(err)}`)
        }
      }
    }
  } catch (err) {
    engine.requestStop(`error: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await engine.shutdown()
    clearInterval(warm)
    leader?.stop()
    market.stop()
    ;(priv as MexcWsClient | null)?.stop()
    if (ex && listenKey) await ex.closeListenKey(listenKey).catch(() => {})
    writeSummary()
    log(engine.statusLine())
    log(`VERDICT: ${engine.summary().verdict}`)
    process.stdout.write(`[maker-probe-v3] ${JSON.stringify(engine.summary())}\n`)
    await dash?.stop()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`maker-probe-v3 failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
