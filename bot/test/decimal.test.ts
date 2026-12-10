import { describe, expect, it } from 'vitest'
import { clamp, dec, decInt, isZero, max, min, roundToStep, roundToTick, toWire, ZERO } from '../src/util/decimal.js'

describe('dec', () => {
  it.each([
    ['0.5231', '0.5231'],
    ['1.50', '1.5'],
    ['-0', '0'],
    ['+3', '3'],
    ['.5', '0.5'],
    ['5.', '5'],
    ['1e-5', '0.00001'],
    ['1.2E+3', '1200'],
    ['123456789.123456789123456789', '123456789.123456789123456789'],
  ])('round-trips %s → %s', (input, canonical) => {
    expect(toWire(dec(input))).toBe(canonical)
  })

  it.each(['', ' ', ' 1', '1 ', 'NaN', 'Infinity', '-Infinity', '0x10', '0b1', '0o7', '1,5', 'abc', '1e', '--1'])(
    'rejects %j',
    (s) => {
      expect(() => dec(s)).toThrow(TypeError)
    },
  )

  it('rejects non-strings at runtime', () => {
    expect(() => dec(0.1 as unknown as string)).toThrow(TypeError)
  })

  it('avoids float drift', () => {
    expect(toWire(dec('0.1').plus(dec('0.2')))).toBe('0.3')
  })
})

describe('decInt', () => {
  it('accepts safe integers', () => {
    expect(toWire(decInt(7))).toBe('7')
    expect(toWire(decInt(-5000))).toBe('-5000')
  })

  it.each([0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])('rejects %s', (n) => {
    expect(() => decInt(n)).toThrow(TypeError)
  })
})

describe('toWire', () => {
  it('never uses exponent notation', () => {
    expect(toWire(dec('1e-30'))).toBe('0.000000000000000000000000000001')
    expect(toWire(dec('1e30'))).toBe('1000000000000000000000000000000')
  })
})

describe('roundToTick', () => {
  const tick = dec('0.0001')

  it.each([
    ['2.53456', 'down', '2.5345'],
    ['2.53456', 'up', '2.5346'],
    ['2.53456', 'nearest', '2.5346'],
    ['2.53455', 'nearest', '2.5346'], // half-even: 25345.5 → 25346
    ['2.53445', 'nearest', '2.5344'], // half-even: 25344.5 → 25344
    ['2.5345', 'down', '2.5345'], // already on grid
    ['2.5345', 'up', '2.5345'],
    ['-0.00015', 'down', '-0.0002'], // floor goes toward -∞
    ['-0.00015', 'up', '-0.0001'],
  ] as const)('%s %s → %s', (price, mode, expected) => {
    expect(toWire(roundToTick(dec(price), tick, mode))).toBe(expected)
  })

  it('works with non-power-of-ten ticks', () => {
    expect(toWire(roundToTick(dec('1.07'), dec('0.05'), 'down'))).toBe('1.05')
    expect(toWire(roundToTick(dec('1.07'), dec('0.05'), 'up'))).toBe('1.1')
  })

  it.each(['0', '-0.0001'])('rejects tick %s', (t) => {
    expect(() => roundToTick(dec('1'), dec(t), 'down')).toThrow(RangeError)
  })
})

describe('roundToStep', () => {
  it.each([
    ['123.456', '0.01', '123.45'],
    ['123.459999', '0.01', '123.45'],
    ['123.45', '0.01', '123.45'],
    ['0.009', '0.01', '0'],
    ['17', '5', '15'],
    ['0', '0.01', '0'],
  ])('%s step %s → %s', (qty, step, expected) => {
    expect(toWire(roundToStep(dec(qty), dec(step)))).toBe(expected)
  })

  it('rejects negative quantities', () => {
    expect(() => roundToStep(dec('-1'), dec('0.01'))).toThrow(RangeError)
  })

  it('rejects zero step', () => {
    expect(() => roundToStep(dec('1'), ZERO)).toThrow(RangeError)
  })
})

describe('min / max / clamp / isZero', () => {
  it('min and max', () => {
    expect(toWire(min(dec('1.1'), dec('1.10001')))).toBe('1.1')
    expect(toWire(max(dec('-1'), dec('-2')))).toBe('-1')
  })

  it('clamp', () => {
    expect(toWire(clamp(dec('5'), dec('-1'), dec('1')))).toBe('1')
    expect(toWire(clamp(dec('-5'), dec('-1'), dec('1')))).toBe('-1')
    expect(toWire(clamp(dec('0.3'), dec('-1'), dec('1')))).toBe('0.3')
    expect(() => clamp(dec('0'), dec('1'), dec('-1'))).toThrow(RangeError)
  })

  it('isZero', () => {
    expect(isZero(dec('0.000'))).toBe(true)
    expect(isZero(dec('-0'))).toBe(true)
    expect(isZero(dec('0.0001'))).toBe(false)
  })
})
