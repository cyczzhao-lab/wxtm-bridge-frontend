import { ApiError } from '@tari-project/wxtm-bridge-backend-api'
import { BaseError } from 'viem'

// A log-safe description: an ApiError carries the request body, which can hold the Ootle clientToken;
// a viem error's message adds the RPC URL, request body and call arguments to its shortMessage.
export function errorSummary(error: unknown): string {
  if (error instanceof ApiError) {
    return `${error.status} ${error.message}: ${error.body?.message ?? ''}`
  }
  if (error instanceof BaseError) {
    return error.shortMessage
  }
  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}
