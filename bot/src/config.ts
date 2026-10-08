/**
 * Environment configuration, validated once at startup. Invalid config = refuse to start.
 *
 * Safety defaults: DRY_RUN=true, ALLOW_LIVE=false. Starting live requires BOTH
 * DRY_RUN=false and ALLOW_LIVE=true, plus API credentials.
 */
import path from 'node:path'
import { z } from 'zod'

/** Strict env boolean. `z.coerce.boolean()` would turn the string "false" into true. */
const envBool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .default(fallback ? 'true' : 'false')
    .transform((v) => v === 'true' || v === '1')

const envInt = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback)

const SECOND = 1_000
const HOUR = 3_600 * SECOND

const EnvSchema = z
  .object({
    SYMBOL: z.string().regex(/^[A-Z0-9]{2,20}$/, 'uppercase symbol, e.g. XRPUSDT').default('XRPUSDT'),

    // Trading mode
    DRY_RUN: envBool(true),
    ALLOW_LIVE: envBool(false),
    MEXC_API_KEY: z.string().min(1).optional(),
    MEXC_API_SECRET: z.string().min(1).optional(),

    // MEXC endpoints
    MEXC_WS_URL: z.url({ protocol: /^wss?$/ }).default('wss://wbs-api.mexc.com/ws'),
    MEXC_REST_URL: z.url({ protocol: /^https?$/ }).default('https://api.mexc.com'),
    DEPTH_INTERVAL: z.enum(['100ms', '10ms']).default('100ms'),
    /** REST depth snapshot size used to seed the local book (MEXC max: 5000). */
    BOOK_SNAPSHOT_LIMIT: envInt(5000, 5, 5000),

    // WebSocket health
    WS_PING_INTERVAL_MS: envInt(20 * SECOND, 1 * SECOND, 55 * SECOND),
    WS_PONG_TIMEOUT_MS: envInt(10 * SECOND, 1 * SECOND, 30 * SECOND),
    /** Proactive make-before-break rotation; MEXC closes connections after 24 h. */
    WS_ROTATE_AFTER_MS: envInt(23 * HOUR + 50 * 60 * SECOND, 60 * SECOND, 24 * HOUR - 60 * SECOND),
    WS_BACKOFF_BASE_MS: envInt(1 * SECOND, 50, 60 * SECOND),
    WS_BACKOFF_MAX_MS: envInt(30 * SECOND, 1 * SECOND, 10 * 60 * SECOND),

    // Persistence
    DATA_DIR: z.string().min(1).default('data'),
    HEARTBEAT_INTERVAL_MS: envInt(1 * SECOND, 100, 10 * SECOND),
    RECORD: envBool(false),
    BACKUP_KEEP_HOURLY: envInt(24, 0, 24 * 31),
    BACKUP_KEEP_DAILY: envInt(14, 0, 3_650),
    /** rclone remote path, e.g. "b2:my-bucket/xrp-bot". Off-site copy is skipped when unset. */
    BACKUP_REMOTE: z.string().min(1).optional(),

    /** Fixed clock offset (MEXC − local, ms). When unset, the bot measures it at startup. */
    CLOCK_OFFSET_MS: z.coerce.number().int().min(-10 * 60 * SECOND).max(10 * 60 * SECOND).optional(),

    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  })
  .superRefine((env, ctx) => {
    if (!env.DRY_RUN && !env.ALLOW_LIVE) {
      ctx.addIssue({ code: 'custom', path: ['DRY_RUN'], message: 'DRY_RUN=false requires ALLOW_LIVE=true' })
    }
    if (!env.DRY_RUN && (!env.MEXC_API_KEY || !env.MEXC_API_SECRET)) {
      ctx.addIssue({ code: 'custom', path: ['MEXC_API_KEY'], message: 'live mode requires MEXC_API_KEY and MEXC_API_SECRET' })
    }
    if (env.WS_BACKOFF_BASE_MS > env.WS_BACKOFF_MAX_MS) {
      ctx.addIssue({ code: 'custom', path: ['WS_BACKOFF_BASE_MS'], message: 'must be <= WS_BACKOFF_MAX_MS' })
    }
    if (env.WS_PONG_TIMEOUT_MS >= env.WS_PING_INTERVAL_MS) {
      ctx.addIssue({ code: 'custom', path: ['WS_PONG_TIMEOUT_MS'], message: 'must be < WS_PING_INTERVAL_MS' })
    }
  })

