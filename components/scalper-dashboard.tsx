'use client'

import { useEffect, useRef, useState } from 'react'
import { Activity, Power, TrendingDown, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'

const COLORS = {
  bg: '#0d1117',
  panel: '#161b22',
  border: '#21262d',
  text: '#e6edf3',
  muted: '#7d8590',
  green: '#26a69a',
  red: '#ef5350',
  blue: '#58a6ff',
  yellow: '#d29922',
}

const MID_PRICE = 0.5231
const TICK = 0.0001
const START_UPTIME = 4 * 3600 + 23 * 60 + 17

function seededRandom(seed: number) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

type Level = { price: number; size: number }
type Book = { asks: Level[]; bids: Level[] }
type Candle = { open: number; close: number; high: number; low: number; obi: number }
type Marker = { index: number; side: 'buy' | 'sell' }

function buildBook(rand: () => number, mid: number): Book {
  const asks = Array.from({ length: 5 }, (_, i) => ({
    price: mid + TICK * (i + 2),
    size: Math.round(800 + rand() * 6200),
  })).reverse()
  const bids = Array.from({ length: 5 }, (_, i) => ({
    price: mid - TICK * (i + 1),
    size: Math.round(800 + rand() * 6200),
  }))
  return { asks, bids }
}

function nextCandle(rand: () => number, prevClose: number, prevObi: number): Candle {
  const open = prevClose
  const close = Math.max(0.5, open + (rand() - 0.5) * TICK * 6)
  const high = Math.max(open, close) + rand() * TICK * 2
  const low = Math.min(open, close) - rand() * TICK * 2
  const obi = Math.max(-1, Math.min(1, prevObi + (rand() - 0.5) * 0.45))
  return { open, close, high, low, obi }
}

function buildCandles(rand: () => number, count: number): Candle[] {
  const candles: Candle[] = []
  let close = MID_PRICE - TICK * 4
  let obi = 0.1
  for (let i = 0; i < count; i++) {
    const c = nextCandle(rand, close, obi)
    candles.push(c)
    close = c.close
    obi = c.obi
  }
  return candles
}

const INITIAL_MARKERS: Marker[] = [
  { index: 6, side: 'buy' },
  { index: 11, side: 'sell' },
  { index: 17, side: 'buy' },
  { index: 22, side: 'sell' },
  { index: 28, side: 'buy' },
  { index: 33, side: 'sell' },
  { index: 37, side: 'buy' },
]

function formatUptime(total: number) {
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':')
}

function Panel({
  title,
  children,
  className,
  action,
}: {
  title: string
  children: React.ReactNode
  className?: string
  action?: React.ReactNode
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex min-h-0 min-w-0 flex-col rounded-lg border border-[#21262d] bg-[#161b22] p-3',
        className,
      )}
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wide text-[#7d8590]">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  )
}

/* ---------------- Top bar ---------------- */

function TopBar({ running, onToggle }: { running: boolean; onToggle: () => void }) {
  const [uptime, setUptime] = useState(START_UPTIME)

  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setUptime((u) => u + 1), 1000)
    return () => clearInterval(id)
  }, [running])

  return (
    <header className="flex h-14 items-center justify-between gap-4 rounded-lg border border-[#21262d] bg-[#161b22] px-4">
      <div className="flex items-center gap-4">
        <h1 className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider text-[#e6edf3] sm:text-base">
          <Activity className="size-4 text-[#58a6ff]" aria-hidden="true" />
          XRP/USDT SCALPER
        </h1>
        <span className="flex items-center gap-1.5 rounded-full border border-[#21262d] px-2 py-0.5">
          <span
            className={cn(
              'size-2 rounded-full',
              running ? 'animate-pulse bg-[#26a69a]' : 'bg-[#7d8590]',
            )}
            aria-hidden="true"
          />
          <span
            className={cn(
              'font-mono text-[11px] font-semibold',
              running ? 'text-[#26a69a]' : 'text-[#7d8590]',
            )}
          >
            {running ? 'LIVE' : 'STOPPED'}
          </span>
        </span>
      </div>

      <p className="hidden font-mono text-sm text-[#7d8590] md:block">
        Uptime: <span className="text-[#e6edf3] tabular-nums">{formatUptime(uptime)}</span>
      </p>

      <button
        type="button"
        onClick={onToggle}
        className={cn(
          'flex items-center gap-2 rounded-md px-4 py-2 text-sm font-bold text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff]',
          running ? 'bg-[#da3633] hover:bg-[#f85149]' : 'bg-[#238636] hover:bg-[#2ea043]',
        )}
      >
        <Power className="size-4" aria-hidden="true" />
        {running ? 'STOP BOT' : 'START BOT'}
      </button>
    </header>
  )
}

