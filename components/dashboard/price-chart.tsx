'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineSeries,
  LineType,
  TickMarkType,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { OwnFillEvent } from '@xrp/shared'
import { useBot, type MidPoint } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { COLORS, Panel } from './ui'

/** Quick time windows (the chart holds ~1 point per second, so seconds ≈ points). */
const WINDOWS = [
  { label: '5m', s: 5 * 60 },
  { label: '15m', s: 15 * 60 },
  { label: '30m', s: 30 * 60 },
  { label: '1h', s: 60 * 60 },
] as const

type LinePoint = { time: UTCTimestamp; value: number }

/** The chart's time unit is whole seconds: keep the last mid of each second. */
export function toLineData(points: MidPoint[]): LinePoint[] {
  const out: LinePoint[] = []
  for (const p of points) {
    const time = Math.floor(p.ts / 1000) as UTCTimestamp
    const last = out.at(-1)
    if (last && last.time === time) last.value = p.mid
    else if (!last || time > last.time) out.push({ time, value: p.mid })
  }
  return out
}

/** Quote fills as markers, each snapped to the nearest earlier point so it sits on the line. */
export function toMarkers(fills: OwnFillEvent[], data: LinePoint[]): SeriesMarker<Time>[] {
  if (!data.length) return []
  const out: SeriesMarker<Time>[] = []
  let j = 0
  for (const f of [...fills].filter((x) => x.kind === 'quote').sort((a, b) => a.ts - b.ts)) {
    const t = Math.floor(f.ts / 1000)
    if (t < data[0]!.time) continue
    while (j + 1 < data.length && data[j + 1]!.time <= t) j++
    const buy = f.side === 'BUY'
    out.push({
      time: data[j]!.time,
      position: buy ? 'belowBar' : 'aboveBar',
      shape: buy ? 'arrowUp' : 'arrowDown',
      color: buy ? COLORS.green : COLORS.red,
      text: `${buy ? 'B' : 'S'} ${f.symbol.replace('XRP', '')}`,
      size: 1,
    })
  }
  return out
}

