import { describe, expect, it } from 'vitest'
import { ApiError } from '@tari-project/wxtm-bridge-backend-api'
import { isWrapDailyLimitError, isWrapPausedError } from './wrap-errors'

const apiError = (status: number, message: string) =>
  new ApiError(
    { method: 'POST', url: '/wrap-token' },
    { url: '', ok: false, status, statusText: '', body: { message } },
    message,
  )

describe('wrap refusal classification', () => {
  it.each(['Wraps are paused', 'Wrap submissions are paused'])('recognizes the paused 400 message %s', (message) => {
    expect(isWrapPausedError(apiError(400, message))).toBe(true)
    expect(isWrapPausedError(apiError(403, message))).toBe(false)
  })

  it('only treats the exact daily limit refusal as a limit', () => {
    expect(isWrapDailyLimitError(apiError(403, 'Daily wrap limit exceeded'))).toBe(true)
    expect(isWrapDailyLimitError(apiError(403, 'Forbidden'))).toBe(false)
    expect(isWrapDailyLimitError(apiError(400, 'Daily wrap limit exceeded'))).toBe(false)
    expect(isWrapDailyLimitError(new Error('Daily wrap limit exceeded'))).toBe(false)
  })
})
