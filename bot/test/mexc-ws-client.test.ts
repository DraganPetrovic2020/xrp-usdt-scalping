import path from 'node:path'
import { fileURLToPath } from 'node:url'
import protobuf from 'protobufjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnState } from '@xrp/shared'
import type { RawFrame } from '../src/exchange/types.js'
import {
  backoffDelay,
  mexcSpotChannels,
  MexcWsClient,
  type MexcWsClientOptions,
  type PushMeta,
  type SocketCloseEvent,
  type SocketLike,
  type SocketMessageEvent,
} from '../src/exchange/mexc-spot/ws-client.js'
import type { DecodedPush } from '../src/exchange/mexc-spot/proto/decode.js'

/* ---------------- fixtures ---------------- */

const Wrapper = protobuf
  .loadSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/exchange/mexc-spot/proto/upstream/PushDataV3ApiWrapper.proto'),
  )
  .lookupType('PushDataV3ApiWrapper')

const [DEPTH_CH, DEALS_CH] = mexcSpotChannels('XRPUSDT', '100ms') as [string, string]

function depthFrame(from: number, to: number): Uint8Array {
  return Wrapper.encode(
    Wrapper.fromObject({
      channel: DEPTH_CH,
      symbol: 'XRPUSDT',
      sendTime: '1760000000000',
      publicAggreDepths: {
        asks: [{ price: '2.5346', quantity: '100' }],
        bids: [{ price: '2.5345', quantity: '200' }],
        eventType: DEPTH_CH,
        fromVersion: String(from),
        toVersion: String(to),
      },
    }),
  ).finish()
}

/* ---------------- fake WebSocket ---------------- */

/**
 * Copy exactly the view's bytes into a fresh ArrayBuffer. protobufjs returns a Node Buffer,
 * whose `.buffer` (even after Buffer#slice, which is a view) is the shared 8 KB pool.
 */
function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(out).set(bytes)
  return out
}

interface FakeServerBehaviour {
  autoOpen: boolean
  autoAck: boolean
  autoPong: boolean
}

class FakeSocket implements SocketLike {
  binaryType = 'blob'
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: SocketMessageEvent) => void) | null = null
  onclose: ((ev: SocketCloseEvent) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  readonly sent: string[] = []
  closedWith: { code?: number; reason?: string } | null = null

  constructor(
    readonly url: string,
    readonly server: FakeServerBehaviour,
  ) {
    if (server.autoOpen) queueMicrotask(() => this.open())
  }

  open(): void {
    this.onopen?.({})
  }

  send(data: string): void {
    this.sent.push(data)
    const msg = JSON.parse(data) as { method: string; params?: string[] }
    if (msg.method === 'PING' && this.server.autoPong) {
      queueMicrotask(() => this.serverText('{"id":0,"code":0,"msg":"PONG"}'))
    }
    if (msg.method === 'SUBSCRIPTION' && this.server.autoAck) {
      for (const ch of msg.params ?? []) queueMicrotask(() => this.serverText(JSON.stringify({ id: 0, code: 0, msg: ch })))
    }
  }

  close(code?: number, reason?: string): void {
    this.closedWith = { ...(code !== undefined ? { code } : {}), ...(reason !== undefined ? { reason } : {}) }
  }

  /* server-side actions */
  serverText(s: string): void {
    this.onmessage?.({ data: s })
  }

  serverBinary(bytes: Uint8Array): void {
    // Real WHATWG WebSocket with binaryType='arraybuffer' delivers a standalone ArrayBuffer.
    this.onmessage?.({ data: exactArrayBuffer(bytes) })
  }

  drop(code = 1006, reason = ''): void {
    this.onclose?.({ code, reason })
  }

  get pings(): number {
    return this.sent.filter((s) => s.includes('"PING"')).length
  }
}

/* ---------------- harness ---------------- */

const OPTS = {
  url: 'wss://example.test/ws',
  channels: [DEPTH_CH, DEALS_CH],
  pingIntervalMs: 20_000,
  pongTimeoutMs: 10_000,
  rotateAfterMs: (23 * 60 + 50) * 60_000,
  backoffBaseMs: 1_000,
  backoffMaxMs: 30_000,
} satisfies Partial<MexcWsClientOptions>

