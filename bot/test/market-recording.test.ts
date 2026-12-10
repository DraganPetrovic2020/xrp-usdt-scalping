import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { decodeLine, encodeLine, HourlyGzWriter, listParts, listSessions, partName, readRecording, TopFilter, type RecLine } from '../tools/market-recording.js'

const H = 3_600_000
const T0 = Date.UTC(2026, 11, 10, 13, 59, 59, 0)

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'rec-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const collect = async (it: AsyncIterable<RecLine>) => {
  const out: RecLine[] = []
  for await (const l of it) out.push(l)
  return out
}

const session = (root: string, name: string) => {
  const d = path.join(root, name)
  mkdirSync(d)
  writeFileSync(path.join(d, 'meta.json'), '{}')
  return d
}

describe('market recording — lines', () => {
  it('round-trips every kind of line', () => {
    const lines: RecLine[] = [
      { k: 't', r: 1, src: 'mexc', sym: 'XRPUSD1', bid: 0.8019, ask: 0.8104, bq: 3.81, aq: 1.64, x: 1796847075845 },
      { k: 't', r: 2, src: 'binance-spot', sym: 'XRPUSDT', bid: 0.8058, ask: 0.8059, bq: 10, aq: 20, x: null },
      { k: 'd', r: 3, sym: 'XRPUSD1', time: 1796846998000, price: 0.8108, qty: 19.22, side: 'sell' },
      { k: 'c', r: 4, src: 'binance-perp', up: false, reason: 'binance-perp disconnected' },
      { k: 'o', r: 5, offsetMs: -12, rttMs: 34 },
    ]
    for (const l of lines) expect(decodeLine(encodeLine(l))).toEqual(l)
  })

  it('rejects malformed or truncated lines', () => {
    expect(decodeLine('["t",1,"mexc","XRPUSD1",0.8,0.81,1')).toBeNull()
    expect(decodeLine('["t",1,"kraken","XRPUSD1",0.8,0.81,1,1,null]')).toBeNull()
    expect(decodeLine('["d",1,"XRPUSD1",5,0.8,1,"up"]')).toBeNull()
    expect(decodeLine('{"k":"t"}')).toBeNull()
  })

  it('names parts by UTC hour', () => {
    expect(partName(T0)).toBe('20261210-13')
    expect(partName(T0 + 1_000)).toBe('20261210-14')
  })
})

describe('market recording — top filter', () => {
  it('keeps price changes, and quantity-only updates at most once per heartbeat', () => {
    const f = new TopFilter(1_000)
    expect(f.keep('mexc', 'XRPUSDT', 1, 2, 0)).toBe(true)
    expect(f.keep('mexc', 'XRPUSDT', 1, 2, 300)).toBe(false) // same prices
    expect(f.keep('mexc', 'XRPUSDT', 1, 2.1, 400)).toBe(true) // price change
    expect(f.keep('mexc', 'XRPUSDT', 1, 2.1, 1_300)).toBe(false)
    expect(f.keep('mexc', 'XRPUSDT', 1, 2.1, 1_400)).toBe(true) // heartbeat
    expect(f.keep('binance-spot', 'XRPUSDT', 1, 2.1, 1_401)).toBe(true) // feeds are separate
  })

  it('keeps every update of the listed symbols, and the first one after a reconnect', () => {
    const f = new TopFilter(1_000, new Set(['mexc|XRPUSD1']))
    expect(f.keep('mexc', 'XRPUSD1', 1, 2, 0)).toBe(true)
    expect(f.keep('mexc', 'XRPUSD1', 1, 2, 10)).toBe(true)
    f.keep('mexc', 'XRPUSDT', 1, 2, 0)
    f.reset('mexc')
    expect(f.keep('mexc', 'XRPUSDT', 1, 2, 5)).toBe(true)
  })
})

describe('market recording — files', () => {
  it('writes hourly gzip parts and reads them back in order, with a gap marker at the end of each session', async () => {
    const root = tmp()
    const s1 = session(root, '20261210-135900')
    const w = new HourlyGzWriter(s1)
    const a: RecLine = { k: 't', r: T0, src: 'mexc', sym: 'XRPUSDT', bid: 1, ask: 1.0001, bq: 5, aq: 6, x: null }
    const b: RecLine = { k: 'd', r: T0 + 2_000, sym: 'XRPUSD1', time: T0 + 1_990, price: 1, qty: 3, side: 'buy' }
    w.write(a)
    w.write(b)
    await w.close()
    expect(listParts(s1).map((p) => path.basename(p))).toEqual(['20261210-13.ndjson.gz', '20261210-14.ndjson.gz'])

    const s2 = session(root, '20261210-150000')
    const w2 = new HourlyGzWriter(s2)
    const c: RecLine = { k: 'c', r: T0 + H, src: 'mexc', up: true, reason: 'mexc ws live' }
    w2.write(c)
    await w2.close()

    expect(listSessions(root)).toEqual([s1, s2])
    const got = await collect(readRecording(listSessions(root)))
    const gaps = (r: number) => ['mexc', 'binance-spot', 'binance-perp'].map((src) => ({ k: 'c', r, src, up: false, reason: 'recording gap' }))
    expect(got).toEqual([a, b, ...gaps(b.r), c, ...gaps(c.r)])
  })

  it('a part reopened within the same hour gets its own file, read after the first', async () => {
    const root = tmp()
    const s = session(root, '20261210-135900')
    for (const r of [T0 - 5_000, T0 - 1_000]) {
      const w = new HourlyGzWriter(s)
      w.write({ k: 'o', r, offsetMs: 1, rttMs: 2 })
      await w.close()
    }
    expect(readdirSync(s).filter((f) => f.endsWith('.gz')).sort()).toEqual(['20261210-13.1.ndjson.gz', '20261210-13.ndjson.gz'])
    expect((await collect(readRecording([s]))).filter((l) => l.k === 'o').map((l) => l.r)).toEqual([T0 - 5_000, T0 - 1_000])
  })

  it('reads a truncated part (recorder killed) up to where it breaks, and never lets the clock run backwards', async () => {
    const root = tmp()
    const s = session(root, '20261210-135900')
    const body = [
      encodeLine({ k: 'o', r: T0 - 3_000, offsetMs: 1, rttMs: 2 }),
      encodeLine({ k: 'o', r: T0 - 4_000, offsetMs: 1, rttMs: 2 }), // clock stepped back
      encodeLine({ k: 'o', r: T0 - 2_000, offsetMs: 1, rttMs: 2 }),
    ].join('\n')
    const gz = gzipSync(Buffer.from(`${body}\n`))
    writeFileSync(path.join(s, '20261210-13.ndjson.gz'), gz.subarray(0, gz.length - 12)) // cut the gzip trailer and more
    const warnings: string[] = []
    const got = (await collect(readRecording([s], (m) => warnings.push(m)))).filter((l) => l.k === 'o').map((l) => l.r)
    expect(got.length).toBeGreaterThanOrEqual(2)
    expect(got.slice(0, 2)).toEqual([T0 - 3_000, T0 - 3_000])
    expect(readFileSync(path.join(s, '20261210-13.ndjson.gz')).length).toBeGreaterThan(0)
  })
})
