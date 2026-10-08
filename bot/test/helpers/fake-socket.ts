/** Scriptable stand-in for the WHATWG WebSocket used by MexcWsClient. */
import type { SocketCloseEvent, SocketLike, SocketMessageEvent } from '../../src/exchange/mexc-spot/ws-client.js'
import { exactArrayBuffer } from './mexc-frames.js'

export interface FakeServerBehaviour {
  autoOpen: boolean
  autoAck: boolean
  autoPong: boolean
}

export class FakeSocket implements SocketLike {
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
