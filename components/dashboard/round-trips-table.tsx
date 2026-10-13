'use client'

import type { RoundTripEvent } from '@xrp/shared'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { DataTable, type Column } from './data-table'
import { clock, fmt, num, signed, tone } from './ui'

const COLUMNS: Column<RoundTripEvent>[] = [
  { key: 'ts', header: 'Time', sort: (r) => r.ts, cell: (r) => <span className="text-[#7d8590]">{clock(r.ts)}</span> },
  { key: 'symbol', header: 'Pair', sort: (r) => r.symbol, cell: (r) => <span className="text-[#e6edf3]">{r.symbol}</span> },
  {
    key: 'regime',
    header: 'Mode',
    title: 'Was the filled quote a calm (tight) or normal (wide) one?',
    sort: (r) => r.regime ?? null,
    cell: (r) => (r.regime ? <span className={r.regime === 'calm' ? 'text-[#26a69a]' : 'text-[#7d8590]'}>{r.regime}</span> : <span className="text-[#7d8590]">—</span>),
  },
  { key: 'side', header: 'Side', sort: (r) => r.side, cell: (r) => <span className={cn('font-bold', r.side === 'BUY' ? 'text-[#26a69a]' : 'text-[#ef5350]')}>{r.side}</span> },
  { key: 'usd', header: 'Size $', sort: (r) => num(r.usd), cell: (r) => <span className="tabular-nums text-[#e6edf3]">{fmt(r.usd, 2)}</span> },
  {
    key: 'edge',
    header: 'Edge at fill',
    title: 'How far from fair value we were filled, in our favour (bps)',
    sort: (r) => num(r.edgeAtFillBps),
    cell: (r) => (
      <span className="tabular-nums" style={{ color: tone(r.edgeAtFillBps) }}>
        {signed(r.edgeAtFillBps, 2)}
      </span>
    ),
  },
  { key: 'slip', header: 'Hedge slip', title: 'Price moved against us before the hedge filled (bps)', sort: (r) => num(r.hedgeSlippageBps), cell: (r) => <span className="tabular-nums text-[#e6edf3]">{fmt(r.hedgeSlippageBps, 2)}</span> },
  { key: 'delay', header: 'Hedge ms', sort: (r) => r.hedgeDelayMs, cell: (r) => <span className="tabular-nums text-[#e6edf3]">{r.hedgeDelayMs}</span> },
  {
    key: 'pnl',
    header: 'P&L',
    sort: (r) => num(r.pnlBps),
    cell: (r) => (
      <span className="font-bold tabular-nums" style={{ color: tone(r.pnlBps) }}>
        {signed(r.pnlBps, 2, ' bps')}
        <span className="ml-1 font-normal text-[#7d8590]">(${(num(r.pnlUsd) ?? 0).toFixed(4)})</span>
      </span>
    ),
  },
  {
    key: 'race',
    header: 'Race',
    title: 'Filled while our cancel was already on its way',
    sort: (r) => (r.raceLost ? 1 : 0),
    cell: (r) => (r.raceLost ? <span className="rounded-full bg-[#d29922]/20 px-2 py-0.5 text-[10px] font-semibold text-[#d29922]">race lost</span> : null),
  },
]

/** Completed round trips: a quote fill plus the hedge that flattened it, with the result. */
export function RoundTripsTable() {
  const roundTrips = useBot((s) => s.roundTrips)
  return <DataTable rows={roundTrips} columns={COLUMNS} rowKey={(r, i) => `${r.ts}-${r.symbol}-${i}`} initialSort={{ key: 'ts', dir: 'desc' }} empty="No round trips yet." />
}