/* ---------------- Order book ---------------- */

function BookRow({ level, max, side }: { level: Level; max: number; side: 'ask' | 'bid' }) {
  const color = side === 'ask' ? COLORS.red : COLORS.green
  return (
    <li className="relative flex items-center justify-between px-2 py-1 font-mono text-xs">
      <span
        className="absolute inset-y-0 right-0 rounded-sm transition-[width] duration-300"
        style={{ width: `${(level.size / max) * 100}%`, backgroundColor: color, opacity: 0.2 }}
        aria-hidden="true"
      />
      <span className="relative tabular-nums" style={{ color }}>
        {level.price.toFixed(4)}
      </span>
      <span className="relative tabular-nums text-[#e6edf3]">{level.size.toLocaleString('en-US')}</span>
    </li>
  )
}

function OrderBook({ book }: { book: Book }) {
  const max = Math.max(...book.asks.map((l) => l.size), ...book.bids.map((l) => l.size))
  const bestAsk = book.asks[book.asks.length - 1].price
  const bestBid = book.bids[0].price
  const spread = bestAsk - bestBid
  const spreadPct = (spread / ((bestAsk + bestBid) / 2)) * 100

  return (
    <Panel title="Order Book">
      <div className="flex justify-between px-2 pb-1 text-[10px] uppercase tracking-wide text-[#7d8590]">
        <span>Price</span>
        <span>Size</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-1">
        <ul aria-label="Asks" className="flex flex-col gap-0.5">
          {book.asks.map((l, i) => (
            <BookRow key={`a-${i}`} level={l} max={max} side="ask" />
          ))}
        </ul>
        <div className="my-1 border-y border-[#21262d] py-1.5 text-center font-mono text-xs text-[#d29922]">
          Spread: {spread.toFixed(4)} ({spreadPct.toFixed(2)}%)
        </div>
        <ul aria-label="Bids" className="flex flex-col gap-0.5">
          {book.bids.map((l, i) => (
            <BookRow key={`b-${i}`} level={l} max={max} side="bid" />
          ))}
        </ul>
      </div>
    </Panel>
  )
}

/* ---------------- Price chart ---------------- */

const TIMEFRAMES = ['1s', '5s', '15s', '1m'] as const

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

