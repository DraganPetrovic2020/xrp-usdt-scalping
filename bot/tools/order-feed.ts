/**
 * Turns maker-probe-v3's internal events (the ones also written to events.ndjson) into one `probeOrder` dashboard
 * event per order action (TOOL — plain numbers in, DecimalString out).
 *
 *   place / paperPlace  → quote  placed     (reason: edge vs fair at placement)
 *   closed              → quote  cancelled  (reason: why) — or `closed` when it vanished from the exchange;
 *                                            skipped for quotes already reported as filled
 *   placeRejected       → quote  rejected   (reason: the exchange's error)
 *   quoteFill           → quote  filled     (reason: "race lost" when the fill beat our cancel)
 *   hedgeSend / hedgeFill / hedgeFailed → hedge placed / filled / failed
 *   rebalance / rebalanceFailed         → rebalance placed / failed
 */
import type { ProbeOrderEvent } from '@xrp/shared'

type Side = 'BUY' | 'SELL'
type Raw = Record<string, unknown>

/** Plain decimal string with trailing zeros removed (numbers from the engine; strings pass through). */
export function dec(x: unknown): string {
  if (typeof x === 'string') return x
  const n = typeof x === 'number' ? x : Number.NaN
  if (!Number.isFinite(n)) return '0'
  const s = n.toFixed(8).replace(/\.?0+$/, '')
  return s === '-0' || s === '' ? '0' : s
}

const str = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const side = (x: unknown): Side => (x === 'SELL' ? 'SELL' : 'BUY')
const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

const MAX_TRACKED = 5_000

export class OrderFeed {
  /** clientOrderId → what was placed (cancel events only carry the id). */
  private readonly quotes = new Map<string, { symbol: string; side: Side; price: string; qty: string }>()
  private readonly cidByOrderId = new Map<string, string>()
  private readonly filled = new Set<string>()
  private readonly hedges = new Map<string, { side: Side; qty: string }>()

  constructor(private readonly hedgeSymbol: string) {}

  /** Zero or more order events for one engine event. */
  fromEvent(e: Raw, ts: number): ProbeOrderEvent[] {
    const base = { type: 'probeOrder' as const, ts: Math.round(ts) }
    switch (e.type) {
      case 'place':
      case 'paperPlace': {
        const cid = str(e.clientOrderId)
        const symbol = str(e.symbol)
        if (!cid || !symbol) return []
        const q = { symbol, side: side(e.side), price: dec(e.price), qty: dec(e.quantity) }
        this.remember(this.quotes, cid, q)
        const oid = str(e.orderId)
        if (oid) this.remember(this.cidByOrderId, oid, cid)
        const edge = typeof e.edgeBps === 'number' ? `edge ${e.edgeBps.toFixed(2)} bps from fair` : null
        return [{ ...base, action: 'placed', kind: 'quote', orderType: 'LIMIT_MAKER', ...q, reason: edge, clientOrderId: cid }]
      }
      case 'closed': {
        const cid = str(e.clientOrderId)
        const reason = str(e.reason)
        if (!cid || reason === 'paper fill' || this.filled.has(cid)) return []
        const q = this.quotes.get(cid)
        if (!q) return []
        const gone = reason === 'exchange'
        return [{ ...base, action: gone ? 'closed' : 'cancelled', kind: 'quote', orderType: 'LIMIT_MAKER', ...q, reason: gone ? 'no longer open on the exchange' : reason, clientOrderId: cid }]
      }
      case 'placeRejected': {
        const cid = str(e.clientOrderId) ?? '?'
        return [{ ...base, action: 'rejected', kind: 'quote', orderType: 'LIMIT_MAKER', symbol: str(e.symbol) ?? '?', side: side(e.side), price: dec(e.price), qty: dec(e.quantity), reason: clip(String(e.error ?? 'rejected')), clientOrderId: cid }]
      }
      case 'quoteFill': {
        const cid = str(e.clientOrderId) ?? this.cidByOrderId.get(String(e.orderId)) ?? String(e.orderId ?? '?')
        this.remember(this.filled, cid)
        return [{ ...base, action: 'filled', kind: 'quote', orderType: 'LIMIT_MAKER', symbol: str(e.symbol) ?? '?', side: side(e.side), price: dec(e.price), qty: dec(e.qty), reason: e.raceLost === true ? 'race lost: filled while our cancel was on its way' : null, clientOrderId: cid }]
      }
      case 'hedgeSend': {
        const cid = str(e.clientOrderId) ?? '?'
        const h = { side: side(e.side), qty: dec(e.qty) }
        this.remember(this.hedges, cid, h)
        return [{ ...base, action: 'placed', kind: 'hedge', orderType: 'MARKET', symbol: this.hedgeSymbol, ...h, price: null, reason: 'flatten XRP exposure', clientOrderId: cid }]
      }
      case 'hedgeFill':
        return [{ ...base, action: 'filled', kind: 'hedge', orderType: 'MARKET', symbol: this.hedgeSymbol, side: side(e.side), price: dec(e.price), qty: dec(e.qty), reason: null, clientOrderId: str(e.clientOrderId) ?? String(e.orderId ?? '?') }]
      case 'hedgeFailed': {
        const cid = str(e.clientOrderId) ?? '?'
        const h = this.hedges.get(cid) ?? { side: 'BUY' as Side, qty: '0' }
        return [{ ...base, action: 'failed', kind: 'hedge', orderType: 'MARKET', symbol: this.hedgeSymbol, ...h, price: null, reason: clip(String(e.why ?? 'failed')), clientOrderId: cid }]
      }
      case 'rebalance':
      case 'rebalanceFailed': {
        const failed = e.type === 'rebalanceFailed'
        const route = `${String(e.from ?? '?')} → ${String(e.to ?? '?')}`
        return [
          {
            ...base,
            action: failed ? 'failed' : 'placed',
            kind: 'rebalance',
            orderType: 'MARKET',
            symbol: str(e.symbol) ?? '?',
            side: side(e.side),
            price: null,
            qty: dec(e.qty),
            reason: failed ? clip(`${route}: ${String(e.error ?? 'failed')}`) : route,
            clientOrderId: str(e.clientOrderId) ?? '?',
          },
        ]
      }
      default:
        return []
    }
  }

  private remember<K, V>(m: Map<K, V> | Set<K>, k: K, v?: V): void {
    if (m instanceof Map) m.set(k, v as V)
    else m.add(k)
    if (m.size > MAX_TRACKED) {
      const first = m.keys().next().value as K
      m.delete(first)
    }
  }
}
