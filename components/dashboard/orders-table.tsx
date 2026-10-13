'use client'

import { useState } from 'react'
import type { ProbeOrderEvent } from '@xrp/shared'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { clock } from './ui'

const ACTION_STYLE: Record<ProbeOrderEvent['action'], string> = {
  placed: 'bg-[#58a6ff]/15 text-[#58a6ff]',
  filled: 'bg-[#26a69a]/20 text-[#26a69a]',
  cancelled: 'bg-[#7d8590]/15 text-[#7d8590]',
  closed: 'bg-[#7d8590]/15 text-[#7d8590]',
  rejected: 'bg-[#d29922]/20 text-[#d29922]',
  failed: 'bg-[#ef5350]/20 text-[#ef5350]',
}

const KINDS = [
  { id: 'all', label: 'All' },
  { id: 'quote', label: 'Quotes' },
  { id: 'hedge', label: 'Hedges' },
  { id: 'rebalance', label: 'Rebalances' },
] as const
type KindFilter = (typeof KINDS)[number]['id']

const HEADERS = ['Time', 'Action', 'Kind', 'Pair', 'Side', 'Type', 'Price', 'Qty', 'Reason']

/** Every order action of the run, newest first, with filters (cancels are most of the traffic). */
export function OrdersTable() {
  const orders = useBot((s) => s.orders)
  const [kind, setKind] = useState<KindFilter>('all')
  const [hideCancels, setHideCancels] = useState(false)
  const rows = orders
    .filter((o) => (kind === 'all' || o.kind === kind) && !(hideCancels && (o.action === 'cancelled' || o.action === 'closed')))
    .slice(-300)
    .reverse()
  const chip = 'rounded px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125'
  return (
    <div className="flex min-h-0 flex-col">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-[#161b22] pb-1.5">
        <div role="group" aria-label="Order kind" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
          {KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)} className={cn(chip, kind === k.id ? 'bg-[#21262d] text-[#e6edf3]' : 'text-[#7d8590]')}>
              {k.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#7d8590]">
          <input type="checkbox" checked={hideCancels} onChange={(e) => setHideCancels(e.target.checked)} className="accent-[#58a6ff]" />
          hide cancels
        </label>
      </div>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-[#7d8590]">
          {orders.length ? 'No orders match the filter.' : 'No order activity yet (a run started before this update does not report it).'}
        </p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[#21262d] text-[10px] uppercase tracking-wide text-[#7d8590]">
              {HEADERS.map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono">
            {rows.map((o, i) => (
              <tr key={`${o.ts}-${o.clientOrderId}-${o.action}-${i}`} className="border-b border-[#21262d] last:border-b-0 hover:bg-[#21262d]/40">
                <td className="px-2 py-1.5 text-[#7d8590]">{clock(o.ts)}</td>
                <td className="px-2 py-1.5">
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase', ACTION_STYLE[o.action])}>{o.action}</span>
                </td>
                <td className="px-2 py-1.5 text-[#7d8590]">{o.kind}</td>
                <td className="px-2 py-1.5 text-[#e6edf3]">{o.symbol}</td>
                <td className={cn('px-2 py-1.5 font-bold', o.side === 'BUY' ? 'text-[#26a69a]' : 'text-[#ef5350]')}>{o.side}</td>
                <td className="px-2 py-1.5 text-[#7d8590]">{o.orderType === 'LIMIT_MAKER' ? 'post-only' : 'market'}</td>
                <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{o.price ?? '—'}</td>
                <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{o.qty}</td>
                <td className="max-w-80 truncate px-2 py-1.5 text-[#7d8590]" title={o.reason ?? undefined}>
                  {o.reason ?? ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
