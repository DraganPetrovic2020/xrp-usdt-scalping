'use client'

import { useEffect } from 'react'
import { CommandResultSchema, ServerEventSchema, type Command, type CommandResult, type Mode } from '@xrp/shared'
import { useBot } from '@/lib/bot-store'

const EVENT_TYPES = ['hello', 'service', 'probeHistory', 'probe', 'roundTrip', 'ownFill', 'probeOrder', 'log'] as const
const STALE_AFTER_MS = 5_000

/** Connects to the bot's live stream (via the same-origin /api/bot/stream) for as long as the component is mounted. */
export function useBotStream(): void {
  useEffect(() => {
    const { apply, setLink } = useBot.getState()
    const es = new EventSource('/api/bot/stream')
    es.onopen = () => setLink('open')
    // EventSource reconnects by itself; until then the bot is shown as unreachable.
    es.onerror = () => setLink('down')
    const onMessage = (e: MessageEvent<string>) => {
      const parsed = ServerEventSchema.safeParse(JSON.parse(e.data))
      if (parsed.success) apply(parsed.data)
      else console.warn('dashboard: dropped an invalid event', parsed.error.issues)
    }
    for (const t of EVENT_TYPES) es.addEventListener(t, onMessage)
    const watchdog = setInterval(() => {
      const s = useBot.getState()
      if (s.link === 'open' && Date.now() - s.lastEventAt > STALE_AFTER_MS) setLink('stale')
    }, 1_000)
    return () => {
      clearInterval(watchdog)
      es.close()
    }
  }, [])
}

async function sendCommand(cmd: Command): Promise<CommandResult> {
  try {
    const res = await fetch('/api/bot/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) })
    const parsed = CommandResultSchema.safeParse(await res.json())
    return parsed.success ? parsed.data : { ok: false, error: `unexpected reply (HTTP ${res.status})` }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}

export const sendStop = () => sendCommand({ cmd: 'stop' })

export const sendStart = (mode: Mode, hours: number, roundTrips: number) => sendCommand({ cmd: 'start', mode, hours, roundTrips })
