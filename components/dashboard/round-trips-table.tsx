'use client'

import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { clock, fmt, num, Panel, signed, tone } from './ui'

const HEADERS = ['Time', 'Pair', 'Side', 'Size $', 'Edge at fill', 'Hedge slip', 'Hedge ms', 'P&L', '']

export function RoundTripsTable({ className }: { className?: string }) {
  const roundTrips = useBot((s) => s.roundTrips)
  const rows = [...roundTrips].reverse().slice(0, 100)
  return (
    <Panel title={`Round trips (${roundTrips.length})`} className={className}>
      <div className="min-h-0 flex-1 overflow-auto">
        {rows.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#7d8590]">No round trips yet.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#161b22]">
              <tr className="border-b border-[#21262d] text-[10px] uppercase tracking-wide text-[#7d8590]">
                {HEADERS.map((h, i) => (
                  <th key={i} scope="col" className="px-2 py-1.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="font-mono">
              {rows.map((r, i) => (
                <tr key={`${r.ts}-${i}`} className="border-b border-[#21262d] last:border-b-0 hover:bg-[#21262d]/40">
                  <td className="px-2 py-1.5 text-[#7d8590]">{clock(r.ts)}</td>
                  <td className="px-2 py-1.5 text-[#e6edf3]">{r.symbol}</td>
                  <td className={cn('px-2 py-1.5 font-bold', r.side === 'BUY' ? 'text-[#26a69a]' : 'text-[#ef5350]')}>{r.side}</td>
                  <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{fmt(r.usd, 2)}</td>
                  <td className="px-2 py-1.5 tabular-nums" style={{ color: tone(r.edgeAtFillBps) }}>
                    {signed(r.edgeAtFillBps, 2)}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{fmt(r.hedgeSlippageBps, 2)}</td>
                  <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{r.hedgeDelayMs}</td>
                  <td className="px-2 py-1.5 tabular-nums font-bold" style={{ color: tone(r.pnlBps) }}>
                    {signed(r.pnlBps, 2, ' bps')}
                    <span className="ml-1 font-normal text-[#7d8590]">(${(num(r.pnlUsd) ?? 0).toFixed(4)})</span>
                  </td>
                  <td className="px-2 py-1.5">
                    {r.raceLost && <span className="rounded-full bg-[#d29922]/20 px-2 py-0.5 text-[10px] font-semibold text-[#d29922]">race lost</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Panel>
  )
}
