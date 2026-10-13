'use client'

import { create } from 'zustand'
import type { HelloEvent, LogEvent, OwnFillEvent, ProbeOrderEvent, ProbeSnapshotEvent, RoundTripEvent, ServerEvent, ServiceEvent } from '@xrp/shared'

/** `open`: events are flowing. `stale`: connected but no snapshot for a while. `down`: no connection to the bot. */
export type Link = 'connecting' | 'open' | 'stale' | 'down'

export interface MidPoint {
  ts: number
  mid: number
}

interface BotState {
  link: Link
  hello: HelloEvent | null
  /** The bot service: idle / starting / running / stopping, current and last run. */
  service: ServiceEvent | null
  /** The latest snapshot of the current (or, when idle, the last) run. */
  probe: ProbeSnapshotEvent | null
  points: MidPoint[]
  roundTrips: RoundTripEvent[]
  fills: OwnFillEvent[]
  /** Every order action: quotes placed / cancelled / filled, hedges, rebalances. */
  orders: ProbeOrderEvent[]
  logs: LogEvent[]
  lastEventAt: number
  setLink: (link: Link) => void
  apply: (ev: ServerEvent) => void
}

const POINTS_MAX = 60 * 60 // one per second, one hour
const LIST_MAX = 500
const LOGS_MAX = 300
const ORDERS_MAX = 1_000

const capped = <T,>(xs: T[], max: number) => (xs.length > max ? xs.slice(xs.length - max) : xs)

export const useBot = create<BotState>((set) => ({
  link: 'connecting',
  hello: null,
  service: null,
  probe: null,
  points: [],
  roundTrips: [],
  fills: [],
  orders: [],
  logs: [],
  lastEventAt: 0,
  setLink: (link) => set({ link }),
  apply: (ev) =>
    set((s) => {
      const now = Date.now()
      switch (ev.type) {
        case 'hello':
          return { hello: ev, lastEventAt: now }
        case 'service':
          // The service is the heartbeat while no run is active, so it also keeps the link "open".
          return { service: ev, link: 'open', lastEventAt: now }
        case 'probeHistory':
          // A (re)connect: the bot's backlog replaces whatever we had.
          return {
            points: ev.points.map((p) => ({ ts: p.ts, mid: Number(p.mid) })),
            roundTrips: ev.roundTrips,
            fills: ev.fills,
            orders: ev.orders ?? [],
            logs: ev.logs,
            lastEventAt: now,
          }
        case 'probe': {
          const bid = ev.hedge.bid === null ? null : Number(ev.hedge.bid)
          const ask = ev.hedge.ask === null ? null : Number(ev.hedge.ask)
          const last = s.points.at(-1)
          const points = bid !== null && ask !== null && (!last || ev.ts - last.ts >= 1_000) ? capped([...s.points, { ts: ev.ts, mid: (bid + ask) / 2 }], POINTS_MAX) : s.points
          return { probe: ev, points, link: 'open', lastEventAt: now }
        }
        case 'roundTrip':
          return { roundTrips: capped([...s.roundTrips, ev], LIST_MAX), lastEventAt: now }
        case 'probeOrder':
          return { orders: capped([...s.orders, ev], ORDERS_MAX), lastEventAt: now }
        case 'ownFill':
          return { fills: capped([...s.fills, ev], LIST_MAX), lastEventAt: now }
        case 'log':
          return { logs: capped([...s.logs, ev], LOGS_MAX), lastEventAt: now }
        default:
          return { lastEventAt: now }
      }
    }),
}))
