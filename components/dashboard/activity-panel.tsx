'use client'

import { useState } from 'react'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { FillsTable } from './fills-table'
import { OrdersTable } from './orders-table'
import { RoundTripsTable } from './round-trips-table'
import { Panel } from './ui'

type Tab = 'roundTrips' | 'fills' | 'orders'

/** Bottom-left panel: round-trip results, the raw fills, or every order action — plus how busy the quoting has been. */
export function ActivityPanel({ className }: { className?: string }) {
  const [tab, setTab] = useState<Tab>('roundTrips')
  const roundTrips = useBot((s) => s.roundTrips.length)
  const fills = useBot((s) => s.fills.length)
  const orders = useBot((s) => s.orders.length)
  const placements = useBot((s) => s.probe?.totals.placements)
  const cancels = useBot((s) => s.probe?.totals.cancels)
  const tabs: { id: Tab; label: string }[] = [
    { id: 'roundTrips', label: `Round trips (${roundTrips})` },
    { id: 'fills', label: `Fills (${fills})` },
    { id: 'orders', label: `Orders (${orders})` },
  ]
  return (
    <Panel
      title="Activity"
      className={className}
      action={
        <div className="flex items-center gap-3">
          {placements !== undefined && (
            <span className="font-mono text-[11px] text-[#7d8590]" title="Quotes the bot has placed and cancelled this run (it re-quotes whenever fair value moves)">
              quotes placed <span className="tabular-nums text-[#e6edf3]">{placements}</span> · cancelled <span className="tabular-nums text-[#e6edf3]">{cancels ?? '—'}</span>
            </span>
          )}
          <div role="tablist" aria-label="Activity view" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn('rounded px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125', tab === t.id ? 'bg-[#21262d] text-[#e6edf3]' : 'text-[#7d8590] hover:text-[#e6edf3]')}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Each table scrolls inside itself, so its header (and the Orders filters) stay in view. */}
      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
        {tab === 'roundTrips' ? <RoundTripsTable /> : tab === 'fills' ? <FillsTable /> : <OrdersTable />}
      </div>
    </Panel>
  )
}