function setup(overrides: Partial<MexcWsClientOptions> = {}, server: Partial<FakeServerBehaviour> = {}) {
  const behaviour: FakeServerBehaviour = { autoOpen: true, autoAck: true, autoPong: true, ...server }
  const sockets: FakeSocket[] = []
  const states: { s: ConnState; reason?: string | undefined; at: number }[] = []
  const pushes: { p: DecodedPush; meta: PushMeta }[] = []
  const raws: RawFrame[] = []
  const client = new MexcWsClient({
    ...OPTS,
    random: () => 0.5, // jitter factor exactly 1.0 unless a test overrides
    createSocket: (url) => {
      const s = new FakeSocket(url, behaviour)
      sockets.push(s)
      return s
    },
    ...overrides,
  })
  client.onConnState((s, reason) => states.push({ s, reason, at: Date.now() }))
  client.onPush((p, meta) => pushes.push({ p, meta }))
  client.onRaw((f) => raws.push(f))
  return { client, sockets, states, pushes, raws, behaviour, last: () => sockets[sockets.length - 1]! }
}

const T0 = 1_760_000_000_000

beforeEach(() => {
  vi.useFakeTimers({ now: T0 })
})

afterEach(() => {
  vi.useRealTimers()
})

/* ---------------- tests ---------------- */

describe('backoffDelay', () => {
  it('doubles from base and caps at max', () => {
    const mid = () => 0.5
    expect([0, 1, 2, 3, 4, 5, 6, 10].map((a) => backoffDelay(a, 1000, 30_000, 0.2, mid))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ])
  })

  it('applies ±20% jitter below the cap', () => {
    expect(backoffDelay(0, 1000, 30_000, 0.2, () => 0)).toBe(800)
    expect(backoffDelay(0, 1000, 30_000, 0.2, () => 0.999999)).toBe(1200)
    expect(backoffDelay(3, 1000, 30_000, 0.2, () => 0)).toBe(6400)
    expect(backoffDelay(3, 1000, 30_000, 0.2, () => 0.999999)).toBe(9600)
  })

  it('treats 30 s as a hard ceiling: jitter never pushes a delay above it', () => {
    // attempt 4: 16 s raw → 12.8–19.2 s, entirely below the cap
    expect(backoffDelay(4, 1000, 30_000, 0.2, () => 0.999999)).toBe(19_200)
    // attempt 5: 32 s raw → 25.6–38.4 s jittered → capped to ≤ 30 s
    expect(backoffDelay(5, 1000, 30_000, 0.2, () => 0)).toBe(25_600)
    expect(backoffDelay(5, 1000, 30_000, 0.2, () => 0.999999)).toBe(30_000)
    // far past the cap, the low end of jitter is still above it → exactly 30 s
    expect(backoffDelay(20, 1000, 30_000, 0.2, () => 0)).toBe(30_000)
    for (let attempt = 0; attempt < 40; attempt++) {
      for (const r of [0, 0.25, 0.5, 0.75, 0.999999]) {
        expect(backoffDelay(attempt, 1000, 30_000, 0.2, () => r)).toBeLessThanOrEqual(30_000)
      }
    }
  })
})

describe('MexcWsClient — connect and subscribe', () => {
  it('connects, sends one SUBSCRIPTION per channel, and goes live on acks', async () => {
    const h = setup()
    h.client.start()
    expect(h.client.connState).toBe('connecting')
    expect(h.last().binaryType).toBe('arraybuffer')
    await vi.advanceTimersByTimeAsync(0)

    expect(h.last().sent.map((s) => JSON.parse(s))).toEqual([
      { method: 'SUBSCRIPTION', params: [DEPTH_CH] },
      { method: 'SUBSCRIPTION', params: [DEALS_CH] },
    ])
    expect(h.client.connState).toBe('live')
    expect(h.states.map((x) => x.s)).toEqual(['connecting', 'live'])
  })

  it('accepts a comma-joined ack for multiple channels', async () => {
    const h = setup({}, { autoAck: false })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.last().serverText(JSON.stringify({ id: 0, code: 0, msg: `${DEPTH_CH},${DEALS_CH}` }))
    expect(h.client.connState).toBe('live')
  })

  it('treats a push on every channel as proof of subscription when acks are unrecognized', async () => {
    const h = setup({}, { autoAck: false })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.last().serverBinary(depthFrame(1, 1))
    expect(h.client.connState).toBe('connecting')
    h.last().serverBinary(
      Wrapper.encode(Wrapper.fromObject({ channel: DEALS_CH, publicAggreDeals: { deals: [], eventType: DEALS_CH } })).finish(),
    )
    expect(h.client.connState).toBe('live')
  })

  it('reconnects when the subscription is rejected', async () => {
    const h = setup({}, { autoAck: false })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.last().serverText('{"id":0,"code":400,"msg":"Not Subscribed successfully!"}')
    expect(h.client.connState).toBe('reconnecting')
    expect(h.states.at(-1)!.reason).toMatch(/subscribe-rejected/)
  })

  it('reconnects when no ack arrives within the handshake timeout', async () => {
    const h = setup({}, { autoAck: false })
    h.client.start()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(h.client.connState).toBe('connecting')
    await vi.advanceTimersByTimeAsync(1)
    expect(h.client.connState).toBe('reconnecting')
    expect(h.states.at(-1)!.reason).toBe('handshake-timeout')
  })
})

