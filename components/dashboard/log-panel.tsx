'use client'

import { useBot } from '@/lib/bot-store'
import { clock, COLORS, Panel } from './ui'

const LEVEL_COLOR = { info: COLORS.muted, warn: COLORS.yellow, error: COLORS.red } as const

export function LogPanel({ className }: { className?: string }) {
  const logs = useBot((s) => s.logs)
  // Status lines repeat every minute and are already shown in the panels.
  const rows = logs.filter((l) => !l.msg.startsWith('STATUS ')).slice(-150).reverse()
  return (
    <Panel title="Bot log" className={className}>
      <ol className="min-h-0 flex-1 overflow-auto font-mono text-[11px] leading-relaxed" aria-live="polite">
        {rows.length === 0 && <li className="py-6 text-center text-[#7d8590]">No log lines yet.</li>}
        {rows.map((l, i) => (
          <li key={`${l.ts}-${i}`} className="border-b border-[#21262d]/60 py-0.5">
            <span className="text-[#7d8590]">{clock(l.ts)} </span>
            <span style={{ color: l.level === 'info' ? COLORS.text : LEVEL_COLOR[l.level] }}>{l.msg}</span>
          </li>
        ))}
      </ol>
    </Panel>
  )
}
