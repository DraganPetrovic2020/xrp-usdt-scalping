import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig, redactConfig } from '../src/config.js'

const CWD = path.resolve('/srv/bot')

describe('loadConfig', () => {
  it('defaults to paper mode with safe settings', () => {
    const cfg = loadConfig({}, CWD)
    expect(cfg.mode).toBe('paper')
    expect(cfg.allowLive).toBe(false)
    expect(cfg.credentials).toBeUndefined()
    expect(cfg.symbol).toBe('XRPUSDT')
    expect(cfg.mexc.wsUrl).toBe('wss://wbs-api.mexc.com/ws')
    expect(cfg.mexc.restUrl).toBe('https://api.mexc.com')
    expect(cfg.mexc.bookSnapshotLimit).toBe(5000)
    expect(cfg.ws.pingIntervalMs).toBe(20_000)
    expect(cfg.ws.rotateAfterMs).toBe((23 * 60 + 50) * 60_000)
    expect(cfg.paths.dbFile).toBe(path.join(CWD, 'data', 'bot.db'))
    expect(cfg.backup).toEqual({ keepHourly: 24, keepDaily: 14 })
  })

  it('parses "false" as false (not truthy-string coercion)', () => {
    const cfg = loadConfig({ DRY_RUN: 'false', ALLOW_LIVE: 'true', MEXC_API_KEY: 'k', MEXC_API_SECRET: 's' }, CWD)
    expect(cfg.mode).toBe('live')
    expect(cfg.credentials).toEqual({ apiKey: 'k', apiSecret: 's' })
  })

  it('treats empty strings as unset', () => {
    expect(loadConfig({ DRY_RUN: '', SYMBOL: '' }, CWD)).toMatchObject({ mode: 'paper', symbol: 'XRPUSDT' })
  })

  it('refuses live mode without ALLOW_LIVE', () => {
    expect(() => loadConfig({ DRY_RUN: 'false', MEXC_API_KEY: 'k', MEXC_API_SECRET: 's' }, CWD)).toThrow(
      /DRY_RUN=false requires ALLOW_LIVE=true/,
    )
  })

  it('refuses live mode without credentials', () => {
    expect(() => loadConfig({ DRY_RUN: 'false', ALLOW_LIVE: 'true' }, CWD)).toThrow(/requires MEXC_API_KEY/)
  })

  it.each([
    [{ DRY_RUN: 'yes' }, 'DRY_RUN'],
    [{ SYMBOL: 'xrpusdt' }, 'SYMBOL'],
    [{ MEXC_WS_URL: 'https://wbs-api.mexc.com/ws' }, 'MEXC_WS_URL'],
    [{ BOOK_SNAPSHOT_LIMIT: '9000' }, 'BOOK_SNAPSHOT_LIMIT'],
    [{ WS_PING_INTERVAL_MS: 'abc' }, 'WS_PING_INTERVAL_MS'],
    [{ WS_PONG_TIMEOUT_MS: '20000' }, 'WS_PONG_TIMEOUT_MS'],
    [{ WS_BACKOFF_BASE_MS: '40000', WS_BACKOFF_MAX_MS: '30000' }, 'WS_BACKOFF_BASE_MS'],
  ])('rejects %o', (env, key) => {
    let err: unknown
    try {
      loadConfig(env, CWD)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ConfigError)
    expect((err as ConfigError).issues.some((i) => i.startsWith(key))).toBe(true)
  })

  it('strips trailing slashes from the REST url', () => {
    expect(loadConfig({ MEXC_REST_URL: 'https://api.mexc.com//' }, CWD).mexc.restUrl).toBe('https://api.mexc.com')
  })
})

describe('redactConfig', () => {
  it('never exposes credentials', () => {
    const cfg = loadConfig({ MEXC_API_KEY: 'key-123', MEXC_API_SECRET: 'secret-456' }, CWD)
    const json = JSON.stringify(redactConfig(cfg))
    expect(json).not.toContain('key-123')
    expect(json).not.toContain('secret-456')
    expect(redactConfig(cfg).credentials).toBe('set')
  })
})