describe('MexcWsClient — frames', () => {
  it('emits onRaw BEFORE decoding, with the exact bytes received', async () => {
    const order: string[] = []
    const h = setup()
    h.client.onRaw((f) => order.push(`raw:${f.kind}`))
    h.client.onPush(() => order.push('push'))
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    order.length = 0
    h.raws.length = 0

    const bytes = depthFrame(100, 105)
    h.last().serverBinary(bytes)

    expect(order).toEqual(['raw:binary', 'push'])
    expect(h.raws).toHaveLength(1)
    expect(h.raws[0]!.data).toBeInstanceOf(Uint8Array)
    expect(Array.from(h.raws[0]!.data as Uint8Array)).toEqual(Array.from(bytes))
    expect(h.raws[0]).toMatchObject({ connId: 1, source: 'ws', kind: 'binary', recvTs: T0 })
  })

  it('emits onRaw even for frames that fail to decode, and keeps the connection', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.raws.length = 0
    h.last().serverBinary(Uint8Array.from([0xff, 0xff, 0xff]))
    expect(h.raws).toHaveLength(1)
    expect(h.pushes).toHaveLength(0)
    expect(h.client.connState).toBe('live')
  })

  it('classifies text vs binary by frame type', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.raws.every((r) => r.kind === 'text' && typeof r.data === 'string')).toBe(true) // the two acks
    h.last().serverBinary(depthFrame(1, 2))
    expect(h.raws.at(-1)!.kind).toBe('binary')
  })

  it('emits decoded pushes with active role and connId', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.last().serverBinary(depthFrame(7, 9))
    expect(h.pushes).toHaveLength(1)
    expect(h.pushes[0]!.meta).toEqual({ connId: 1, role: 'active', recvTs: T0 })
    expect(h.pushes[0]!.p.body).toMatchObject({ kind: 'aggreDepth', fromVersion: 7n, toVersion: 9n })
  })

  it('a throwing listener does not break other listeners or the connection', async () => {
    const h = setup()
    h.client.onRaw(() => {
      throw new Error('boom')
    })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.last().serverBinary(depthFrame(1, 1))
    expect(h.pushes).toHaveLength(1)
    expect(h.client.connState).toBe('live')
  })
})

describe('MexcWsClient — keepalive', () => {
  it('sends PING every 20 s and stays live while PONGs arrive', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(20_000 * 5)
    expect(h.last().pings).toBe(5)
    expect(h.client.connState).toBe('live')
    expect(h.sockets).toHaveLength(1)
  })

  it('treats a silent connection (no PONG within 10 s) as dead and reconnects', async () => {
    const h = setup({}, { autoPong: false })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(20_000) // first PING
    expect(h.client.connState).toBe('live')
    await vi.advanceTimersByTimeAsync(9_999)
    expect(h.client.connState).toBe('live')
    await vi.advanceTimersByTimeAsync(1)
    expect(h.client.connState).toBe('reconnecting')
    expect(h.states.at(-1)!.reason).toBe('pong-timeout')
    expect(h.sockets[0]!.closedWith).toEqual({ code: 4000, reason: 'pong-timeout' })

    h.behaviour.autoPong = true
    await vi.advanceTimersByTimeAsync(1_000) // backoff attempt 0
    expect(h.sockets).toHaveLength(2)
    expect(h.client.connState).toBe('live')
  })
})

