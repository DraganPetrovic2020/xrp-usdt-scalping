/**
 * The bot's only decimal type. This is the ONLY file allowed to import decimal.js
 * (enforced by eslint `no-restricted-imports`).
 *
 * Parse boundaries — nowhere else converts:
 *   in:  exchange decoders / REST parsing   wire string → dec()  → Dec
 *   out: REST request building              Dec → roundToTick/roundToStep → toWire() → string
 *   out: SSE publisher                      Dec → toWire() → DecimalString
 * The bot never converts a Dec to a JS number; only the UI does, for display.
 */
import { Decimal as DecimalJs } from 'decimal.js'
import type { DecimalString } from '@xrp/shared'

/** Isolated config: nothing else can change our precision or rounding by touching the global Decimal. */
const D = DecimalJs.clone({
  precision: 34,
  rounding: DecimalJs.ROUND_HALF_EVEN,
  toExpNeg: -40,
  toExpPos: 40,
})

export type Dec = DecimalJs
export type { DecimalString }

export const ZERO: Dec = new D(0)
export const ONE: Dec = new D(1)
export const HUNDRED: Dec = new D(100)

/**
 * Decimal literal: optional sign, digits with optional fraction (or a bare fraction), optional exponent.
 * Rejects what decimal.js would otherwise accept but an exchange never legitimately sends:
 * '', whitespace, 'NaN', 'Infinity', hex/binary/octal ('0x10', '0b1', '0o7').
 */
const DECIMAL_LITERAL = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

/** Parse a wire string. Throws on anything that is not a finite decimal literal. Strings only — never JS numbers. */
export function dec(s: DecimalString): Dec {
  if (typeof s !== 'string' || !DECIMAL_LITERAL.test(s)) {
    throw new TypeError(`dec(): not a decimal string: ${JSON.stringify(s)}`)
  }
  return new D(s)
}

/** Safe integers only (periods, level counts, ms). Throws on fractions, NaN, ±Infinity, > 2^53. */
export function decInt(n: number): Dec {
  if (!Number.isSafeInteger(n)) {
    throw new TypeError(`decInt(): not a safe integer: ${n}`)
  }
  return new D(n)
}

/** Serialize for the exchange or the UI: plain notation, no exponent, no trailing zeros, never "-0". */
export function toWire(d: Dec): DecimalString {
  assertFinite(d, 'toWire')
  return d.toFixed()
}

export type TickRounding = 'down' | 'up' | 'nearest'

const TICK_MODE = {
  down: DecimalJs.ROUND_FLOOR,
  up: DecimalJs.ROUND_CEIL,
  nearest: DecimalJs.ROUND_HALF_EVEN,
} as const

/**
 * Snap a price onto the tick grid.
 * 'down' toward -∞ (e.g. bid-side limit prices), 'up' toward +∞ (ask side), 'nearest' half-even (display mid).
 */
export function roundToTick(price: Dec, tick: Dec, mode: TickRounding): Dec {
  assertPositive(tick, 'roundToTick tick')
  return price.div(tick).toDecimalPlaces(0, TICK_MODE[mode]).times(tick)
}

/** Quantities always round DOWN to the step (never oversell / overspend). Negative quantities are a bug. */
export function roundToStep(qty: Dec, step: Dec): Dec {
  assertPositive(step, 'roundToStep step')
  if (qty.isNegative() && !qty.isZero()) {
    throw new RangeError(`roundToStep(): negative quantity ${qty.toFixed()}`)
  }
  return qty.div(step).toDecimalPlaces(0, DecimalJs.ROUND_DOWN).times(step)
}

export function min(a: Dec, b: Dec): Dec {
  return a.lte(b) ? a : b
}

export function max(a: Dec, b: Dec): Dec {
  return a.gte(b) ? a : b
}

export function clamp(x: Dec, lo: Dec, hi: Dec): Dec {
  if (lo.gt(hi)) throw new RangeError(`clamp(): lo ${lo.toFixed()} > hi ${hi.toFixed()}`)
  return max(lo, min(x, hi))
}

export function isZero(d: Dec): boolean {
  return d.isZero()
}

function assertFinite(d: Dec, where: string): void {
  if (!d.isFinite()) throw new RangeError(`${where}(): non-finite value ${d.toString()}`)
}

function assertPositive(d: Dec, where: string): void {
  if (!d.isFinite() || !d.isPositive() || d.isZero()) {
    throw new RangeError(`${where} must be > 0, got ${d.toString()}`)
  }
}
