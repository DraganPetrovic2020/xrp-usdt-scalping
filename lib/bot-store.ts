'use client'

import { create } from 'zustand'
import type { HelloEvent, HoldingsEvent, LogEvent, OwnFillEvent, ProbeOrderEvent, ProbeSample, ProbeSnapshotEvent, RoundTripEvent, ServerEvent, ServiceEvent } from '@xrp/shared'

/** `open`: events are flowing. `stale`: connected but no snapshot for a while. `down`: no connection to the bot. */
export type Link = 'connecting' | 'open' | 'stale' | 'down'

/** One pair at one second, as numbers for the charts (null = no value at that moment). */
export interface PairSample {
  bid: number | null
  ask: number | null
  fair: number | null
  /** Our resting buy / sell quote (null = none on the book). */
  quoteBid: number | null
  quoteAsk: number | null
}

/** All watched pairs at one second. */
export interface Sample {
  ts: number
  hedgeBid: number | null
  hedgeAsk: number | null
  pairs: Record<string, PairSample>
}

const n = (x: string | null | undefined) => (x === null || x === undefined ? null : Number(x))

function fromWire(w: ProbeSample): Sample {
  return {
    ts: w.ts,
    hedgeBid: n(w.hedge.bid),
    hedgeAsk: n(w.hedge.ask),
    pairs: Object.fromEntries(w.pairs.map((p) => [p.symbol, { bid: n(p.bid), ask: n(p.ask), fair: n(p.fair), quoteBid: n(p.quoteBid), quoteAsk: n(p.quoteAsk) }])),
  }
}

function fromSnapshot(ev: ProbeSnapshotEvent): Sample {
  const quote = (p: ProbeSnapshotEvent['pairs'][number], side: 'BUY' | 'SELL') => n(p.quotes.find((q) => q.side === side && q.state === 'open')?.price)
  return {
    ts: ev.ts,
    hedgeBid: n(ev.hedge.bid),
    hedgeAsk: n(ev.hedge.ask),
    pairs: Object.fromEntries(ev.pairs.map((p) => [p.symbol, { bid: n(p.bid), ask: n(p.ask), fair: n(p.fair), quoteBid: quote(p, 'BUY'), quoteAsk: quote(p, 'SELL') }])),
  }
}

interface BotState {
  link: Link
  hello: HelloEvent | null
  /** The bot service: idle / starting / running / stopping, current and last run. */
  service: ServiceEvent | null
  /** What the MEXC account holds (read by the service, with or without a run). */
  holdings: HoldingsEvent | null
  /** The latest snapshot of the current (or, when idle, the last) run. */
  probe: ProbeSnapshotEvent | null
  /** About one per second, for the per-pair charts (newest last). */
  samples: Sample[]
  roundTrips: RoundTripEvent[]
  fills: OwnFillEvent[]
  /** Every order action: quotes placed / cancelled / filled, hedges, rebalances. */
  orders: ProbeOrderEvent[]
  logs: LogEvent[]
  lastEventAt: number
  setLink: (link: Link) => void
  apply: (ev: ServerEvent) => void
}

const SAMPLES_MAX = 60 * 60 // one per second, one hour
const LIST_MAX = 500
const LOGS_MAX = 300
const ORDERS_MAX = 1_000

const capped = <T,>(xs: T[], max: number) => (xs.length > max ? xs.slice(xs.length - max) : xs)

export const useBot = create<BotState>((set) => ({
  link: 'connecting',
  hello: null,
  service: null,
  holdings: null,
  probe: null,
  samples: [],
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
        case 'holdings':
          return { holdings: ev, lastEventAt: now }
        case 'probeHistory':
          // A (re)connect: the bot's backlog replaces whatever we had.
          return {
            // Older bots only send the hedge-pair mid: chart that alone.
            samples: ev.samples ? ev.samples.map(fromWire) : ev.points.map((p) => ({ ts: p.ts, hedgeBid: Number(p.mid), hedgeAsk: Number(p.mid), pairs: {} })),
            roundTrips: ev.roundTrips,
            fills: ev.fills,
            orders: ev.orders ?? [],
            logs: ev.logs,
            lastEventAt: now,
          }
        case 'probe': {
          const last = s.samples.at(-1)
          const samples = !last || ev.ts - last.ts >= 1_000 ? capped([...s.samples, fromSnapshot(ev)], SAMPLES_MAX) : s.samples
          return { probe: ev, samples, link: 'open', lastEventAt: now }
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
