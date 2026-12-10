'use client'

import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { COLORS, num, signed, tone } from './ui'

function Stat({ label, value, color, sub }: { label: string; value: string; color?: string; sub?: string }) {
  return (
    <div className="flex min-h-0 items-center justify-between gap-2 rounded-lg border border-[#21262d] bg-[#161b22] px-3 py-1.5">
      <span className="text-[10px] uppercase tracking-wide text-[#7d8590]">{label}</span>
      <span className="font-mono text-sm font-bold tabular-nums" style={{ color: color ?? COLORS.text }}>
        {value}
        {sub && <span className="ml-1 text-xs font-medium text-[#7d8590]">{sub}</span>}
      </span>
    </div>
  )
}

export function StatsBar({ className }: { className?: string }) {
  const probe = useBot((s) => s.probe)
  const t = probe?.totals
  const racePct = t && t.roundTrips ? Math.round((t.raceLost / t.roundTrips) * 100) : null
  const verdict = probe?.verdict ?? ''
  const verdictColor = verdict.startsWith('CONTINUE') ? COLORS.green : verdict.startsWith('KILL') || verdict.includes('KILL') ? COLORS.red : COLORS.muted
  return (
    <section aria-label="Run statistics" className={cn('flex min-h-0 flex-col gap-2', className)}>
      <Stat label="P&L" value={t ? `${(num(t.realizedUsd) ?? 0) >= 0 ? '+' : '-'}$${Math.abs(num(t.realizedUsd) ?? 0).toFixed(4)}` : '—'} color={t ? tone(t.realizedUsd) : undefined} />
      <Stat label="Mean / round trip" value={t ? signed(t.meanPnlBps, 2, ' bps') : '—'} color={t ? tone(t.meanPnlBps) : undefined} />
      <Stat label="Edge at fill" value={t ? signed(t.meanEdgeAtFillBps, 2, ' bps') : '—'} />
      <Stat label="Race lost" value={racePct === null ? '—' : `${racePct}%`} sub={t ? `${t.raceLost}/${t.roundTrips}` : undefined} color={racePct !== null && racePct > 50 ? COLORS.red : COLORS.text} />
      <p className="rounded-lg border border-[#21262d] bg-[#161b22] px-3 py-2 font-mono text-[11px] leading-snug" style={{ color: verdictColor }}>
        <span className="mr-1 text-[10px] uppercase tracking-wide text-[#7d8590]">Verdict</span>
        {verdict || '—'}
      </p>
    </section>
  )
}
