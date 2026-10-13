'use client'

import { useEffect, useRef } from 'react'
import {
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineSeries,
  LineStyle,
  LineType,
  TickMarkType,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts'
import type { OwnFillEvent, ProbeOrderEvent } from '@xrp/shared'
import { useBot, type Sample } from '@/lib/bot-store'
import { COLORS } from './ui'

type Point = LineData<Time> | WhitespaceData<Time>
type Pick = (s: Sample) => number | null

const pad = (n: number) => String(n).padStart(2, '0')
/** Axis and crosshair times in the viewer's local time zone. */
function localTime(time: Time, withSeconds: boolean): string {
  const d = new Date((time as number) * 1000)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${withSeconds ? `:${pad(d.getSeconds())}` : ''}`
}

/** One sample per whole second (the chart's time unit), last one wins. */
export function perSecond(samples: Sample[]): { time: UTCTimestamp; s: Sample }[] {
  const out: { time: UTCTimestamp; s: Sample }[] = []
  for (const s of samples) {
    const time = Math.floor(s.ts / 1000) as UTCTimestamp
    const last = out.at(-1)
    if (last && last.time === time) last.s = s
    else if (!last || time > last.time) out.push({ time, s })
  }
  return out
}

/** A line's points; a missing value becomes a gap (whitespace), so e.g. a quote line breaks while no quote rests. */
export function line(secs: { time: UTCTimestamp; s: Sample }[], pick: Pick): Point[] {
  return secs.map(({ time, s }) => {
    const v = pick(s)
    return v === null || !Number.isFinite(v) ? { time } : { time, value: v }
  })
}

/** Fills as markers pinned to their exact price, at the latest chart second not after the fill. */
export function fillMarkers(fills: OwnFillEvent[], times: UTCTimestamp[], kind: 'quote' | 'hedge', symbol: string): SeriesMarker<Time>[] {
  if (!times.length) return []
  const out: SeriesMarker<Time>[] = []
  let j = 0
  for (const f of fills.filter((x) => x.kind === kind && x.symbol === symbol).sort((a, b) => a.ts - b.ts)) {
    const t = Math.floor(f.ts / 1000)
    if (t < times[0]!) continue
    while (j + 1 < times.length && times[j + 1]! <= t) j++
    const buy = f.side === 'BUY'
    out.push(
      kind === 'quote'
        ? { time: times[j]!, position: buy ? 'atPriceBottom' : 'atPriceTop', price: Number(f.price), shape: buy ? 'arrowUp' : 'arrowDown', color: buy ? COLORS.green : COLORS.red, text: `${buy ? 'B' : 'S'} ${f.qty}` }
        : { time: times[j]!, position: 'atPriceMiddle', price: Number(f.price), shape: 'circle', color: buy ? COLORS.green : COLORS.red, text: `H ${buy ? 'B' : 'S'} ${f.qty}` },
    )
  }
  return out
}

/**
 * The bot's own orders on a quoted pair as small marks at their limit price: ■ placed (side colour), ● cancelled or
 * gone (grey), ● rejected (yellow). Fills are drawn separately (arrows with the quantity).
 */
export function orderMarkers(orders: ProbeOrderEvent[], times: UTCTimestamp[], symbol: string): SeriesMarker<Time>[] {
  if (!times.length) return []
  const out: SeriesMarker<Time>[] = []
  let j = 0
  for (const o of orders.filter((x) => x.kind === 'quote' && x.symbol === symbol && x.price !== null && x.action !== 'filled').sort((a, b) => a.ts - b.ts)) {
    const t = Math.floor(o.ts / 1000)
    if (t < times[0]!) continue
    while (j + 1 < times.length && times[j + 1]! <= t) j++
    const color = o.action === 'placed' ? (o.side === 'BUY' ? COLORS.green : COLORS.red) : o.action === 'rejected' ? COLORS.yellow : COLORS.muted
    out.push({ time: times[j]!, position: 'atPriceMiddle', price: Number(o.price), shape: o.action === 'placed' ? 'square' : 'circle', color, size: 0.6 })
  }
  return out
}

/** Merge marker lists in time order (the chart requires sorted markers). */
const byTime = (a: SeriesMarker<Time>, b: SeriesMarker<Time>) => (a.time as number) - (b.time as number)

/** Feeds a series incrementally: setData() on a new history, update() for the tail otherwise. */
class Feeder {
  private shown: Point[] = []
  constructor(readonly series: ISeriesApi<'Line'>) {}
  feed(data: Point[]): boolean {
    const same = this.shown.length > 0 && data.length >= this.shown.length && data[0]?.time === this.shown[0]?.time
    if (!same) this.series.setData(data)
    else for (let i = Math.max(0, this.shown.length - 1); i < data.length; i++) this.series.update(data[i]!)
    this.shown = data
    return !same
  }
}

interface LineSpec {
  label: string
  pick: Pick
  color: string
  width: 1 | 2
  style: LineStyle
  step: boolean
  /** Follows the Smooth / Exact toggle (fair value, mid). */
  smoothable?: boolean
  /** Carries the fill markers. */
  markers?: boolean
}

function specs(symbol: string, hedge: boolean): LineSpec[] {
  const mid = (a: number | null, b: number | null) => (a === null || b === null ? null : (a + b) / 2)
  if (hedge)
    return [
      { label: 'Bid', pick: (s) => s.hedgeBid, color: `${COLORS.green}99`, width: 1, style: LineStyle.Solid, step: true },
      { label: 'Ask', pick: (s) => s.hedgeAsk, color: `${COLORS.red}99`, width: 1, style: LineStyle.Solid, step: true },
      { label: 'Mid', pick: (s) => mid(s.hedgeBid, s.hedgeAsk), color: COLORS.blue, width: 2, style: LineStyle.Solid, step: false, smoothable: true, markers: true },
    ]
  const p = (s: Sample) => s.pairs[symbol]
  return [
    { label: 'Market bid', pick: (s) => p(s)?.bid ?? null, color: `${COLORS.green}88`, width: 1, style: LineStyle.Solid, step: true },
    { label: 'Market ask', pick: (s) => p(s)?.ask ?? null, color: `${COLORS.red}88`, width: 1, style: LineStyle.Solid, step: true },
    { label: 'Fair', pick: (s) => p(s)?.fair ?? null, color: COLORS.blue, width: 2, style: LineStyle.Solid, step: false, smoothable: true, markers: true },
    { label: 'Our bid', pick: (s) => p(s)?.quoteBid ?? null, color: `${COLORS.green}aa`, width: 1, style: LineStyle.Dotted, step: true },
    { label: 'Our ask', pick: (s) => p(s)?.quoteAsk ?? null, color: `${COLORS.red}aa`, width: 1, style: LineStyle.Dotted, step: true },
  ]
}

export interface PairChartProps {
  symbol: string
  /** The liquid pair the bot hedges on (shows mid + hedge fills) vs a quoted thin pair. */
  hedge: boolean
  smooth: boolean
  /** Draw the bot's order placements / cancellations as marks (quoted pairs). */
  showOrderMarks: boolean
  /** Lets the parent sync zoom/pan and drive the window buttons. */
  onChart: (symbol: string, chart: IChartApi | null) => void
}

export function PairChart({ symbol, hedge, smooth, showOrderMarks, onChart }: PairChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const smoothSeries = useRef<ISeriesApi<'Line'>[]>([])
  const marksRef = useRef(showOrderMarks)
  const redrawMarkers = useRef<() => void>(() => {})

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: COLORS.panel }, textColor: COLORS.muted, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 },
      grid: { vertLines: { color: COLORS.border }, horzLines: { color: COLORS.border } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: COLORS.muted, labelBackgroundColor: COLORS.border },
        horzLine: { color: COLORS.muted, labelBackgroundColor: COLORS.border },
      },
      rightPriceScale: { borderColor: COLORS.border, scaleMargins: { top: 0.15, bottom: 0.12 } },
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
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
    })
    const lineSpecs = specs(symbol, hedge)
    const feeders = lineSpecs.map((sp) => {
      const series = chart.addSeries(LineSeries, {
        color: sp.color,
        lineWidth: sp.width,
        lineStyle: sp.style,
        lineType: sp.step ? LineType.WithSteps : LineType.Curved,
        priceFormat: { type: 'price', precision: 5, minMove: 0.00001 },
        lastValueVisible: sp.markers === true || sp.style === LineStyle.Dotted,
        priceLineVisible: sp.markers === true,
        priceLineColor: sp.color,
        crosshairMarkerVisible: sp.markers === true,
        title: sp.style === LineStyle.Dotted ? sp.label : '',
      })
      return { sp, series, feeder: new Feeder(series) }
    })
    smoothSeries.current = feeders.filter((f) => f.sp.smoothable).map((f) => f.series)
    const markerHost = feeders.find((f) => f.sp.markers)!
    const markers = createSeriesMarkers(markerHost.series, [])
    onChart(symbol, chart)

    let shownKey = ''
    let times: UTCTimestamp[] = []
    const setMarkers = (st: ReturnType<typeof useBot.getState>) => {
      const fills = fillMarkers(st.fills, times, hedge ? 'hedge' : 'quote', symbol)
      const orders = !hedge && marksRef.current ? orderMarkers(st.orders, times, symbol) : []
      markers.setMarkers([...orders, ...fills].sort(byTime))
    }
    const render = (st: ReturnType<typeof useBot.getState>) => {
      const secs = perSecond(st.samples)
      let reset = false
      for (const f of feeders) reset = f.feeder.feed(line(secs, f.sp.pick)) || reset
      times = secs.map((x) => x.time)
      const key = `${times[0] ?? ''}|${st.fills.length}|${st.orders.length}|${marksRef.current}`
      if (reset || key !== shownKey) {
        setMarkers(st)
        shownKey = key
      }
    }
    redrawMarkers.current = () => render(useBot.getState())
    render(useBot.getState())
    const unsubscribe = useBot.subscribe((st, prev) => {
      if (st.samples !== prev.samples || st.fills !== prev.fills || st.orders !== prev.orders) render(st)
    })
    return () => {
      unsubscribe()
      onChart(symbol, null)
      chart.remove()
    }
  }, [symbol, hedge, onChart])

  useEffect(() => {
    for (const s of smoothSeries.current) s.applyOptions({ lineType: smooth ? LineType.Curved : LineType.Simple })
  }, [smooth])

  useEffect(() => {
    marksRef.current = showOrderMarks
    redrawMarkers.current()
  }, [showOrderMarks])

  const legend = hedge
    ? [
        { label: 'Bid / Ask', color: COLORS.muted, dash: false },
        { label: 'Mid', color: COLORS.blue, dash: false },
        { label: '● our hedges', color: COLORS.text, dash: null },
      ]
    : [
        { label: 'Market bid / ask', color: COLORS.muted, dash: false },
        { label: 'Fair', color: COLORS.blue, dash: false },
        { label: 'resting orders', color: COLORS.text, dash: true },
        ...(showOrderMarks ? [{ label: '■ placed  ● cancelled', color: COLORS.text, dash: null }] : []),
        { label: '▲▼ filled', color: COLORS.text, dash: null },
      ]

  return (
    <div className="relative min-h-[150px] flex-1">
      <div ref={containerRef} className="absolute inset-0" aria-label={`${symbol} chart. Scroll to zoom, drag to pan, drag the price axis to zoom prices, double-click an axis to reset.`} />
      <div className="pointer-events-none absolute left-2 top-1.5 z-10 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px]">
        <span className="font-bold text-[#e6edf3]">{symbol}</span>
        <span className="text-[#7d8590]">{hedge ? 'hedge pair' : 'quoted'}</span>
        {legend.map((l) => (
          <span key={l.label} className="flex items-center gap-1 text-[#7d8590]">
            {l.dash !== null && <span className="inline-block w-3 border-t-2" style={{ borderColor: l.color, borderStyle: l.dash ? 'dotted' : 'solid' }} aria-hidden="true" />}
            {l.label}
          </span>
        ))}
      </div>
    </div>
  )
}
