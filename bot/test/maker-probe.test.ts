import { describe, expect, it } from 'vitest'
import {
  buyPrice,
  DEFAULT_CONFIG,
  MakerProbe,
  measureServerOffset,
  sellPrice,
  sign,
  SignedClient,
  statusLine,
  type BookTop,
  type MyTrade,
  type OpenOrder,
  type PairSpec,
  type PlaceReq,
  type ProbeConfig,
  type ProbeExchange,
} from '../tools/maker-probe.js'

describe('clock offset', () => {
  it('measures server − local at the midpoint of the round trip', async () => {
    const times = [1_000, 1_100]
    const fetchFn = (async () => new Response(JSON.stringify({ serverTime: 1_300 }), { status: 200 })) as unknown as typeof fetch
    expect(await measureServerOffset(fetchFn, () => times.shift()!)).toEqual({ offsetMs: 250, rttMs: 100 })
  })

  it('rounds the offset to whole ms when the round trip is odd (MEXC rejects fractional startTime)', async () => {
    const times = [1_000, 1_087]
    const fetchFn = (async () => new Response(JSON.stringify({ serverTime: 1_300 }), { status: 200 })) as unknown as typeof fetch
    const { offsetMs } = await measureServerOffset(fetchFn, () => times.shift()!)
    expect(Number.isInteger(offsetMs)).toBe(true)
    expect(offsetMs).toBe(257)
  })

  it('SignedClient uses an offset updated after construction', () => {
    const c = new SignedClient({ apiKey: 'k', apiSecret: 's', timeOffsetMs: 0 })
    expect(c.buildQuery({}, 5_000)).toMatch(/timestamp=5000&/)
    c.setTimeOffset(-262)
    expect(c.timeOffsetMs).toBe(-262)
    expect(c.buildQuery({}, 5_000)).toMatch(/timestamp=4738&/)
  })
})

