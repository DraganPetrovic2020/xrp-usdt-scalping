'use client'

import { useCallback, useRef, useState } from 'react'
import type { IChartApi, LogicalRange } from 'lightweight-charts'
import { useBot } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { PairChart, perSecond } from './pair-chart'
import { Panel } from './ui'

/** Quick time windows (one chart point per second, so seconds ≈ points). */
const WINDOWS = [
  { label: '5m', s: 5 * 60 },
  { label: '15m', s: 15 * 60 },
  { label: '30m', s: 30 * 60 },
  { label: '1h', s: 60 * 60 },
] as const

const DEFAULT_SYMBOLS = { hedge: 'XRPUSDT', quoted: ['XRPUSD1', 'XRPUSDC'] }

/**
 * Charts for every pair the bot trades: the hedge pair (mid, bid/ask, our hedge fills) and each quoted pair (market
 * bid/ask, fair value, our resting orders, our fills). "All" stacks them with zoom and pan linked.
 */
export function ChartsPanel({ className }: { className?: string }) {
  const hedgeSymbol = useBot((s) => s.probe?.hedge.symbol ?? DEFAULT_SYMBOLS.hedge)
  const quotedKey = useBot((s) => (s.probe ? s.probe.pairs.map((p) => p.symbol).join(',') : DEFAULT_SYMBOLS.quoted.join(',')))
  const quoted = quotedKey.split(',').filter(Boolean)
  const hasData = useBot((s) => s.samples.length >= 2)
  const link = useBot((s) => s.link)
  const serviceState = useBot((s) => s.service?.state)
  const [view, setView] = useState<string>('all')
  const [smooth, setSmooth] = useState(true)
  const [orderMarks, setOrderMarks] = useState(true)

  const charts = useRef(new Map<string, IChartApi>())
  const handlers = useRef(new Map<string, (r: LogicalRange | null) => void>())
  const syncing = useRef(false)

  /** Register / unregister a chart; panning or zooming one moves the others the same way. */
  const onChart = useCallback((symbol: string, chart: IChartApi | null) => {
    const prev = charts.current.get(symbol)
    const prevHandler = handlers.current.get(symbol)
    if (prev && prevHandler) prev.timeScale().unsubscribeVisibleLogicalRangeChange(prevHandler)
    charts.current.delete(symbol)
    handlers.current.delete(symbol)
    if (!chart) return
    const others = [...charts.current.values()]
    if (others[0]) {
      const r = others[0].timeScale().getVisibleLogicalRange()
      if (r) chart.timeScale().setVisibleLogicalRange(r)
    }
    const handler = (range: LogicalRange | null) => {
      if (!range || syncing.current) return
      syncing.current = true
      for (const [s, c] of charts.current) if (s !== symbol) c.timeScale().setVisibleLogicalRange(range)
      syncing.current = false
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler)
    charts.current.set(symbol, chart)
    handlers.current.set(symbol, handler)
  }, [])

  const showWindow = (seconds: number) => {
    const n = perSecond(useBot.getState().samples).length
    if (!n) return
    syncing.current = true
    for (const c of charts.current.values()) {
      c.priceScale('right').applyOptions({ autoScale: true })
      c.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 1 - seconds), to: n - 1 + 6 })
    }
    syncing.current = false
  }
  const fit = () => {
    syncing.current = true
    for (const c of charts.current.values()) {
      c.priceScale('right').applyOptions({ autoScale: true })
      c.timeScale().fitContent()
    }
    syncing.current = false
  }

  const symbols = [hedgeSymbol, ...quoted]
  const shown = view === 'all' ? symbols : symbols.filter((s) => s === view)
  const btn = 'rounded px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125'
  const on = 'bg-[#21262d] text-[#e6edf3]'
  const off = 'text-[#7d8590] hover:text-[#e6edf3]'

  return (
    <Panel
      title="Charts"
      className={className}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Pairs" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            {['all', ...symbols].map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn(btn, view === v ? on : off)}>
                {v === 'all' ? 'All' : v}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Line style" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            <button type="button" aria-pressed={smooth} onClick={() => setSmooth(true)} className={cn(btn, smooth ? on : off)} title="Smooth curve for fair value / mid (looks nicer; between points it is drawn, not traded)">
              Smooth
            </button>
            <button type="button" aria-pressed={!smooth} onClick={() => setSmooth(false)} className={cn(btn, !smooth ? on : off)} title="Straight segments between the actual 1-second values">
              Exact
            </button>
          </div>
          <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#7d8590]" title="Mark every order the bot places (■) and cancels (●) at its price">
            <input type="checkbox" checked={orderMarks} onChange={(e) => setOrderMarks(e.target.checked)} className="accent-[#58a6ff]" />
            order marks
          </label>
          <div role="group" aria-label="Time window" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            {WINDOWS.map((w) => (
              <button key={w.label} type="button" onClick={() => showWindow(w.s)} className={cn(btn, off)}>
                {w.label}
              </button>
            ))}
            <button type="button" onClick={fit} className={cn(btn, off)} title="Show everything and reset the price axes">
              Fit
            </button>
          </div>
        </div>
      }
    >
      <div className="relative flex min-h-[260px] flex-1 flex-col gap-1">
        {shown.map((s) => (
          <PairChart key={s} symbol={s} hedge={s === hedgeSymbol} smooth={smooth} showOrderMarks={orderMarks} onChart={onChart} />
        ))}
        {!hasData && (
          <p className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#161b22] px-6 text-center text-xs text-[#7d8590]">
            {link === 'down'
              ? 'Bot service not running. Start it with: cd bot && node --import tsx tools/bot-service.ts'
              : serviceState === 'idle'
                ? 'No run active — start one from the top bar.'
                : 'Collecting price data…'}
          </p>
        )}
      </div>
    </Panel>
  )
}
