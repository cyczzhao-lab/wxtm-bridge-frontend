import { describe, expect, it } from 'vitest'
import type { CombinedBridgeTransaction } from '@/types/transactions'
import { formatTimeStamp, getTimestampFromTransaction } from './helpers'

const withCreatedAt = (createdAt: unknown) => ({ type: 'wrap', createdAt }) as unknown as CombinedBridgeTransaction

describe('bridge transaction dates', () => {
  it('formats a backend createdAt', () => {
    const time = formatTimeStamp(getTimestampFromTransaction(withCreatedAt('2025-05-28T08:53:02.859Z')))
    expect(time).toMatch(/May/)
  })

  it.each(['not a date', '', undefined, 1e20])('shows a dash for createdAt %s', (createdAt) => {
    expect(formatTimeStamp(getTimestampFromTransaction(withCreatedAt(createdAt)))).toBe('—')
  })
})