describe('signing', () => {
  // Vector computed independently with Python hmac AND `openssl dgst -sha256 -hmac` (both agree).
  const MSG = 'symbol=BTCUSDT&side=BUY&type=LIMIT&quantity=1&price=11&recvWindow=5000&timestamp=1644489390087'
  const SECRET = '45d0b3c26f2644f19bfb98b07741b2f5'
  const SIG = 'fd3e4e8543c5188531eb7279d68ae7d26a573d0fc5ab0d18eb692451654d837a'

  it('HMAC-SHA256 hex of the parameter string', () => {
    expect(sign(MSG, SECRET)).toBe(SIG)
  })

  it('builds params + recvWindow + timestamp, then appends the signature', () => {
    const c = new SignedClient({ apiKey: 'k', apiSecret: SECRET, recvWindow: 5000, timeOffsetMs: 0 })
    expect(c.buildQuery({ symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', quantity: 1, price: 11 }, 1644489390087)).toBe(`${MSG}&signature=${SIG}`)
  })

  it('sends the API key header and the signed query', async () => {
    const seen: { url: string; init: RequestInit }[] = []
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return new Response('[]', { status: 200 })
    }) as unknown as typeof fetch
    await new SignedClient({ apiKey: 'KEY', apiSecret: SECRET, fetchFn }).request('GET', '/api/v3/openOrders', { symbol: 'BNBUSD1' })
    expect(seen[0]!.url).toMatch(/^https:\/\/api\.mexc\.com\/api\/v3\/openOrders\?symbol=BNBUSD1&recvWindow=5000&timestamp=\d+&signature=[0-9a-f]{64}$/)
    expect((seen[0]!.init.headers as Record<string, string>)['X-MEXC-APIKEY']).toBe('KEY')
  })
})

describe('pricing', () => {
  it('buy: fair − margin, but never at or above ask − 1 tick', () => {
    expect(buyPrice(100, { bid: 99, ask: 101 }, 15, 2)).toBe(99.85)
    expect(buyPrice(100, { bid: 99, ask: 99.8 }, 15, 2)).toBe(99.79)
  })
  it('sell: fair + margin, but never at or below bid + 1 tick', () => {
    expect(sellPrice(100, { bid: 99, ask: 101 }, 15, 2)).toBe(100.15)
    expect(sellPrice(100, { bid: 100.2, ask: 101 }, 15, 2)).toBe(100.21)
  })
})

/* ---------------- fake exchange + fake clock ---------------- */

const BNB: PairSpec = { symbol: 'BNBUSD1', base: 'BNB', quote: 'USD1', baseLeg: 'BNBUSDT', quoteLeg: 'USD1USDT', priceDecimals: 2, qtyDecimals: 4, minNotional: 1 }

class FakeExchange implements ProbeExchange {
  books: Record<string, BookTop> = {
    BNBUSD1: { bid: 738.91, ask: 745.93 },
    BNBUSDT: { bid: 742.0, ask: 742.1 },
    USD1USDT: { bid: 0.9999, ask: 1.0001 },
  }
  placed: PlaceReq[] = []
  cancelled: string[] = []
  open = new Map<string, OpenOrder & { symbol: string }>()
  trades: (MyTrade & { symbol: string })[] = []
  signedCalls = 0
  failMyTrades = false
  balances: Record<string, number> = {}
  /** The next placement registers the order but throws, like a timeout after the exchange accepted it. */
  placeTimesOutButLands = false
  private oid = 1

  async bookTop(s: string) {
    const b = this.books[s]
    if (!b) throw new Error(`no book ${s}`)
    return b
  }
  async publicTrades() {
    return []
  }
  async placeLimitMaker(r: PlaceReq) {
    this.signedCalls++
    const orderId = String(this.oid++)
    this.placed.push(r)
    this.open.set(r.clientOrderId, { orderId, clientOrderId: r.clientOrderId, side: r.side, price: Number(r.price), origQty: Number(r.quantity), symbol: r.symbol })
    if (this.placeTimesOutButLands) {
      this.placeTimesOutButLands = false
      throw new Error('The operation was aborted due to timeout')
    }
    return { orderId }
  }
  async cancel(_s: string, id: string) {
    this.signedCalls++
    this.cancelled.push(id)
    this.open.delete(id)
  }
  async openOrders(s: string) {
    this.signedCalls++
    return [...this.open.values()].filter((o) => o.symbol === s)
  }
  async myTrades(s: string) {
    this.signedCalls++
    if (this.failMyTrades) throw new Error('boom')
    return this.trades.filter((t) => t.symbol === s)
  }
  async freeBalance(asset: string) {
    this.signedCalls++
    return this.balances[asset] ?? 0
  }
  /** Simulate the exchange filling an open order completely. */
  fill(clientOrderId: string, commission = 0) {
    const o = this.open.get(clientOrderId)!
    this.open.delete(clientOrderId)
    this.balances.BNB = (this.balances.BNB ?? 0) + (o.side === 'BUY' ? o.origQty : -o.origQty) - commission
    this.trades.push({ id: `t${this.trades.length}`, orderId: o.orderId, symbol: o.symbol, time: clock.t, price: o.price, qty: o.origQty, isBuyer: o.side === 'BUY', isMaker: true, commission, commissionAsset: 'BNB' })
  }
}

const clock = { t: 1_760_000_000_000 }

function makeProbe(ex: FakeExchange, over: Partial<ProbeConfig> = {}, hooks: { onSleep?: (t: number) => void } = {}) {
  const logs: string[] = []
  const statuses: unknown[] = []
  const cfg: ProbeConfig = { ...DEFAULT_CONFIG, live: true, durationMs: 120_000, pairs: [BNB], ...over }
  const probe = new MakerProbe(cfg, {
    ex,
    now: () => clock.t,
    sleep: async (ms) => {
      clock.t += Math.max(ms, 1)
      hooks.onSleep?.(clock.t)
    },
    log: (m) => logs.push(m),
    event: () => {},
    onStatus: (summary) => statuses.push(summary),
  })
  return { probe, logs, statuses }
}

describe('MakerProbe', () => {
  it('dry run never calls signed endpoints and only logs intended orders', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    const { probe, logs } = makeProbe(ex, { live: false, durationMs: 10_000 })
    const s = await probe.run()
    expect(ex.signedCalls).toBe(0)
    expect(ex.placed).toEqual([])
    expect(logs.some((l) => l.startsWith('DRY BUY BNBUSD1 0.0040 @ 740.93'))).toBe(true)
    expect(s.verdict).toBe('dry run (no verdict)')
  })

  it('live: places a post-only buy inside the spread, sells the filled inventory, cleans up on stop', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    let filled = false
    const { probe } = makeProbe(ex, { durationMs: 60_000 }, {
      onSleep: (t) => {
        // After ~5 s, the exchange fills our buy.
        const buy = [...ex.open.values()].find((o) => o.side === 'BUY')
        if (!filled && buy && t - 1_760_000_000_000 > 5_000) {
          filled = true
          ex.fill(buy.clientOrderId, 0.0000004)
        }
      },
    })
    const s = await probe.run()

    // fair = 742.05 / 1.0 → buy at min(742.05 × 0.9985, 745.93 − 0.01) = 740.93; qty floor(3 / 740.93, 4) = 0.0040
    expect(ex.placed[0]).toMatchObject({ symbol: 'BNBUSD1', side: 'BUY', price: '740.93', quantity: '0.0040' })
    // inventory 0.0040 − 0.0000004 fee → sellable 0.0039 at max(742.05 × 1.0015, 738.92) = 743.17
    const sell = ex.placed.find((p) => p.side === 'SELL')
    expect(sell).toMatchObject({ price: '743.17', quantity: '0.0039' })
    // cleanup: nothing of ours left open
    expect([...ex.open.values()].filter((o) => o.clientOrderId.startsWith('probe'))).toEqual([])
    expect(s.stopReason).toBe('duration elapsed')
    expect(s.totals.fills).toBe(1)
    expect(s.perPair[0]!.meanEdgeBps).toBeCloseTo(((742.05 - 740.93) / 742.05) * 1e4, 6)
  })

  it('respects the open-buy cap across pairs', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    const pairs: PairSpec[] = ['A', 'B', 'C', 'D', 'E'].map((x) => ({ ...BNB, symbol: `${x}USD1` }))
    for (const p of pairs) ex.books[p.symbol] = { bid: 738.91, ask: 745.93 }
    const { probe } = makeProbe(ex, { pairs, durationMs: 5_000, maxOpenBuyUsd: 12 })
    await probe.run()
    // $2.96 per order: 4 fit under $12, the 5th is skipped
    expect(ex.placed.filter((p) => p.side === 'BUY')).toHaveLength(4)
  })

  it('a transient error (like the 10:08 timeout) is skipped and the run completes', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    const { probe, logs } = makeProbe(ex, { durationMs: 120_000 }, {
      onSleep: (t) => {
        const el = t - 1_760_000_000_000
        ex.failMyTrades = el > 15_000 && el < 40_000 // ~25 s outage
      },
    })
    const s = await probe.run()
    expect(s.stopReason).toBe('duration elapsed')
    expect(s.complete).toBe(true)
    expect(logs.some((l) => l.startsWith('iteration error'))).toBe(true)
    expect(s.verdict).not.toMatch(/INCOMPLETE/)
  })

  it('a persistent error stops after the streak limit, cleans up, and is marked INCOMPLETE', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    const { probe, logs } = makeProbe(ex, { durationMs: 3_600_000, maxErrorStreakMs: 180_000 }, {
      onSleep: (t) => {
        if (t - 1_760_000_000_000 > 15_000) ex.failMyTrades = true
      },
    })
    const s = await probe.run()
    expect(s.stopReason).toMatch(/^errors persisted 18\d s: boom/)
    expect(s.complete).toBe(false)
    expect(s.verdict).toMatch(/^INCOMPLETE \(stopped: errors persisted/)
    expect(ex.open.size).toBe(0)
    expect(logs).toContain('cleanup: no probe orders remain open')
  })

  it('offers coins already held for sale at start, capped at $6 per pair', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    ex.balances.BNB = 1 // far more than the cap: only ~$6 worth may be touched
    const { probe, logs } = makeProbe(ex, { durationMs: 5_000 })
    const s = await probe.run()
    // $6 / 742.05 → 0.0080 BNB (floored to 4 decimals)
    expect(s.perPair[0]!.startingInventoryBase).toBe(0.008)
    expect(ex.placed.find((p) => p.side === 'SELL')).toMatchObject({ quantity: '0.0080', price: '743.17' })
    expect(ex.placed.some((p) => p.side === 'BUY')).toBe(false) // inventory already at the cap
    expect(logs.some((l) => l.startsWith('starting inventory BNBUSD1: 0.008 BNB'))).toBe(true)
  })

  it('adopts an order whose placement timed out but reached the exchange', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    ex.placeTimesOutButLands = true
    const { probe, logs } = makeProbe(ex, { durationMs: 70_000 })
    await probe.run()
    expect(logs.some((l) => l.startsWith('adopted unknown probe order'))).toBe(true)
    expect(ex.open.size).toBe(0) // the adopted order is cancelled at cleanup like any other
  })

  it('never places anything but LIMIT_MAKER (the only order call hard-codes it)', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../tools/maker-probe.ts', import.meta.url), 'utf8')
    expect(src.match(/type: '([A-Z_]+)'/g)).toEqual(["type: 'LIMIT_MAKER'"])
  })

  it('emits a STATUS line and a summary every 60 s, plus a final one', async () => {
    clock.t = 1_760_000_000_000
    const ex = new FakeExchange()
    const { probe, logs, statuses } = makeProbe(ex, { durationMs: 185_000 })
    await probe.run()
    const lines = logs.filter((l) => l.startsWith('STATUS '))
    expect(lines.length).toBe(4) // at ~60 s, ~120 s, ~180 s, and the final one
    expect(statuses).toHaveLength(4)
    expect(lines[0]).toMatch(/^STATUS 00:01:0\d \| fills 0 \(\$0\.00\) \| interception n\/a \| net edge n\/a bps \| proj n\/a\/day \| open: BUY BNBUSD1 0\.004@740\.93$/)
    expect(lines.at(-1)).toMatch(/open: none$/) // after cleanup
  })
})

describe('statusLine', () => {
  it('formats running totals and open orders', () => {
    const s = {
      hours: 1 + 2 / 60,
      totals: { fills: 3, ourFilledUsd: 8.7, eligiblePrintUsd: 40, interceptionPct: 21.75, meanNetEdgeBps: 11.24, projectedUsdPerDay: 4.1 },
    } as unknown as Parameters<typeof statusLine>[0]
    expect(statusLine(s, [{ side: 'BUY', symbol: 'SOLUSD1', qty: 0.02, price: 110.08 }])).toBe(
      'STATUS 01:02:00 | fills 3 ($8.70) | interception 21.8% | net edge +11.2 bps | proj $4.10/day | open: BUY SOLUSD1 0.02@110.08',
    )
  })
})
