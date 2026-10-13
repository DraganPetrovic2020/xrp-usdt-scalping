'use client'

import { useEffect, useRef, useState } from 'react'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { COLORS, Panel } from './ui'

const WINDOWS = [
  { label: '5m', ms: 5 * 60_000 },
  { label: '15m', ms: 15 * 60_000 },
  { label: '30m', ms: 30 * 60_000 },
  { label: '1h', ms: 60 * 60_000 },
] as const

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width: Math.floor(width), height: Math.floor(height) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export function PriceChart({ className }: { className?: string }) {
  const points = useBot((s) => s.points)
  const fills = useBot((s) => s.fills)
  const link = useBot((s) => s.link)
  const hedgeSymbol = useBot((s) => s.probe?.hedge.symbol ?? 'XRPUSDT')
  const serviceState = useBot((s) => s.service?.state)
  const [win, setWin] = useState<(typeof WINDOWS)[number]>(WINDOWS[1])
  const [ref, { width, height }] = useElementSize<HTMLDivElement>()

  const end = points.at(-1)?.ts ?? Date.now()
  const start = end - win.ms
  const visible = points.filter((p) => p.ts >= start)
  const quoteFills = fills.filter((f) => f.kind === 'quote' && f.ts >= start)

  const axisW = 60
  const padY = 16
  const chartW = Math.max(0, width - axisW)
  const chartH = Math.max(0, height - padY * 2)
  const mids = visible.map((p) => p.mid)
  const hi = mids.length ? Math.max(...mids) : 0
  const lo = mids.length ? Math.min(...mids) : 0
  const pad = Math.max((hi - lo) * 0.08, hi * 0.0002)
  const maxP = hi + pad
  const minP = lo - pad
  const range = maxP - minP || 1
  const x = (ts: number) => ((ts - start) / win.ms) * chartW
  const y = (p: number) => padY + ((maxP - p) / range) * chartH
  const path = visible.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.ts).toFixed(1)},${y(p.mid).toFixed(1)}`).join(' ')
  const last = visible.at(-1)
  const first = visible[0]
  const change = last && first ? ((last.mid - first.mid) / first.mid) * 1e4 : null
  /** Mid of the hedge pair at (or just before) a fill: places the marker on the line. */
  const midAt = (ts: number) => {
    let m: number | null = null
    for (const p of visible) {
      if (p.ts > ts) break
      m = p.mid
    }
    return m ?? visible[0]?.mid ?? null
  }
  const levels = Array.from({ length: 6 }, (_, i) => maxP - (range / 5) * i)

  return (
    <Panel
      title={`${hedgeSymbol} mid · our fills`}
      className={className}
      action={
        <div className="flex items-center gap-3">
          {change !== null && (
            <span className={cn('font-mono text-[11px] tabular-nums', change >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]')}>
              {change >= 0 ? '+' : ''}
              {change.toFixed(1)} bps
            </span>
          )}
          <div role="group" aria-label="Time window" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            {WINDOWS.map((w) => (
              <button
                key={w.label}
                type="button"
                onClick={() => setWin(w)}
                aria-pressed={win.label === w.label}
                className={cn(
                  'rounded px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125',
                  win.label === w.label ? 'bg-[#21262d] text-[#e6edf3]' : 'text-[#7d8590] hover:text-[#e6edf3]',
                )}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div ref={ref} className="relative min-h-[260px] flex-1">
        {visible.length < 2 ? (
          <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-[#7d8590]">
            {link === 'down'
              ? 'Bot service not running. Start it with: cd bot && node --import tsx tools/bot-service.ts'
              : serviceState === 'idle'
                ? 'No run active — start one from the top bar.'
                : 'Collecting price data…'}
          </p>
        ) : (
          width > 0 && (
            <svg width={width} height={height} className="absolute inset-0" role="img" aria-label={`${hedgeSymbol} mid price, last ${last?.mid.toFixed(4)}, with ${quoteFills.length} fills`}>
              {levels.map((p, i) => (
                <g key={i}>
                  <line x1={0} x2={chartW} y1={y(p)} y2={y(p)} stroke={COLORS.border} strokeWidth={1} />
                  <text x={chartW + 8} y={y(p) + 3} fill={COLORS.muted} fontSize={10} fontFamily="ui-monospace, monospace">
                    {p.toFixed(4)}
                  </text>
                </g>
              ))}
              <path d={path} fill="none" stroke={COLORS.blue} strokeWidth={1.5} />
              {quoteFills.map((f, i) => {
                const m = midAt(f.ts)
                if (m === null) return null
                const cx = x(f.ts)
                const cy = y(m)
                const s = 5
                return f.side === 'BUY' ? (
                  <polygon key={i} points={`${cx},${cy + 4} ${cx - s},${cy + 4 + s * 1.6} ${cx + s},${cy + 4 + s * 1.6}`} fill={COLORS.green}>
                    <title>{`BUY ${f.qty} ${f.symbol} @ ${f.price}`}</title>
                  </polygon>
                ) : (
                  <polygon key={i} points={`${cx},${cy - 4} ${cx - s},${cy - 4 - s * 1.6} ${cx + s},${cy - 4 - s * 1.6}`} fill={COLORS.red}>
                    <title>{`SELL ${f.qty} ${f.symbol} @ ${f.price}`}</title>
                  </polygon>
                )
              })}
              {last && (
                <>
                  <line x1={0} x2={chartW} y1={y(last.mid)} y2={y(last.mid)} stroke={COLORS.blue} strokeDasharray="2 3" strokeOpacity={0.6} />
                  <rect x={chartW + 2} y={y(last.mid) - 8} width={axisW - 4} height={16} rx={3} fill={COLORS.blue} />
                  <text x={chartW + 7} y={y(last.mid) + 3.5} fill="#0d1117" fontSize={10} fontWeight={700} fontFamily="ui-monospace, monospace">
                    {last.mid.toFixed(4)}
                  </text>
                </>
              )}
            </svg>
          )
        )}
      </div>
    </Panel>
  )
}
