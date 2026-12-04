import { ApiError } from '@tari-project/wxtm-bridge-backend-api'

export const isWrapPausedError = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.status === 400 &&
  (error.body?.message === 'Wraps are paused' || error.body?.message === 'Wrap submissions are paused')

export const isWrapDailyLimitError = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403 && error.body?.message === 'Daily wrap limit exceeded'