export type Env = z.infer<typeof EnvSchema>

export interface Config {
  symbol: string
  mode: 'paper' | 'live'
  allowLive: boolean
  /** Undefined in paper mode unless provided. Never log this object unredacted — use redactConfig(). */
  credentials?: { apiKey: string; apiSecret: string }
  mexc: {
    wsUrl: string
    restUrl: string
    depthInterval: '100ms' | '10ms'
    bookSnapshotLimit: number
  }
  ws: {
    pingIntervalMs: number
    pongTimeoutMs: number
    rotateAfterMs: number
    backoffBaseMs: number
    backoffMaxMs: number
  }
  paths: {
    dataDir: string
    dbFile: string
    backupsDir: string
    recordingsDir: string
  }
  heartbeatIntervalMs: number
  record: boolean
  backup: { keepHourly: number; keepDaily: number; remote?: string }
  /** Undefined = measure at startup (see state/clock.ts). */
  clockOffsetMs?: number
  logLevel: Env['LOG_LEVEL']
}

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`)
    this.name = 'ConfigError'
  }
}

/**
 * Pure: validates `env` and builds the Config. Relative DATA_DIR resolves against `cwd`.
 * Does not read .env files — the entrypoint calls process.loadEnvFile() first.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): Config {
  // Treat empty strings as unset so `FOO=` in .env falls back to the default.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''))
  const parsed = EnvSchema.safeParse(cleaned)
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`))
  }
  const e = parsed.data
  const dataDir = path.resolve(cwd, e.DATA_DIR)

  return {
    symbol: e.SYMBOL,
    mode: e.DRY_RUN ? 'paper' : 'live',
    allowLive: e.ALLOW_LIVE,
    ...(e.MEXC_API_KEY && e.MEXC_API_SECRET
      ? { credentials: { apiKey: e.MEXC_API_KEY, apiSecret: e.MEXC_API_SECRET } }
      : {}),
    mexc: {
      wsUrl: e.MEXC_WS_URL,
      restUrl: e.MEXC_REST_URL.replace(/\/+$/, ''),
      depthInterval: e.DEPTH_INTERVAL,
      bookSnapshotLimit: e.BOOK_SNAPSHOT_LIMIT,
    },
    ws: {
      pingIntervalMs: e.WS_PING_INTERVAL_MS,
      pongTimeoutMs: e.WS_PONG_TIMEOUT_MS,
      rotateAfterMs: e.WS_ROTATE_AFTER_MS,
      backoffBaseMs: e.WS_BACKOFF_BASE_MS,
      backoffMaxMs: e.WS_BACKOFF_MAX_MS,
    },
    paths: {
      dataDir,
      dbFile: path.join(dataDir, 'bot.db'),
      backupsDir: path.join(dataDir, 'backups'),
      recordingsDir: path.join(dataDir, 'recordings'),
    },
    heartbeatIntervalMs: e.HEARTBEAT_INTERVAL_MS,
    record: e.RECORD,
    backup: {
      keepHourly: e.BACKUP_KEEP_HOURLY,
      keepDaily: e.BACKUP_KEEP_DAILY,
      ...(e.BACKUP_REMOTE ? { remote: e.BACKUP_REMOTE } : {}),
    },
    ...(e.CLOCK_OFFSET_MS !== undefined ? { clockOffsetMs: e.CLOCK_OFFSET_MS } : {}),
    logLevel: e.LOG_LEVEL,
  }
}

/** Safe-to-log copy: credentials replaced with a presence marker. */
export function redactConfig(cfg: Config): Omit<Config, 'credentials'> & { credentials: 'set' | 'unset' } {
  const { credentials, ...rest } = cfg
  return { ...rest, credentials: credentials ? 'set' : 'unset' }
}
