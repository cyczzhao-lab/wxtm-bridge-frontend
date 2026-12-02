import { describe, expect, it } from 'vitest'
import { parseEther } from 'viem'
import {
  formatTokenAmount,
  formatTokenCompact,
  isWholeMicroUnit,
  normalizeWxtmTokenAmount,
  parseBaseUnits,
  parseWxtmTokenAmount,
} from './parse-wxtm-token-amount'

describe('parseWxtmTokenAmount', () => {
  it('parses up to 6 decimals and refuses more', () => {
    expect(parseWxtmTokenAmount('1000.0001')).toBe('1000000100')
    expect(parseWxtmTokenAmount('1.123456')).toBe('1123456')
    expect(() => parseWxtmTokenAmount('1.1234567')).toThrow('more than 6 decimal places')
  })
})

describe('isWholeMicroUnit', () => {
  it('accepts 18-decimal amounts that are whole micro units', () => {
    expect(isWholeMicroUnit(parseEther('1000.0001'))).toBe(true)
    expect(isWholeMicroUnit(parseEther('0.000001'))).toBe(true)
    expect(isWholeMicroUnit(BigInt(0))).toBe(true)
  })

  it('refuses any wei below a micro unit', () => {
    expect(isWholeMicroUnit(parseEther('0.0000001'))).toBe(false)
    expect(isWholeMicroUnit(parseEther('1000.0001') + BigInt(1))).toBe(false)
  })
})

describe('formatTokenAmount', () => {
  it('formats exactly, without float rounding', () => {
    expect(formatTokenAmount(parseEther('1000.0001'), 18)).toBe('1000.0001')
    expect(formatTokenAmount(BigInt('999999999999999'), 6)).toBe('999999999.999999')
    expect(formatTokenAmount(BigInt(0), 18)).toBe('0')
  })

  it('truncates to 6 decimals, never rounding up', () => {
    expect(formatTokenAmount(BigInt('1999999999999999999'), 18)).toBe('1.999999')
    expect(formatTokenAmount(BigInt(999999999999), 18)).toBe('0')
  })
})

describe('formatTokenCompact', () => {
  it('formats compactly and truncates, without floats', () => {
    expect(formatTokenCompact(BigInt('1999999999999'), 6)).toBe('1.99M')
    expect(formatTokenCompact(parseEther('1234.56789'), 18)).toBe('1.23K')
    expect(formatTokenCompact(BigInt('123456789012345678123456'), 6)).toBe('123,456.78T')
  })
})

describe('parseBaseUnits', () => {
  it('reads whole non-negative amounts', () => {
    expect(parseBaseUnits(42)).toBe(BigInt(42))
    expect(parseBaseUnits('1000000100000000000000')).toBe(BigInt('1000000100000000000000'))
  })

  it('reads a bad value as 0 instead of throwing', () => {
    for (const bad of [1.5, Number.NaN, 'abc', '', undefined, null, -5]) {
      expect(parseBaseUnits(bad)).toBe(BigInt(0))
    }
  })
})

describe('normalizeWxtmTokenAmount', () => {
  it.each([
    ['1000', '1000'],
    ['1000.', '1000'],
    ['1000.50', '1000.5'],
    ['1,000.000001', '1000.000001'],
  ])('sends %s as %s', (amount, expected) => {
    expect(normalizeWxtmTokenAmount(amount)).toBe(expected)
  })

  it('rejects more than 6 decimals', () => {
    expect(() => normalizeWxtmTokenAmount('1.0000001')).toThrow()
  })
})
