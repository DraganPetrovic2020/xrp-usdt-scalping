'use client'

import { useState } from 'react'
import type { ProbeOrderEvent } from '@xrp/shared'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { DataTable, type Column } from './data-table'
import { clock, num } from './ui'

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

const COLUMNS: Column<ProbeOrderEvent>[] = [
  { key: 'ts', header: 'Time', sort: (o) => o.ts, cell: (o) => <span className="text-[#7d8590]">{clock(o.ts)}</span> },
  { key: 'action', header: 'Action', sort: (o) => o.action, cell: (o) => <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase', ACTION_STYLE[o.action])}>{o.action}</span> },
  { key: 'kind', header: 'Kind', sort: (o) => o.kind, cell: (o) => <span className="text-[#7d8590]">{o.kind}</span> },
  { key: 'symbol', header: 'Pair', sort: (o) => o.symbol, cell: (o) => <span className="text-[#e6edf3]">{o.symbol}</span> },
  { key: 'side', header: 'Side', sort: (o) => o.side, cell: (o) => <span className={cn('font-bold', o.side === 'BUY' ? 'text-[#26a69a]' : 'text-[#ef5350]')}>{o.side}</span> },
  { key: 'type', header: 'Type', sort: (o) => o.orderType, cell: (o) => <span className="text-[#7d8590]">{o.orderType === 'LIMIT_MAKER' ? 'post-only' : 'market'}</span> },
  { key: 'price', header: 'Price', sort: (o) => num(o.price), cell: (o) => <span className="tabular-nums text-[#e6edf3]">{o.price ?? '—'}</span> },
  { key: 'qty', header: 'Qty', sort: (o) => num(o.qty), cell: (o) => <span className="tabular-nums text-[#e6edf3]">{o.qty}</span> },
  {
    key: 'reason',
    header: 'Reason',
    sort: (o) => o.reason,
    className: 'max-w-80 truncate',
    cell: (o) => (
      <span className="text-[#7d8590]" title={o.reason ?? undefined}>
        {o.reason ?? ''}
      </span>
    ),
  },
]

/** Every order action of the run, with filters (cancels are most of the traffic) and sortable columns. */
export function OrdersTable() {
  const orders = useBot((s) => s.orders)
  const [kind, setKind] = useState<KindFilter>('all')
  const [hideCancels, setHideCancels] = useState(false)
  const rows = orders.filter((o) => (kind === 'all' || o.kind === kind) && !(hideCancels && (o.action === 'cancelled' || o.action === 'closed')))
  const chip = 'rounded px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125'
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 pb-1.5">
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
      <DataTable
        rows={rows}
        columns={COLUMNS}
        rowKey={(o, i) => `${o.ts}-${o.clientOrderId}-${o.action}-${i}`}
        initialSort={{ key: 'ts', dir: 'desc' }}
        empty={orders.length ? 'No orders match the filter.' : 'No order activity yet (a run started before this update does not report it).'}
      />
    </div>
  )
}