describe('MexcWsClient — reconnect backoff', () => {
  it('follows 1s, 2s, 4s, 8s, 16s, 30s, 30s while connections keep failing', async () => {
    const h = setup({}, { autoOpen: false })
    h.client.start()
    const connectTimes: number[] = []
    for (let i = 0; i < 7; i++) {
      connectTimes.push(Date.now())
      h.last().drop() // fail before open
      const before = h.sockets.length
      while (h.sockets.length === before) await vi.advanceTimersByTimeAsync(100)
    }
    const gaps = connectTimes.slice(1).map((t, i) => t - connectTimes[i]!)
    // Each gap = backoff delay rounded up to the 100 ms polling step.
    expect(gaps).toEqual([1000, 2000, 4000, 8000, 16000, 30000])
  })

  it('applies jitter within ±20%', async () => {
    const h = setup({ random: () => 0 }, { autoOpen: false })
    h.client.start()
    h.last().drop()
    await vi.advanceTimersByTimeAsync(799)
    expect(h.sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.sockets).toHaveLength(2)
  })

  it('resets backoff after a successful subscription ack', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)

    // Two quick failures: delays 1s then 2s.
    h.behaviour.autoOpen = false
    h.last().drop()
    await vi.advanceTimersByTimeAsync(1_000)
    h.last().drop()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(h.sockets).toHaveLength(3)

    // Third connection succeeds → backoff resets.
    h.last().open()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.client.connState).toBe('live')

    // Next failure waits 1s again, not 4s.
    h.last().drop()
    await vi.advanceTimersByTimeAsync(999)
    expect(h.sockets).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.sockets).toHaveLength(4)
  })

  it('reports a mid-stream disconnect, then recovers', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.last().serverBinary(depthFrame(1, 1))
    h.last().drop(1006, 'abnormal')
    expect(h.client.connState).toBe('reconnecting')
    expect(h.states.at(-1)!.reason).toBe('socket-closed (code=1006 reason=abnormal)')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.client.connState).toBe('live')
    h.last().serverBinary(depthFrame(2, 2))
    expect(h.pushes.map((x) => x.meta.connId)).toEqual([1, 2])
  })

  it('ignores late events from a connection that was already replaced', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    const first = h.last()
    const onmessage = first.onmessage
    first.drop()
    expect(first.onmessage).toBeNull() // handlers detached on teardown
    onmessage?.({ data: exactArrayBuffer(depthFrame(1, 1)) }) // a stale reference must be inert
    expect(h.pushes).toHaveLength(0)
  })
})

