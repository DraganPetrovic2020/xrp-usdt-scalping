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