function CandleChart({ candles, markers }: { candles: Candle[]; markers: Marker[] }) {
  const [ref, { width, height }] = useElementSize<HTMLDivElement>()
  const axisW = 56
  const padY = 16
  const chartW = Math.max(0, width - axisW)
  const chartH = Math.max(0, height - padY * 2)

  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const maxP = Math.max(...highs) + TICK
  const minP = Math.min(...lows) - TICK
  const range = maxP - minP || TICK
  const y = (p: number) => padY + ((maxP - p) / range) * chartH
  const obiY = (v: number) => padY + ((1 - v) / 2) * chartH

  const step = chartW / candles.length
  const bodyW = Math.max(2, step * 0.6)
  const gridRows = 6
  const priceLevels = Array.from({ length: gridRows + 1 }, (_, i) => maxP - (range / gridRows) * i)

  const obiPath = candles
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${(i * step + step / 2).toFixed(1)},${obiY(c.obi).toFixed(1)}`)
    .join(' ')

  const last = candles[candles.length - 1]

  return (
    <div ref={ref} className="relative min-h-[260px] flex-1">
      {width > 0 && (
        <svg
          width={width}
          height={height}
          className="absolute inset-0"
          role="img"
          aria-label={`Candlestick chart, last price ${last.close.toFixed(4)}`}
        >
          {priceLevels.map((p, i) => (
            <g key={i}>
              <line x1={0} x2={chartW} y1={y(p)} y2={y(p)} stroke={COLORS.border} strokeWidth={1} />
              <text
                x={chartW + 8}
                y={y(p) + 3}
                fill={COLORS.muted}
                fontSize={10}
                fontFamily="ui-monospace, monospace"
              >
                {p.toFixed(4)}
              </text>
            </g>
          ))}
          {Array.from({ length: 9 }, (_, i) => {
            const x = (chartW / 8) * i
            return <line key={i} x1={x} x2={x} y1={padY} y2={padY + chartH} stroke={COLORS.border} strokeWidth={1} />
          })}

          <line
            x1={0}
            x2={chartW}
            y1={obiY(0)}
            y2={obiY(0)}
            stroke={COLORS.blue}
            strokeOpacity={0.25}
            strokeDasharray="3 4"
          />

          {candles.map((c, i) => {
            const cx = i * step + step / 2
            const up = c.close >= c.open
            const color = up ? COLORS.green : COLORS.red
            const top = y(Math.max(c.open, c.close))
            const bodyH = Math.max(1, Math.abs(y(c.open) - y(c.close)))
            return (
              <g key={i}>
                <line x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />
                <rect x={cx - bodyW / 2} y={top} width={bodyW} height={bodyH} fill={color} rx={1} />
              </g>
            )
          })}

          <path d={obiPath} fill="none" stroke={COLORS.blue} strokeWidth={1.25} strokeOpacity={0.9} />

          {markers.map((m, i) => {
            const c = candles[m.index]
            if (!c) return null
            const cx = m.index * step + step / 2
            const s = 5
            if (m.side === 'buy') {
              const ty = y(c.low) + 8
              return (
                <polygon
                  key={i}
                  points={`${cx},${ty} ${cx - s},${ty + s * 1.6} ${cx + s},${ty + s * 1.6}`}
                  fill={COLORS.green}
                />
              )
            }
            const ty = y(c.high) - 8
            return (
              <polygon
                key={i}
                points={`${cx},${ty} ${cx - s},${ty - s * 1.6} ${cx + s},${ty - s * 1.6}`}
                fill={COLORS.red}
              />
            )
          })}

          <line
            x1={0}
            x2={chartW}
            y1={y(last.close)}
            y2={y(last.close)}
            stroke={last.close >= last.open ? COLORS.green : COLORS.red}
            strokeDasharray="2 3"
            strokeWidth={1}
          />
          <rect
            x={chartW + 2}
            y={y(last.close) - 8}
            width={axisW - 4}
            height={16}
            rx={3}
            fill={last.close >= last.open ? COLORS.green : COLORS.red}
          />
          <text
            x={chartW + 7}
            y={y(last.close) + 3.5}
            fill="#fff"
            fontSize={10}
            fontWeight={700}
            fontFamily="ui-monospace, monospace"
          >
            {last.close.toFixed(4)}
          </text>
        </svg>
      )}
    </div>
  )
}

function PriceChart({
  candles,
  markers,
  className,
}: {
  candles: Candle[]
  markers: Marker[]
  className?: string
}) {
  const [tf, setTf] = useState<(typeof TIMEFRAMES)[number]>('1s')
  const last = candles[candles.length - 1]
  const first = candles[0]
  const change = ((last.close - first.open) / first.open) * 100

  return (
    <Panel
      title={`XRP/USDT · ${tf}`}
      className={className}
      action={
        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-3 font-mono text-[11px] lg:flex">
            <span className="flex items-center gap-1 text-[#7d8590]">
              <span className="h-0.5 w-3 bg-[#58a6ff]" aria-hidden="true" />
              OBI <span className="text-[#58a6ff] tabular-nums">{last.obi >= 0 ? '+' : ''}{last.obi.toFixed(2)}</span>
            </span>
            <span className={cn('tabular-nums', change >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]')}>
              {change >= 0 ? '+' : ''}
              {change.toFixed(2)}%
            </span>
          </div>
          <div role="group" aria-label="Timeframe" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
            {TIMEFRAMES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTf(t)}
                aria-pressed={tf === t}
                className={cn(
                  'rounded px-2 py-0.5 font-mono text-[11px] transition hover:brightness-125',
                  tf === t ? 'bg-[#21262d] text-[#e6edf3]' : 'text-[#7d8590] hover:text-[#e6edf3]',
                )}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <CandleChart candles={candles} markers={markers} />
    </Panel>
  )
}

/* ---------------- Signal panel ---------------- */

function SignalRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-[#21262d] py-1.5 text-xs last:border-b-0">
      <dt className="text-[#7d8590]">{label}</dt>
      <dd className="font-mono">{children}</dd>
    </div>
  )
}

function SignalPanel({ obi, confidence, rsi7 }: { obi: number; confidence: number; rsi7: number }) {
  const confColor = confidence > 70 ? COLORS.green : confidence >= 40 ? COLORS.yellow : COLORS.red
  const action = confidence > 70 && obi > 0 ? 'BUY' : confidence > 70 && obi < 0 ? 'SELL' : 'HOLD'
  const actionColor = action === 'BUY' ? COLORS.green : action === 'SELL' ? COLORS.red : COLORS.yellow
  const obiUp = obi >= 0

  return (
    <Panel title="Signal Panel">
      <dl className="flex flex-col">
        <SignalRow label="OBI">
          <span className="flex items-center gap-1 tabular-nums" style={{ color: obiUp ? COLORS.green : COLORS.red }}>
            {obiUp ? '▲' : '▼'} {obiUp ? '+' : ''}
            {obi.toFixed(2)}
          </span>
        </SignalRow>
        <SignalRow label="RSI(7)">
          <span className="tabular-nums text-[#e6edf3]">{rsi7.toFixed(1)}</span>
        </SignalRow>
        <SignalRow label="RSI(14)">
          <span className="tabular-nums text-[#e6edf3]">54.1</span>
        </SignalRow>
        <SignalRow label="EMA(20)">
          <span className="text-[#26a69a]">above price</span>
        </SignalRow>
        <SignalRow label="EMA(50)">
          <span className="text-[#ef5350]">below price</span>
        </SignalRow>
        <SignalRow label="Volume">
          <span className="font-bold text-[#d29922]">SPIKE</span>
        </SignalRow>
        <SignalRow label="MACD">
          <span className="text-[#26a69a]">bullish cross</span>
        </SignalRow>
      </dl>

      <div className="my-3 border-t border-[#21262d]" />

      <div className="flex flex-1 flex-col justify-center gap-3">
        <p className="font-mono text-3xl font-bold tabular-nums" style={{ color: confColor }} aria-live="polite">
          <span className="sr-only">Confidence </span>
          <span aria-hidden="true">CONFIDENCE: </span>
          {Math.round(confidence)}%
        </p>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#21262d]">
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${confidence}%`, backgroundColor: confColor }}
          />
        </div>
        <p
          className="flex w-fit items-center gap-2 rounded-md px-4 py-2 font-mono text-2xl font-bold"
          style={{ color: actionColor, backgroundColor: `${actionColor}33` }}
        >
          {action === 'BUY' && <TrendingUp className="size-5" aria-hidden="true" />}
          {action === 'SELL' && <TrendingDown className="size-5" aria-hidden="true" />}
          ACTION: {action}
        </p>
      </div>

      <p className="mt-2 font-mono text-[11px] text-[#7d8590]">Last signal: 04:23:02</p>
    </Panel>
  )
}

