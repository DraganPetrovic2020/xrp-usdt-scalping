/** Fixture builders for MEXC push frames, encoded from the FULL upstream schema (not the generated subset). */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import protobuf from 'protobufjs'
import { mexcSpotChannels } from '../../src/exchange/mexc-spot/ws-client.js'

export const Wrapper = protobuf
  .loadSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/exchange/mexc-spot/proto/upstream/PushDataV3ApiWrapper.proto'),
  )
  .lookupType('PushDataV3ApiWrapper')

export const [DEPTH_CH, DEALS_CH] = mexcSpotChannels('XRPUSDT', '100ms') as [string, string]

export type Lv = [price: string, qty: string]

export function depthFrame(
  from: number | bigint,
  to: number | bigint,
  bids: Lv[] = [['2.5345', '200']],
  asks: Lv[] = [['2.5346', '100']],
  sendTime: number = 1_760_000_000_000,
): Uint8Array {
  const item = ([price, quantity]: Lv) => ({ price, quantity })
  return Wrapper.encode(
    Wrapper.fromObject({
      channel: DEPTH_CH,
      symbol: 'XRPUSDT',
      sendTime: String(sendTime),
      publicAggreDepths: {
        asks: asks.map(item),
        bids: bids.map(item),
        eventType: DEPTH_CH,
        fromVersion: String(from),
        toVersion: String(to),
      },
    }),
  ).finish()
}

export function dealsFrame(deals: { price: string; quantity: string; tradeType: 1 | 2; time: number }[] = []): Uint8Array {
  return Wrapper.encode(
    Wrapper.fromObject({
      channel: DEALS_CH,
      symbol: 'XRPUSDT',
      sendTime: '1760000000000',
      publicAggreDeals: { deals: deals.map((d) => ({ ...d, time: String(d.time) })), eventType: DEALS_CH },
    }),
  ).finish()
}

/**
 * Copy exactly the view's bytes into a fresh ArrayBuffer. protobufjs returns a Node Buffer,
 * whose `.buffer` (even after Buffer#slice, which is a view) is the shared 8 KB pool.
 */
export function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(out).set(bytes)
  return out
}
