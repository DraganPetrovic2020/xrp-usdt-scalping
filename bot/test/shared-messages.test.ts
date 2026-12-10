import { describe, expect, it } from 'vitest'
import { CommandSchema, DecimalStringSchema, ServerEventSchema, type ServerEvent } from '@xrp/shared'

describe('DecimalStringSchema', () => {
  it.each(['0', '12', '-0.0001', '0.5231', '1000000.123456789'])('accepts %s', (s) => {
    expect(DecimalStringSchema.safeParse(s).success).toBe(true)
  })

  it.each(['', '1e-4', '+1', '.5', '1.', 'NaN', 'Infinity', '0x10', ' 1'])('rejects %j', (s) => {
    expect(DecimalStringSchema.safeParse(s).success).toBe(false)
  })
})

describe('ServerEventSchema', () => {
  it('round-trips a milestone-1 snapshot through JSON', () => {
    const ev: ServerEvent = {
      type: 'snapshot',
      seq: 41,
      ts: 1_760_000_000_000,
      conn: 'live',
      mid: '2.53455',
      spread: '0.0001',
      book: {
        bids: [{ price: '2.5345', qty: '1200.5' }],
        asks: [{ price: '2.5346', qty: '880' }],
      },
      signal: null,
    }
    expect(ServerEventSchema.parse(JSON.parse(JSON.stringify(ev)))).toEqual(ev)
  })

  it('accepts a snapshot before the book is synced', () => {
    const r = ServerEventSchema.safeParse({
      type: 'snapshot', seq: 0, ts: 1, conn: 'syncing', mid: null, spread: null,
      book: { bids: [], asks: [] }, signal: null,
    })
    expect(r.success).toBe(true)
  })

  it('rejects numeric decimals on the wire', () => {
    const r = ServerEventSchema.safeParse({
      type: 'stats', pnl: 12.47, pnlPct: '2.4', winRate: '68', trades: 47, maxDdPct: '-1.1', uptimeS: 10,
    })
    expect(r.success).toBe(false)
  })

  it('rejects unknown event types', () => {
    expect(ServerEventSchema.safeParse({ type: 'nope' }).success).toBe(false)
  })
})

describe('CommandSchema', () => {
  it('parses setMode', () => {
    expect(CommandSchema.parse({ cmd: 'setMode', mode: 'live' })).toEqual({ cmd: 'setMode', mode: 'live' })
  })

  it('rejects an invalid mode', () => {
    expect(CommandSchema.safeParse({ cmd: 'setMode', mode: 'yolo' }).success).toBe(false)
  })
})

describe('probe v3 events', () => {
  const probe = {
    type: 'probe',
    seq: 3,
    ts: 1_760_000_000_000,
    mode: 'live',
    running: true,
    stopReason: null,
    startedAt: 1_760_000_000_000,
    durationMs: 14_400_000,
    targetRoundTrips: 30,
    streams: { market: true, private: true },
    hedge: { symbol: 'XRPUSDT', bid: '1.3612', ask: '1.3613' },
    pairs: [
      {
        symbol: 'XRPUSD1',
        quoteAsset: 'USD1',
        fair: '1.360901',
        bid: '1.3590',
        ask: '1.3640',
        quotes: [{ side: 'BUY', price: '1.3602', qty: '1.47', edgeBps: '5.15', state: 'open' }],
      },
    ],
    exposure: { xrp: '0', usd: '0', maxUsd: '3.98', blocked: false },
    balances: { USDT: '10.5', XRP: '5.93' },
    totals: {
      quoteFills: 2,
      roundTrips: 2,
      realizedUsd: '0.0007',
      meanPnlBps: '1.72',
      meanEdgeAtFillBps: '3.92',
      meanHedgeSlippageBps: '0.73',
      hedgeDelayP50Ms: 143,
      raceLost: 1,
      hedgeFailures: 0,
      rebalances: 1,
      placements: 42,
      cancels: 38,
    },
    verdict: 'INCOMPLETE',
  } as const

  it('round-trips a probe snapshot, a round trip and the connect history through JSON', () => {
    const rt = { type: 'roundTrip', ts: 1, symbol: 'XRPUSDC', side: 'BUY', usd: '1.99', pnlUsd: '-0.0005', pnlBps: '-2.61', edgeAtFillBps: '-0.77', hedgeSlippageBps: '1.11', hedgeDelayMs: 486, raceLost: true } as const
    const fill = { type: 'ownFill', ts: 1, kind: 'hedge', symbol: 'XRPUSDT', side: 'SELL', price: '1.3551', qty: '1.47' } as const
    const hist = { type: 'probeHistory', points: [{ ts: 1, mid: '1.36125' }], roundTrips: [rt], fills: [fill], logs: [{ type: 'log', level: 'info', msg: 'hi', ts: 1 }] } as const
    for (const ev of [probe, rt, fill, hist]) expect(ServerEventSchema.parse(JSON.parse(JSON.stringify(ev)))).toEqual(ev)
  })

  it('accepts a snapshot from an older bot without the cancel count', () => {
    const { cancels: _omit, ...older } = probe.totals
    expect(ServerEventSchema.safeParse({ ...probe, totals: older }).success).toBe(true)
  })

    it('rejects a snapshot with a numeric price', () => {
    const bad = { ...probe, hedge: { symbol: 'XRPUSDT', bid: 1.3612, ask: '1.3613' } }
    expect(ServerEventSchema.safeParse(bad).success).toBe(false)
  })
})

describe('bot service protocol', () => {
  it('start carries a mode and bounded hours / round trips', () => {
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper' }).success).toBe(true)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'live', hours: 4, roundTrips: 30 }).success).toBe(true)
    expect(CommandSchema.safeParse({ cmd: 'start' }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', hours: 0 }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', roundTrips: 1.5 }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', orderUsd: 5 }).success).toBe(true)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', orderUsd: 1 }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', orderUsd: 51 }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', pairs: ['XRPUSD1'] }).success).toBe(true)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', hours: 168, roundTrips: 10_000 }).success).toBe(true)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', hours: 168.5 }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', roundTrips: 10_001 }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', pairs: [] }).success).toBe(false)
    expect(CommandSchema.safeParse({ cmd: 'start', mode: 'paper', pairs: ['XRPEUR'] }).success).toBe(false)
  })

  it('round-trips a service event', () => {
    const ev = {
      type: 'service',
      state: 'running',
      allowLive: false,
      commandsEnabled: true,
      run: { mode: 'paper', hours: 4, roundTrips: 30, startedAt: 1, pid: 1234, adopted: false },
      lastRun: { mode: 'paper', startedAt: 0, endedAt: 1, exitCode: 0, verdict: 'paper run (no verdict)', error: null },
    } as const
    expect(ServerEventSchema.parse(JSON.parse(JSON.stringify(ev)))).toEqual(ev)
  })
})