/* ---------------- Positions ---------------- */

type Position = {
  time: string
  side: 'BUY' | 'SELL'
  price: string
  qty: number
  filled: number
  pnl: string | null
  status: 'FILLED' | 'PARTIAL'
}

const POSITIONS: Position[] = [
  { time: '04:22:11', side: 'BUY', price: '0.5231', qty: 500, filled: 500, pnl: '+$0.84', status: 'FILLED' },
  { time: '04:22:45', side: 'SELL', price: '0.5233', qty: 500, filled: 500, pnl: '+$1.00', status: 'FILLED' },
  { time: '04:23:02', side: 'BUY', price: '0.5230', qty: 500, filled: 200, pnl: null, status: 'PARTIAL' },
]

function PositionsTable() {
  const headers = ['Time', 'Side', 'Price', 'Qty', 'Filled', 'PnL', 'Status']
  return (
    <Panel title="Positions & Orders">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[#21262d] text-[10px] uppercase tracking-wide text-[#7d8590]">
              {headers.map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono">
            {POSITIONS.map((p) => (
              <tr key={p.time} className="border-b border-[#21262d] last:border-b-0 hover:bg-[#21262d]/40">
                <td className="px-2 py-1.5 text-[#7d8590]">{p.time}</td>
                <td className={cn('px-2 py-1.5 font-bold', p.side === 'BUY' ? 'text-[#26a69a]' : 'text-[#ef5350]')}>
                  {p.side}
                </td>
                <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{p.price}</td>
                <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{p.qty}</td>
                <td className="px-2 py-1.5 tabular-nums text-[#e6edf3]">{p.filled}</td>
                <td className={cn('px-2 py-1.5 tabular-nums', p.pnl ? 'text-[#26a69a]' : 'text-[#7d8590]')}>
                  {p.pnl ?? '—'}
                </td>
                <td className="px-2 py-1.5">
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs font-semibold',
                      p.status === 'FILLED'
                        ? 'bg-[#26a69a]/20 text-[#26a69a]'
                        : 'bg-[#d29922]/20 text-[#d29922]',
                    )}
                  >
                    {p.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

/* ---------------- Stats ---------------- */

const STATS = [
  { label: 'PnL', value: '+$12.47', sub: '(2.4%)', color: COLORS.green, large: true },
  { label: 'Win Rate', value: '68%', color: COLORS.text },
  { label: 'Trades', value: '47', color: COLORS.text },
  { label: 'Max DD', value: '-1.1%', color: COLORS.red },
]

function StatsBar() {
  return (
    <section aria-label="Session statistics" className="grid min-h-0 grid-cols-2 gap-2 xl:grid-cols-1 xl:grid-rows-4">
      {STATS.map((s) => (
        <div
          key={s.label}
          className="flex min-h-0 items-center justify-between rounded-lg border border-[#21262d] bg-[#161b22] px-3 py-1.5"
        >
          <span className="text-[10px] uppercase tracking-wide text-[#7d8590]">{s.label}</span>
          <span
            className={cn('font-mono font-bold tabular-nums', s.large ? 'text-base' : 'text-sm')}
            style={{ color: s.color }}
          >
            {s.value}
            {s.sub && <span className="ml-1 text-xs font-medium">{s.sub}</span>}
          </span>
        </div>
      ))}
    </section>
  )
}

/* ---------------- Dashboard ---------------- */

export default function ScalperDashboard() {
  const randRef = useRef(seededRandom(42))
  const [running, setRunning] = useState(true)
  const [book, setBook] = useState<Book>(() => buildBook(seededRandom(7), MID_PRICE))
  const [candles, setCandles] = useState<Candle[]>(() => buildCandles(seededRandom(13), 40))
  const [markers, setMarkers] = useState<Marker[]>(INITIAL_MARKERS)
  const [confidence, setConfidence] = useState(78)
  const [rsi7, setRsi7] = useState(58.3)

  const obi = candles[candles.length - 1].obi

  useEffect(() => {
    if (!running) return
    const rand = randRef.current
    const id = setInterval(() => {
      setBook((prev) => {
        const shift = rand() < 0.15 ? (rand() < 0.5 ? -TICK : TICK) : 0
        const jitter = (l: Level) => ({
          price: l.price + shift,
          size: Math.max(200, Math.round(l.size * (0.85 + rand() * 0.3))),
        })
        return { asks: prev.asks.map(jitter), bids: prev.bids.map(jitter) }
      })
      setConfidence((c) => Math.max(20, Math.min(96, c + (rand() - 0.5) * 6)))
      setRsi7((r) => Math.max(20, Math.min(85, r + (rand() - 0.5) * 2)))
    }, 500)
    return () => clearInterval(id)
  }, [running])

  useEffect(() => {
    if (!running) return
    const rand = randRef.current
    const id = setInterval(() => {
      setCandles((prev) => {
        const last = prev[prev.length - 1]
        return [...prev.slice(1), nextCandle(rand, last.close, last.obi)]
      })
      setMarkers((prev) => {
        const shifted = prev.map((m) => ({ ...m, index: m.index - 1 })).filter((m) => m.index >= 0)
        if (rand() < 0.18) shifted.push({ index: 39, side: rand() < 0.55 ? 'buy' : 'sell' })
        return shifted
      })
    }, 1000)
    return () => clearInterval(id)
  }, [running])

  return (
    <main className="flex min-h-screen flex-col gap-2 bg-[#0d1117] p-2 text-[#e6edf3] xl:h-screen xl:overflow-hidden">
      <TopBar running={running} onToggle={() => setRunning((r) => !r)} />

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-[280px_1fr_320px]">
        <OrderBook book={book} />
        <PriceChart
          candles={candles}
          markers={markers}
          className="order-first md:col-span-2 xl:order-none xl:col-span-1"
        />
        <SignalPanel obi={obi} confidence={confidence} rsi7={rsi7} />
      </div>

      <div className="grid grid-cols-1 gap-2 xl:h-[180px] xl:shrink-0 xl:grid-cols-[1fr_280px]">
        <PositionsTable />
        <StatsBar />
      </div>
    </main>
  )
}
