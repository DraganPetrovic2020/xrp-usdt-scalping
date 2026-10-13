'use client'

import { useEffect, useState } from 'react'
import { Activity, Power } from 'lucide-react'
import { sendStop } from '@/lib/bot-client'
import { useBot, type Link } from '@/lib/bot-store'
import { cn } from '@/lib/utils'
import { duration } from './ui'

const LINK_LABEL: Record<Link, { text: string; color: string }> = {
  connecting: { text: 'CONNECTING', color: '#7d8590' },
  open: { text: 'CONNECTED', color: '#26a69a' },
  stale: { text: 'NO DATA', color: '#d29922' },
  down: { text: 'BOT NOT RUNNING', color: '#ef5350' },
}

function Dot({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="flex items-center gap-1 font-mono text-[11px] text-[#7d8590]">
      <span className={cn('size-2 rounded-full', on ? 'bg-[#26a69a]' : 'bg-[#ef5350]')} aria-hidden="true" />
      {label}
      <span className="sr-only">{on ? 'up' : 'down'}</span>
    </span>
  )
}

export function TopBar() {
  const link = useBot((s) => s.link)
  const probe = useBot((s) => s.probe)
  const [now, setNow] = useState(() => Date.now())
  const [stopState, setStopState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(id)
  }, [])

  const connected = link === 'open' || link === 'stale'
  const running = connected && probe?.running === true
  const status = LINK_LABEL[link]
  const elapsed = probe ? now - probe.startedAt : 0
  const target = probe?.targetRoundTrips ?? 0

  const onStop = async () => {
    if (!window.confirm('Stop the bot? It will cancel all quotes, flatten any exposure and finish the run.')) return
    setStopState({ busy: true, error: null })
    const r = await sendStop()
    setStopState({ busy: false, error: r.ok ? null : r.error })
  }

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
          </span>
        </span>
        {probe && connected && (
          <span
            className={cn(
              'rounded px-2 py-0.5 font-mono text-[11px] font-bold',
              probe.mode === 'live' ? 'bg-[#da3633]/20 text-[#f85149]' : 'bg-[#58a6ff]/15 text-[#58a6ff]',
            )}
          >
            {probe.mode === 'live' ? 'LIVE — REAL ORDERS' : 'PAPER'}
          </span>
        )}
        {probe && connected && (
          <span className="flex items-center gap-3">
            <Dot on={probe.streams.market} label="market" />
            <Dot on={probe.streams.private} label="fills" />
          </span>
        )}
      </div>

      {probe && connected && (
        <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-[#7d8590]">
          <span>
            Run <span className="tabular-nums text-[#e6edf3]">{duration(elapsed)}</span> /{' '}
            <span className="tabular-nums">{duration(probe.durationMs)}</span>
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

      <div className="flex items-center gap-3">
        {stopState.error && (
          <span role="alert" className="max-w-[320px] text-xs text-[#f85149]">
            {stopState.error}
          </span>
        )}
        <button
          type="button"
          onClick={onStop}
          disabled={!running || stopState.busy}
          className="flex items-center gap-2 rounded-md bg-[#da3633] px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-[#f85149] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#58a6ff] disabled:cursor-not-allowed disabled:bg-[#21262d] disabled:text-[#7d8590]"
        >
          <Power className="size-4" aria-hidden="true" />
          {stopState.busy ? 'STOPPING…' : probe && connected && !probe.running ? 'STOPPED' : 'STOP BOT'}
        </button>
      </div>
    </header>
  )
}
