/** Structured logger contract (pino-compatible: `log.warn({ ...fields }, 'message')`). */
export interface Logger {
  debug(obj: object, msg?: string): void
  info(obj: object, msg?: string): void
  warn(obj: object, msg?: string): void
  error(obj: object, msg?: string): void
}

export const noopLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} }
