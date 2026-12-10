import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { framesPath, listSessions, readAllFrames, type RecordedLine } from './helpers/recordings.js'

const tmp = mkdtempSync(path.join(os.tmpdir(), 'recordings-helper-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const LINES: RecordedLine[] = [
  { connId: 1, recvTs: 1, role: 'active', source: 'ws', kind: 'text', data: '{"id":0,"code":0,"msg":"PONG"}' },
  { connId: 1, recvTs: 2, role: 'active', source: 'ws', kind: 'binary', data: 'CgFh' },
  { connId: 0, recvTs: 3, role: null, source: 'rest', kind: 'text', data: '{"lastUpdateId":1,"bids":[],"asks":[]}', path: '/api/v3/depth' },
]
const NDJSON = LINES.map((l) => JSON.stringify(l)).join('\n') + '\n'

function session(name: string, files: Record<string, string | Buffer>): string {
  const dir = path.join(tmp, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'meta.json'), '{"symbol":"XRPUSDT","channels":[]}')
  for (const [f, content] of Object.entries(files)) writeFileSync(path.join(dir, f), content)
  return dir
}

describe('recordings helper', () => {
  it('reads plain and gzipped frames identically', async () => {
    const plain = session('a-plain', { 'frames.ndjson': NDJSON })
    const gz = session('b-gz', { 'frames.ndjson.gz': gzipSync(NDJSON) })
    expect(await readAllFrames(plain)).toEqual(LINES)
    expect(await readAllFrames(gz)).toEqual(LINES)
  })

  it('tolerates CRLF line endings and a missing trailing newline', async () => {
    const dir = session('c-crlf', { 'frames.ndjson': LINES.map((l) => JSON.stringify(l)).join('\r\n') })
    expect(await readAllFrames(dir)).toEqual(LINES)
  })

  it('lists only folders with meta.json and a frames file, sorted', () => {
    session('d-no-frames', {})
    expect(listSessions(tmp)).toEqual(['a-plain', 'b-gz', 'c-crlf'])
    expect(listSessions(path.join(tmp, 'does-not-exist'))).toEqual([])
  })

  it('refuses a session with both plain and gzipped frames', () => {
    const dir = session('e-both', { 'frames.ndjson': NDJSON, 'frames.ndjson.gz': gzipSync(NDJSON) })
    expect(() => framesPath(dir)).toThrow(/both/)
  })
})
