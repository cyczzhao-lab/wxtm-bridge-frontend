import { utils } from 'ethers'
import { formatUnits } from 'viem'

export function parseWxtmTokenAmount(amount: string): string {
  if ((amount.split('.')[1]?.length ?? 0) > 6) {
    throw new Error('Invalid amount: more than 6 decimal places')
  }

  const sanitizedAmount = amount.replace(/,/g, '')

  const parsed = utils.parseUnits(sanitizedAmount, 6)
  return parsed.toString()
}

// The amount as a plain decimal string ('10', '10.5'): no trailing dot, at most 6 decimals (more throws).
export function normalizeWxtmTokenAmount(amount: string): string {
  return utils.formatUnits(parseWxtmTokenAmount(amount), 6).replace(/\.0$/, '')
}

// The bridge pays out in 6-decimal units, so an 18-decimal amount must be a whole number of them.
export function isWholeMicroUnit(value: bigint): boolean {
  return value % BigInt(10) ** BigInt(12) === BigInt(0)
}

// A token amount for display, truncated (never rounded up) to 6 decimals.
export function formatTokenAmount(value: bigint, decimals: number): string {
  const step = BigInt(10) ** BigInt(Math.max(decimals - 6, 0))
  return formatUnits(value - (value % step), decimals)
}

// A compact display such as 1.99M, truncated; Intl formats the decimal string exactly, without floats.
export function formatTokenCompact(value: bigint, decimals: number): string {
  return new Intl.NumberFormat('en', {
    notation: 'compact',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    roundingMode: 'trunc',
  }).format(formatTokenAmount(value, decimals) as Intl.StringNumericLiteral)
}

// An amount in base units from Universe or the backend; 0 when it is not a whole non-negative number, so a
// bad value can't crash a render and only ever under-reports a balance.
export function parseBaseUnits(value: unknown): bigint {
  try {
    const amount = BigInt(value as string | number)
    return amount > BigInt(0) ? amount : BigInt(0)
  } catch {
    return BigInt(0)
  }
}
