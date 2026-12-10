'use client'

import { useEffect, useState } from 'react'
import { Activity, Play, Power } from 'lucide-react'
import { MAX_ROUND_TRIPS, MAX_RUN_HOURS, type Mode, type QuotePair } from '@xrp/shared'
import { sendStart, sendStop } from '@/lib/bot-client'
import { useBot, type Link } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { clock, duration } from './ui'

const LINK_LABEL: Record<Link, { text: string; color: string }> = {
  connecting: { text: 'CONNECTING', color: '#7d8590' },
  open: { text: 'CONNECTED', color: '#26a69a' },
  stale: { text: 'NO DATA', color: '#d29922' },
  down: { text: 'SERVICE NOT RUNNING', color: '#ef5350' },
}

const SERVICE_LABEL = { idle: 'IDLE', starting: 'STARTING…', running: 'RUNNING', stopping: 'STOPPING…' } as const

function Dot({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="flex items-center gap-1 font-mono text-[11px] text-[#7d8590]">
      <span className={cn('size-2 rounded-full', on ? 'bg-[#26a69a]' : 'bg-[#ef5350]')} aria-hidden="true" />
      {label}
      <span className="sr-only">{on ? 'up' : 'down'}</span>
    </span>
  )
}

/** An ON/OFF switch for a run setting. */
function Toggle({ label, ariaLabel, title, on, onChange }: { label: string; ariaLabel: string; title: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className="flex items-center gap-1.5 font-mono text-[11px] text-[#7d8590]" title={title}>
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={ariaLabel}
        onClick={() => onChange(!on)}
        className={cn(
          'rounded px-2 py-1 font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff]',
          on ? 'bg-[#d29922] text-[#0d1117]' : 'border border-[#21262d] text-[#7d8590] hover:text-[#e6edf3]',
        )}
      >
        {on ? 'ON' : 'OFF'}
      </button>
    </span>
  )
}