describe('MexcWsClient — 24 h rotation', () => {
  const ROTATE_AT = (23 * 60 + 50) * 60_000

  it('opens a standby at 23h50m, then promotes it and closes the old one (make-before-break)', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    const live = Date.now()

    await vi.advanceTimersByTimeAsync(ROTATE_AT - 1)
    expect(h.sockets).toHaveLength(1)
    expect(h.client.connState).toBe('live')

    await vi.advanceTimersByTimeAsync(1)
    expect(h.client.connState).toBe('rotating')
    expect(h.states.at(-1)!.at - live).toBe(ROTATE_AT)
    expect(h.sockets).toHaveLength(2)
    const [oldSock, newSock] = h.sockets as [FakeSocket, FakeSocket]

    await vi.advanceTimersByTimeAsync(0) // standby opens and is acked
    expect(h.client.connState).toBe('rotating') // still waiting for the standby to stream
    expect(oldSock.closedWith).toBeNull() // old connection still serving

    // During overlap: old conn dispatches as active, new as standby.
    oldSock.serverBinary(depthFrame(10, 10))
    newSock.serverBinary(depthFrame(10, 11))
    expect(h.pushes.map((x) => [x.meta.connId, x.meta.role])).toEqual([
      [1, 'active'],
      [2, 'standby'],
    ])

    // First standby push → promoted; old one closed.
    expect(h.client.connState).toBe('live')
    expect(oldSock.closedWith).toEqual({ code: 1000, reason: 'rotated' })
    expect(h.states.map((x) => x.s)).toEqual(['connecting', 'live', 'rotating', 'live'])

    newSock.serverBinary(depthFrame(12, 12))
    expect(h.pushes.at(-1)!.meta).toMatchObject({ connId: 2, role: 'active' })

    // The next rotation is scheduled from the promotion time.
    await vi.advanceTimersByTimeAsync(ROTATE_AT)
    expect(h.client.connState).toBe('rotating')
    expect(h.sockets).toHaveLength(3)
  })

  it('tags raw frames with the receiving connection role during overlap', async () => {
    const h = setup({ awaitRotationHandoff: true })
    const tagged: [number, string][] = []
    h.client.onRaw((f, role) => tagged.push([f.connId, role]))
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(ROTATE_AT)
    await vi.advanceTimersByTimeAsync(0)
    tagged.length = 0
    h.sockets[0]!.serverBinary(depthFrame(1, 1))
    h.sockets[1]!.serverBinary(depthFrame(1, 1))
    h.client.completeRotation()
    h.sockets[1]!.serverBinary(depthFrame(2, 2))
    expect(tagged).toEqual([
      [1, 'active'],
      [2, 'standby'],
      [2, 'active'],
    ])
  })

  it('with awaitRotationHandoff, waits for completeRotation()', async () => {
    const h = setup({ awaitRotationHandoff: true })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(ROTATE_AT)
    await vi.advanceTimersByTimeAsync(0)
    const [oldSock, newSock] = h.sockets as [FakeSocket, FakeSocket]
    newSock.serverBinary(depthFrame(1, 1))
    expect(h.client.connState).toBe('rotating')

    h.client.completeRotation()
    expect(h.client.connState).toBe('live')
    expect(oldSock.closedWith?.reason).toBe('rotated')
  })

  it('with awaitRotationHandoff, auto-promotes after the handoff timeout', async () => {
    const h = setup({ awaitRotationHandoff: true, rotationHandoffTimeoutMs: 60_000 })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(ROTATE_AT)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(h.client.connState).toBe('rotating')
    await vi.advanceTimersByTimeAsync(1)
    expect(h.client.connState).toBe('live')
    expect(h.states.at(-1)!.reason).toMatch(/handoff timeout/)
  })

  it('if the standby fails, stays live on the old connection and retries rotation', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.behaviour.autoOpen = false
    await vi.advanceTimersByTimeAsync(ROTATE_AT)
    expect(h.client.connState).toBe('rotating')
    h.sockets[1]!.drop()
    expect(h.client.connState).toBe('live')
    expect(h.sockets[0]!.closedWith).toBeNull()

    h.behaviour.autoOpen = true
    await vi.advanceTimersByTimeAsync(1_000) // rotation retry after backoff
    expect(h.client.connState).toBe('rotating')
    expect(h.sockets).toHaveLength(3)
  })

  it('if the active dies mid-rotation with a subscribed standby, promotes immediately', async () => {
    const h = setup({ awaitRotationHandoff: true })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(ROTATE_AT)
    await vi.advanceTimersByTimeAsync(0)
    h.sockets[0]!.drop()
    expect(h.client.connState).toBe('live')
    expect(h.states.map((x) => x.s)).not.toContain('reconnecting')
    h.sockets[1]!.serverBinary(depthFrame(1, 1))
    expect(h.pushes.at(-1)!.meta).toMatchObject({ connId: 2, role: 'active' })
  })

  it('if the active dies before the standby is subscribed, reconnects from scratch', async () => {
    const h = setup({}, { autoAck: false })
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.last().serverText(JSON.stringify({ id: 0, code: 0, msg: `${DEPTH_CH},${DEALS_CH}` }))
    await vi.advanceTimersByTimeAsync(ROTATE_AT)
    await vi.advanceTimersByTimeAsync(0)
    h.sockets[0]!.drop()
    expect(h.client.connState).toBe('reconnecting')
    expect(h.sockets[1]!.closedWith?.reason).toBe('active died before standby was ready')
  })
})

describe('MexcWsClient — stop', () => {
  it('closes everything, emits closed, and schedules nothing further', async () => {
    const h = setup()
    h.client.start()
    await vi.advanceTimersByTimeAsync(0)
    h.client.stop()
    expect(h.client.connState).toBe('closed')
    expect(h.sockets[0]!.closedWith).toEqual({ code: 1000, reason: 'stop' })
    await vi.advanceTimersByTimeAsync(48 * 3_600_000)
    expect(h.sockets).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects more than 30 channels', () => {
    expect(() => new MexcWsClient({ ...OPTS, channels: Array.from({ length: 31 }, (_, i) => `c${i}`) })).toThrow(/at most 30/)
  })
})