const pad = (n: number) => String(n).padStart(2, '0')
/** Times on the axis and crosshair in the viewer's local time zone. */
function localTime(time: Time, withSeconds: boolean): string {
  const d = new Date((time as number) * 1000)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${withSeconds ? `:${pad(d.getSeconds())}` : ''}`
}

export function PriceChart({ className }: { className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Line'> | null>(null)
  const [smooth, setSmooth] = useState(true)
  const [hasData, setHasData] = useState(false)
  const [change, setChange] = useState<number | null>(null)
  const link = useBot((s) => s.link)
  const serviceState = useBot((s) => s.service?.state)
  const hedgeSymbol = useBot((s) => s.probe?.hedge.symbol ?? 'XRPUSDT')

  // Create the chart once, then feed it straight from the store (no React re-render per tick).
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: COLORS.panel },
        textColor: COLORS.muted,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11,
      },
      grid: { vertLines: { color: COLORS.border }, horzLines: { color: COLORS.border } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: COLORS.muted, labelBackgroundColor: COLORS.border },
        horzLine: { color: COLORS.muted, labelBackgroundColor: COLORS.border },
      },
      rightPriceScale: { borderColor: COLORS.border, scaleMargins: { top: 0.12, bottom: 0.12 } },
      timeScale: {
        borderColor: COLORS.border,
        timeVisible: true,
        secondsVisible: true,
        rightOffset: 6,
        tickMarkFormatter: (time: Time, type: TickMarkType) => {
          if (type === TickMarkType.TimeWithSeconds) return localTime(time, true)
          if (type === TickMarkType.Time) return localTime(time, false)
          const d = new Date((time as number) * 1000)
          return `${d.getDate()}/${d.getMonth() + 1}`
        },
      },
      localization: { timeFormatter: (time: Time) => localTime(time, true) },
      // TradingView-style interaction: wheel / pinch zoom, drag to pan, drag either axis to scale it.
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
    })
    const series = chart.addSeries(LineSeries, {
      color: COLORS.blue,
      lineWidth: 2,
      lineType: LineType.Curved,
      priceFormat: { type: 'price', precision: 5, minMove: 0.00001 },
      lastValueVisible: true,
      priceLineVisible: true,
      priceLineColor: COLORS.blue,
      crosshairMarkerRadius: 4,
    })
    const markers: ISeriesMarkersPluginApi<Time> = createSeriesMarkers(series, [])
    chartRef.current = chart
    seriesRef.current = series

    let shown: LinePoint[] = []
    let shownFills = -1
    const render = (s: ReturnType<typeof useBot.getState>) => {
      const data = toLineData(s.points)
      const sameHistory = shown.length > 0 && data.length >= shown.length && data[0]?.time === shown[0]?.time
      if (!sameHistory) {
        series.setData(data)
      } else {
        // Only the tail changed: update the last point and append the new ones (smooth live movement).
        const from = Math.max(0, shown.length - 1)
        for (let i = from; i < data.length; i++) series.update(data[i]!)
      }
      if (!sameHistory || s.fills.length !== shownFills) {
        markers.setMarkers(toMarkers(s.fills, data))
        shownFills = s.fills.length
      }
      shown = data
      setHasData(data.length >= 2)
      const first = data[0]
      const last = data.at(-1)
      setChange(first && last ? ((last.value - first.value) / first.value) * 1e4 : null)
    }
    render(useBot.getState())
    const unsubscribe = useBot.subscribe((s, prev) => {
      if (s.points !== prev.points || s.fills !== prev.fills) render(s)
    })
    return () => {
      unsubscribe()
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
    }
  }, [])

  useEffect(() => {
    seriesRef.current?.applyOptions({ lineType: smooth ? LineType.Curved : LineType.Simple })
  }, [smooth])

  const showWindow = (seconds: number) => {
    const chart = chartRef.current
    const n = seriesRef.current?.data().length ?? 0
    if (!chart || !n) return
    chart.priceScale('right').applyOptions({ autoScale: true })
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 1 - seconds), to: n - 1 + 6 })
  }
  const fit = () => {
    chartRef.current?.priceScale('right').applyOptions({ autoScale: true })
    chartRef.current?.timeScale().fitContent()
  }

  const btn = 'rounded px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125'
  return (
    <Panel
      title={`${hedgeSymbol} mid · our fills`}
      className={className}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {change !== null && (
            <span className={cn('font-mono text-[11px] tabular-nums', change >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]')}>
              {change >= 0 ? '+' : ''}
              {change.toFixed(1)} bps
            </span>
          )}
          <div role="group" aria-label="Line style" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            <button type="button" onClick={() => setSmooth(true)} aria-pressed={smooth} className={cn(btn, smooth ? 'bg-[#21262d] text-[#e6edf3]' : 'text-[#7d8590]')} title="Smooth curve through the points (looks nicer; between points it is drawn, not traded)">
              Smooth
            </button>
            <button type="button" onClick={() => setSmooth(false)} aria-pressed={!smooth} className={cn(btn, !smooth ? 'bg-[#21262d] text-[#e6edf3]' : 'text-[#7d8590]')} title="Straight segments between the actual 1-second prices">
              Exact
            </button>
          </div>
          <div role="group" aria-label="Time window" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            {WINDOWS.map((w) => (
              <button key={w.label} type="button" onClick={() => showWindow(w.s)} className={cn(btn, 'text-[#7d8590] hover:text-[#e6edf3]')}>
                {w.label}
              </button>
            ))}
            <button type="button" onClick={fit} className={cn(btn, 'text-[#7d8590] hover:text-[#e6edf3]')} title="Show everything and reset the price axis">
              Fit
            </button>
          </div>
        </div>
      }
    >
      <div className="relative min-h-[260px] flex-1">
        <div ref={containerRef} className="absolute inset-0" aria-label={`${hedgeSymbol} mid price chart. Scroll to zoom time, drag to pan, drag the price axis to zoom prices, double-click an axis to reset.`} />
        {!hasData && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#161b22] px-6 text-center text-xs text-[#7d8590]">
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