function NumberField({ label, value, onChange, min, max, step }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step: number }) {
  return (
    <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#7d8590]">
      {label}
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-16 rounded border border-[#21262d] bg-[#0d1117] px-1.5 py-1 text-right text-[#e6edf3] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff]"
      />
    </label>
  )
}

/** Start (paper or live) when the service is idle; Stop while a run is active. */
function RunControls() {
  const link = useBot((s) => s.link)
  const service = useBot((s) => s.service)
  const [mode, setMode] = useState<Mode>('paper')
  const [roundTrips, setRoundTrips] = useState(30)
  const [hours, setHours] = useState(4)
  const [orderUsd, setOrderUsd] = useState(2)
  const [guard, setGuard] = useState(false)
  const [earlyWarning, setEarlyWarning] = useState(false)
  const [quietHourly, setQuietHourly] = useState(false)
  const [pairs, setPairs] = useState<'both' | 'usd1'>('both')
  const pairList: QuotePair[] = pairs === 'usd1' ? ['XRPUSD1'] : ['XRPUSD1', 'XRPUSDC']
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** In-page confirmation (browser pop-ups can be silently blocked, which would swallow the click). */
  const [confirming, setConfirming] = useState<'start' | 'stop' | null>(null)
  const [typed, setTyped] = useState('')

  // A pending confirmation expires, so a stray second click much later does nothing.
  useEffect(() => {
    if (!confirming) return
    const id = setTimeout(() => setConfirming(null), 15_000)
    return () => clearTimeout(id)
  }, [confirming])
  // Clear the "sent" notice once the service has moved on.
  useEffect(() => setNotice(null), [service?.state])

  const connected = link === 'open' || link === 'stale'
  if (!connected || !service) return null

  const valid = Number.isInteger(roundTrips) && roundTrips >= 0 && roundTrips <= MAX_ROUND_TRIPS && hours > 0 && hours <= MAX_RUN_HOURS && orderUsd >= 1.5 && orderUsd <= 50
  const canCommand = service.commandsEnabled

  const run = async (fn: () => ReturnType<typeof sendStop>, sent: string) => {
    setBusy(true)
    setError(null)
    setConfirming(null)
    setTyped('')
    const r = await fn()
    setBusy(false)
    if (r.ok) setNotice(sent)
    else setError(r.error)
  }

  const disabledReason = !canCommand ? 'Set the same BOT_CONTROL_TOKEN in bot/.env and .env.local to enable Start/Stop' : null
  const cancelBtn = (
    <button type="button" onClick={() => (setConfirming(null), setTyped(''))} className="rounded-md px-3 py-2 text-xs font-bold text-[#7d8590] hover:text-[#e6edf3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff]">
      Cancel
    </button>
  )
  const big = 'flex items-center gap-2 rounded-md px-4 py-2 text-sm font-bold text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff] disabled:cursor-not-allowed disabled:bg-[#21262d] disabled:text-[#7d8590]'

  return (
    <div className="flex flex-wrap items-center gap-3">
      {error && (
        <span role="alert" className="max-w-90 text-xs text-[#f85149]">
          {error}
        </span>
      )}
      {notice && !error && (
        <span role="status" className="max-w-90 text-xs text-[#26a69a]">
          {notice}
        </span>
      )}
      {disabledReason && <span className="max-w-75 text-[11px] text-[#d29922]">{disabledReason}</span>}

      {service.state === 'idle' ? (
        confirming === 'start' ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-[#21262d] px-2 py-1" role="group" aria-label="Confirm start">
            <span className={cn('max-w-80 text-xs', mode === 'live' ? 'font-bold text-[#f85149]' : 'text-[#e6edf3]')}>
              {mode === 'live' ? 'Start LIVE trading with real money?' : 'Start a PAPER run (no real orders)?'} {pairList.join(' + ')}, ${orderUsd} per quote, momentum guard {guard ? 'ON' : 'off'}, early warning {earlyWarning ? 'ON' : 'off'}, quiet window {quietHourly ? 'ON' : 'off'}, {roundTrips > 0 ? `until ${roundTrips} round trips, ` : ''}at most {hours} h.
            </span>
            {mode === 'live' && (
              <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#7d8590]">
                type LIVE
                <input
                  autoFocus
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  aria-label="Type LIVE to confirm"
                  className="w-16 rounded border border-[#da3633] bg-[#0d1117] px-1.5 py-1 text-[#e6edf3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f85149]"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => void run(() => sendStart(mode, hours, roundTrips, orderUsd, guard, pairList, earlyWarning, quietHourly), mode === 'live' ? 'Live run starting…' : 'Paper run starting…')}
              disabled={busy || (mode === 'live' && typed !== 'LIVE')}
              autoFocus={mode !== 'live'}
              className={cn(big, mode === 'live' ? 'bg-[#da3633] hover:bg-[#f85149]' : 'bg-[#238636] hover:bg-[#2ea043]')}
            >
              <Play className="size-4" aria-hidden="true" />
              {mode === 'live' ? 'CONFIRM START LIVE' : 'CONFIRM START PAPER'}
            </button>
            {cancelBtn}
          </div>
        ) : (
          <>
            <div role="radiogroup" aria-label="Mode" className="flex gap-1 rounded-md border border-[#21262d] p-0.5">
              {(['paper', 'live'] as const).map((m) => {
                const blocked = m === 'live' && !service.allowLive
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    disabled={blocked}
                    title={blocked ? 'Live is disabled: set ALLOW_LIVE=true in bot/.env and restart the service' : undefined}
                    onClick={() => setMode(m)}
                    className={cn(
                      'rounded px-2.5 py-1 font-mono text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-40',
                      mode === m ? (m === 'live' ? 'bg-[#da3633] text-white' : 'bg-[#58a6ff] text-[#0d1117]') : 'text-[#7d8590] hover:text-[#e6edf3]',
                    )}
                  >
                    {m.toUpperCase()}
                  </button>
                )
              })}
            </div>
            <NumberField label="Round trips" value={roundTrips} onChange={setRoundTrips} min={0} max={MAX_ROUND_TRIPS} step={1} />
            <NumberField label="Max h" value={hours} onChange={setHours} min={0.1} max={MAX_RUN_HOURS} step={0.5} />
            <NumberField label="Size $" value={orderUsd} onChange={setOrderUsd} min={1.5} max={50} step={0.5} />
            <span className="flex items-center gap-1.5 font-mono text-[11px] text-[#7d8590]">
              Pairs
              <span role="radiogroup" aria-label="Pairs" className="flex gap-0.5 rounded border border-[#21262d] p-0.5">
                {(
                  [
                    ['usd1', 'USD1', 'Quote XRPUSD1 only: no USDC needed'],
                    ['both', 'BOTH', 'Quote XRPUSD1 and XRPUSDC'],
                  ] as const
                ).map(([v, label, title]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={pairs === v}
                    title={title}
                    onClick={() => setPairs(v)}
                    className={cn(
                      'rounded px-1.5 py-0.5 font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff]',
                      pairs === v ? 'bg-[#58a6ff] text-[#0d1117]' : 'text-[#7d8590] hover:text-[#e6edf3]',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </span>
            </span>
            <Toggle
              label="Guard"
              ariaLabel="Momentum guard"
              title="Momentum guard: when XRPUSDT moves ≥ 2 bps within 1 s, pull our quotes on the side about to be hit for 2 s"
              on={guard}
              onChange={setGuard}
            />
            <Toggle
              label="Early warn"
              ariaLabel="Binance early warning"
              title="Binance early warning: when Binance XRPUSDT moves ≥ 2 bps within 200 ms, pull our quotes on that side for 5 s (no quoting while Binance is unreachable)"
              on={earlyWarning}
              onChange={setEarlyWarning}
            />
            <Toggle
              label="Quiet :00"
              ariaLabel="Hourly quiet window"
              title="Hourly quiet window: no quotes from HH:59:30 to HH:09:00, when the VPS network is unreliable (hedging continues)"
              on={quietHourly}
              onChange={setQuietHourly}
            />
            <button
              type="button"
              onClick={() => (setError(null), setConfirming('start'))}
              disabled={busy || !valid || !canCommand}
              className={cn(big, mode === 'live' ? 'bg-[#da3633] hover:bg-[#f85149]' : 'bg-[#238636] hover:bg-[#2ea043]')}
            >
              <Play className="size-4" aria-hidden="true" />
              {busy ? 'STARTING…' : mode === 'live' ? 'START LIVE' : 'START PAPER'}
            </button>
          </>
        )
      ) : confirming === 'stop' && service.state !== 'stopping' ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-[#da3633]/60 px-2 py-1" role="group" aria-label="Confirm stop">
          <span className="max-w-72 text-xs text-[#e6edf3]">Stop the run? It cancels all quotes, flattens any exposure and finishes.</span>
          <button type="button" autoFocus onClick={() => void run(sendStop, 'Stop sent — the bot is cancelling its quotes and flattening…')} disabled={busy} className={cn(big, 'bg-[#da3633] hover:bg-[#f85149]')}>
            <Power className="size-4" aria-hidden="true" />
            CONFIRM STOP
          </button>
          {cancelBtn}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (setError(null), setConfirming('stop'))}
          disabled={busy || service.state === 'stopping' || !canCommand}
          className={cn(big, 'bg-[#da3633] hover:bg-[#f85149]')}
        >
          <Power className="size-4" aria-hidden="true" />
          {service.state === 'stopping' || busy ? 'STOPPING…' : 'STOP'}
        </button>
      )}
    </div>
  )
}

export function TopBar() {
  const link = useBot((s) => s.link)
  const probe = useBot((s) => s.probe)
  const service = useBot((s) => s.service)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(id)
  }, [])

  const connected = link === 'open' || link === 'stale'
  const active = connected && service !== null && service.state !== 'idle'
  const status = LINK_LABEL[link]
  const mode = service?.run?.mode ?? probe?.mode
  const target = probe?.targetRoundTrips ?? 0
  const last = service?.lastRun

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-[#21262d] bg-[#161b22] px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider text-[#e6edf3] sm:text-base">
          <Activity className="size-4 text-[#58a6ff]" aria-hidden="true" />
          XRP CROSS-PAIR MAKER
        </h1>
        <span className="flex items-center gap-1.5 rounded-full border border-[#21262d] px-2 py-0.5" aria-live="polite">
          <span className={cn('size-2 rounded-full', link === 'open' && 'animate-pulse')} style={{ backgroundColor: status.color }} aria-hidden="true" />
          <span className="font-mono text-[11px] font-semibold" style={{ color: status.color }}>
            {status.text}
            {connected && service && ` · ${SERVICE_LABEL[service.state]}`}
          </span>
        </span>
        {active && mode && (
          <span className={cn('rounded px-2 py-0.5 font-mono text-[11px] font-bold', mode === 'live' ? 'bg-[#da3633]/20 text-[#f85149]' : 'bg-[#58a6ff]/15 text-[#58a6ff]')}>
            {mode === 'live' ? 'LIVE — REAL ORDERS' : 'PAPER'}
            {service?.run?.orderUsd !== undefined && ` · $${service.run.orderUsd}/quote`}
            {service?.run?.pairs !== undefined && service.run.pairs.length === 1 && ` · ${service.run.pairs[0]} only`}
            {service?.run?.guard !== undefined && ` · guard ${service.run.guard ? 'on' : 'off'}`}
            {service?.run?.earlyWarning !== undefined && ` · early warn ${service.run.earlyWarning ? 'on' : 'off'}`}
            {service?.run?.quietHourly && ' · quiet :00'}
            {service?.run?.adopted && ' (adopted)'}
          </span>
        )}
        {active && probe && (
          <span className="flex items-center gap-3">
            <Dot on={probe.streams.market} label="market" />
            <Dot on={probe.streams.private} label="fills" />
            {probe.streams.leader !== undefined && <Dot on={probe.streams.leader} label="binance" />}
          </span>
        )}
      </div>

      {active && probe && (
        <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-[#7d8590]">
          <span>
            Run <span className="tabular-nums text-[#e6edf3]">{duration(now - probe.startedAt)}</span> / <span className="tabular-nums">{duration(probe.durationMs)}</span>
          </span>
          {target > 0 && (
            <span className="flex items-center gap-2">
              Round trips{' '}
              <span className="tabular-nums text-[#e6edf3]">
                {probe.totals.roundTrips}/{target}
              </span>
              <span className="h-1.5 w-20 overflow-hidden rounded-full bg-[#21262d]" aria-hidden="true">
                <span className="block h-full rounded-full bg-[#58a6ff]" style={{ width: `${Math.min(100, (probe.totals.roundTrips / target) * 100)}%` }} />
              </span>
            </span>
          )}
          {!probe.running && probe.stopReason && <span className="text-[#d29922]">Stopping: {probe.stopReason}</span>}
        </div>
      )}

      {connected && service?.state === 'idle' && last && (
        <p className={cn('max-w-105 font-mono text-[11px]', last.error ? 'text-[#f85149]' : 'text-[#7d8590]')}>
          Last run: {last.mode.toUpperCase()} ended {clock(last.endedAt)}
          {last.verdict ? ` — ${last.verdict}` : ''}
          {last.error ? ` — ${last.error}` : ''}
        </p>
      )}
      {link === 'down' && (
        <p className="font-mono text-[11px] text-[#7d8590]">
          Start the service: <span className="text-[#e6edf3]">cd bot &amp;&amp; node --import tsx tools/bot-service.ts</span>
        </p>
      )}

      <RunControls />
    </header>
  )
}
