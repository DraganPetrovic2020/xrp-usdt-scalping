'use client'

import { useEffect, useState } from 'react'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { COLORS, fmt, num, Panel, signed } from './ui'

/** Readings older than this are shown as stale. */
const STALE_MS = 15_000

const coinDecimals = (asset: string) => (asset === 'XRP' ? 4 : 2)
const timeUtc = (ts: number) => new Date(ts).toISOString().slice(11, 16)

/** What the MEXC account holds: free, locked in the bot's open orders, total, ≈ USD, and the change since the run started. */
export function HoldingsPanel({ className }: { className?: string }) {
  const h = useBot((s) => s.holdings)
  const service = useBot((s) => s.service)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(t)
  }, [])

  if (!h || h.ts === 0) {
    return (
      <Panel title="Holdings" className={className}>
        <p className={cn('py-3 text-center text-xs', h?.error ? 'text-[#ef5350]' : 'text-[#7d8590]')}>{h?.error ?? 'Waiting for the bot service…'}</p>
      </Panel>
    )
  }

  const age = Math.max(0, now - h.ts)
  const stale = age > STALE_MS
  const changeColor = (s: string | null) => {
    const v = num(s)
    return v === null || Math.abs(v) < 1e-9 ? COLORS.text : v > 0 ? COLORS.green : COLORS.red
  }
  const paperRun = service?.run?.mode === 'paper'
  return (
    <Panel
      title="Holdings"
      className={className}
      action={
        <span className="text-[10px] tabular-nums" style={{ color: stale || h.error ? COLORS.yellow : COLORS.muted }}>
          read {Math.round(age / 1000)} s ago
        </span>
      }
    >
      <table className="w-full font-mono text-[11px] tabular-nums">
        <thead>
          <tr className="text-[10px] text-[#7d8590]">
            <th className="pb-1 text-left font-normal">Asset</th>
            <th className="pb-1 text-right font-normal">Free</th>
            <th className="pb-1 text-right font-normal" title="Locked in the bot's open orders">
              Orders
            </th>
            <th className="pb-1 text-right font-normal">Total</th>
            <th className="pb-1 text-right font-normal">≈ $</th>
            <th className="pb-1 text-right font-normal" title="Total now minus total when the run started">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {h.assets.map((a) => {
            const d = coinDecimals(a.asset)
            return (
              <tr key={a.asset} className="border-t border-[#21262d]">
                <td className="py-1 text-[#7d8590]">{a.asset}</td>
                <td className="py-1 text-right">{fmt(a.free, d)}</td>
                <td className="py-1 text-right" style={{ color: (num(a.locked) ?? 0) > 0 ? COLORS.blue : COLORS.muted }}>
                  {fmt(a.locked, d)}
                </td>
                <td className="py-1 text-right">{fmt(a.total, d)}</td>
                <td className="py-1 text-right">{fmt(a.usd, 2)}</td>
                <td className="py-1 text-right" style={{ color: changeColor(a.change) }}>
                  {a.change === null ? '—' : signed(a.change, 4)}
                </td>
              </tr>
            )
          })}
          <tr className="border-t border-[#30363d] font-semibold">
            <td className="py-1">Total</td>
            <td colSpan={3} />
            <td className="py-1 text-right">{fmt(h.totalUsd, 2)}</td>
            <td className="py-1 text-right" style={{ color: changeColor(h.changeUsd) }} title="Coins gained or lost, valued at current prices">
              {h.changeUsd === null ? '—' : `${signed(h.changeUsd, 4)}`}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mt-1.5 text-[10px] leading-snug text-[#7d8590]">
        {h.since === null ? 'Change: shown from the next run start.' : `Change since the run started at ${timeUtc(h.since)} UTC, in coins; the $ total values them at current prices (XRP price moves left out).`}
        {paperRun && ' Paper run: the bot does not trade this account.'}
      </p>
      {h.error && <p className="mt-1 text-[10px] text-[#d29922]">{h.error} — showing the last good reading.</p>}
    </Panel>
  )
}
