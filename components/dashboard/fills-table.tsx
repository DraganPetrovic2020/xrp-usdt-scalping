'use client'

import type { OwnFillEvent } from '@xrp/shared'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { DataTable, type Column } from './data-table'
import { clock, num } from './ui'

const value = (f: OwnFillEvent) => (num(f.price) ?? 0) * (num(f.qty) ?? 0)

const COLUMNS: Column<OwnFillEvent>[] = [
  { key: 'ts', header: 'Time', sort: (f) => f.ts, cell: (f) => <span className="text-[#7d8590]">{clock(f.ts)}</span> },
  {
    key: 'kind',
    header: 'Type',
    sort: (f) => f.kind,
    cell: (f) => (
      <span
        className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', f.kind === 'quote' ? 'bg-[#58a6ff]/15 text-[#58a6ff]' : 'bg-[#7d8590]/15 text-[#7d8590]')}
        title={f.kind === 'quote' ? 'Someone traded with one of our resting quotes (maker)' : 'Our market order on the liquid pair that flattens the quote fill (taker)'}
      >
        {f.kind === 'quote' ? 'QUOTE FILL' : 'HEDGE'}
      </span>
    ),
  },
  { key: 'symbol', header: 'Pair', sort: (f) => f.symbol, cell: (f) => <span className="text-[#e6edf3]">{f.symbol}</span> },
  { key: 'side', header: 'Side', sort: (f) => f.side, cell: (f) => <span className={cn('font-bold', f.side === 'BUY' ? 'text-[#26a69a]' : 'text-[#ef5350]')}>{f.side}</span> },
  { key: 'price', header: 'Price', sort: (f) => num(f.price), cell: (f) => <span className="tabular-nums text-[#e6edf3]">{(num(f.price) ?? 0).toFixed(4)}</span> },
  { key: 'qty', header: 'Qty (XRP)', sort: (f) => num(f.qty), cell: (f) => <span className="tabular-nums text-[#e6edf3]">{f.qty}</span> },
  {
    key: 'value',
    header: 'Value',
    sort: value,
    cell: (f) => (
      <span className="tabular-nums text-[#e6edf3]">
        {value(f).toFixed(2)} <span className="text-[#7d8590]">{f.symbol.replace(/^XRP/, '')}</span>
      </span>
    ),
  },
]

/** Every actual trade of the run: our quote fills on the thin pairs and the hedges on the liquid pair. */
export function FillsTable() {
  const fills = useBot((s) => s.fills)
  return (
    <DataTable
      rows={fills}
      columns={COLUMNS}
      rowKey={(f, i) => `${f.ts}-${f.kind}-${i}`}
      initialSort={{ key: 'ts', dir: 'desc' }}
      empty="No fills yet. Our quotes are resting until someone trades with them."
    />
  )
}
