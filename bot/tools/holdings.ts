/**
 * Holdings (TOOL): what the MEXC account holds (free, locked in open orders, total, ≈ USD) for the dashboard.
 *
 * Read-only: the signed GET /api/v3/account and the public book tickers of XRPUSDT, USD1USDT and USDCUSDT (USDT is
 * counted as $1). The bot service reads it every few seconds, with or without a run; it never places anything.
 */
import type { Holding, HoldingsEvent } from '@xrp/shared'
import { ds, dsN } from './dashboard-server.js'
import { publicGet, type SignedClient } from './maker-probe.js'

export const HOLDING_ASSETS = ['XRP', 'USDT', 'USD1', 'USDC'] as const

/** The USDT pair that prices each asset (USDT itself is $1). */
const PRICE_PAIRS: Record<string, string> = { XRP: 'XRPUSDT', USD1: 'USD1USDT', USDC: 'USDCUSDT' }

export interface AccountRead {
  ts: number
  balances: Record<string, { free: number; locked: number }>
  /** USD per unit (null = no price). */
  prices: Record<string, number | null>
}

/** One reading: the account and the prices, in parallel. */
export function accountReader(signed: SignedClient, fetchFn: typeof fetch = fetch, now: () => number = Date.now): () => Promise<AccountRead> {
  return async () => {
    const price = async (asset: string): Promise<[string, number | null]> => {
      const symbol = PRICE_PAIRS[asset]
      if (!symbol) return [asset, 1]
      try {
        const b = await publicGet<{ bidPrice: string; askPrice: string }>(fetchFn, `/api/v3/ticker/bookTicker?symbol=${symbol}`)
        const mid = (Number(b.bidPrice) + Number(b.askPrice)) / 2
        return [asset, Number.isFinite(mid) && mid > 0 ? mid : null]
      } catch {
        return [asset, null]
      }
    }
    const [acc, prices] = await Promise.all([
      signed.request<{ balances: { asset: string; free: string; locked: string }[] }>('GET', '/api/v3/account'),
      Promise.all(HOLDING_ASSETS.map(price)),
    ])
    const balances: AccountRead['balances'] = {}
    for (const b of acc.balances) balances[b.asset] = { free: Number(b.free) || 0, locked: Number(b.locked) || 0 }
    return { ts: now(), balances, prices: Object.fromEntries(prices) }
  }
}

const COIN_DECIMALS = 6

/** The dashboard event: the latest reading against the baseline (the reading at the latest run's start). */
export function toHoldingsEvent(cur: AccountRead | null, start: AccountRead | null, error: string | null): HoldingsEvent {
  if (!cur) return { type: 'holdings', ts: 0, assets: [], totalUsd: null, changeUsd: null, since: null, error }
  const total = (r: AccountRead, a: string) => (r.balances[a]?.free ?? 0) + (r.balances[a]?.locked ?? 0)
  let totalUsd: number | null = 0
  let changeUsd: number | null = start ? 0 : null
  const assets: Holding[] = HOLDING_ASSETS.map((a) => {
    const b = cur.balances[a] ?? { free: 0, locked: 0 }
    const t = total(cur, a)
    const p = cur.prices[a] ?? null
    const change = start ? t - total(start, a) : null
    if (p === null) {
      totalUsd = null
      changeUsd = null
    } else {
      if (totalUsd !== null) totalUsd += t * p
      if (changeUsd !== null && change !== null) changeUsd += change * p
    }
    return { asset: a, free: ds(b.free, COIN_DECIMALS), locked: ds(b.locked, COIN_DECIMALS), total: ds(t, COIN_DECIMALS), usd: p === null ? null : ds(t * p, 4), change: dsN(change, COIN_DECIMALS) }
  })
  return { type: 'holdings', ts: Math.round(cur.ts), assets, totalUsd: dsN(totalUsd, 4), changeUsd: dsN(changeUsd, 4), since: start ? Math.round(start.ts) : null, error }
}
