import { SIGNER_SEND_TIMEOUT_MS, sendSignerCall } from './tari-l1-signer'

// Universe's Ootle (L2) signer methods, over the same signer-call channel as TariL1Signer.

export interface OotleAccount {
  address: string
  network: string
}

// micro TARI as decimal strings
export interface OotleBalance {
  available: string
  pending: string
}

export interface SendOotleStealthRequest {
  // micro TARI
  amount: string
  address: string
  // UUID v4
  payRef: string
}

// 'Pending' until final: 'Accepted', 'Rejected', 'InvalidTransaction' or 'OnlyFeeAccepted'.
export interface OotleTransactionResult {
  status: string
}

// What a waitOotleTransaction status means for the wrap. Universe returns the last status it saw at the
// deadline, which can be a non-final one such as 'New' or 'DryRun'.
export function getOotleTransactionOutcome(status: string): 'accepted' | 'failed' | 'fee_only' | 'pending' {
  if (status === 'Accepted') return 'accepted'
  if (status === 'Rejected' || status === 'InvalidTransaction') return 'failed'
  if (status === 'OnlyFeeAccepted') return 'fee_only'
  return 'pending'
}

// Universe refused the send outright, so nothing left the wallet.
export function isOotleSendRefused(error: unknown): boolean {
  return (
    error instanceof OotleSignerError &&
    (error.code === 'denied' ||
      error.code === 'busy' ||
      error.code === 'invalid_arguments' ||
      error.code === 'l2_unavailable')
  )
}

export type OotleSignerErrorCode = 'l2_unavailable' | 'busy' | 'denied' | 'failed' | 'invalid_arguments'

export class OotleSignerError extends Error {
  public constructor(public code: OotleSignerErrorCode) {
    super(`Ootle signer error: ${code}`)
  }
}

const MAX_OOTLE_WAIT_SECS = 600
const L2_UNAVAILABLE_RE = /^(?:Error:\s*)?l2_unavailable$/
const BUSY_RE = /^(?:Error:\s*)?busy$/
const DENIED_RE = /^(?:Error:\s*)?denied$/
const INVALID_ARGS_RE = /^(?:Error:\s*)?Invalid arguments\b/

// Universe returns { error: 'l2_unavailable' } as a result when the Ootle wallet can't be used,
// and rejects with a string such as "Error: busy" for everything else.
export function toOotleSignerError(error: unknown): OotleSignerError {
  if (error instanceof OotleSignerError) return error
  const text = (typeof error === 'string' ? error : error instanceof Error ? error.message : '').trim()
  if (L2_UNAVAILABLE_RE.test(text)) return new OotleSignerError('l2_unavailable')
  if (BUSY_RE.test(text)) return new OotleSignerError('busy')
  if (DENIED_RE.test(text)) return new OotleSignerError('denied')
  if (INVALID_ARGS_RE.test(text)) return new OotleSignerError('invalid_arguments')
  return new OotleSignerError('failed')
}

// A timed-out call rejects with a plain error, which maps to 'failed'.
async function callOotleSigner(methodName: string, args: unknown[], timeoutMs?: number): Promise<unknown> {
  let result: unknown
  try {
    result = await sendSignerCall(methodName, args, timeoutMs)
  } catch (error) {
    throw toOotleSignerError(error)
  }
  if (!result || typeof result !== 'object') {
    throw new OotleSignerError('failed')
  }
  if ('error' in result) {
    throw toOotleSignerError(String(result.error))
  }
  return result
}

// Universe's reply must carry non-empty string fields; anything else is treated as a failure.
function requireStrings(result: unknown, fields: string[]): void {
  const record = result as Record<string, unknown>
  for (const field of fields) {
    if (typeof record[field] !== 'string' || record[field].trim() === '') {
      throw new OotleSignerError('failed')
    }
  }
}

export async function getOotleAccount(): Promise<OotleAccount> {
  const result = await callOotleSigner('getOotleAccount', [])
  requireStrings(result, ['address', 'network'])
  return result as OotleAccount
}

export async function getOotleBalance(): Promise<OotleBalance> {
  const result = await callOotleSigner('getOotleBalance', [])
  requireStrings(result, ['available', 'pending'])
  return result as OotleBalance
}

export async function sendOotleStealth(req: SendOotleStealthRequest): Promise<{ transactionId: string }> {
  const result = await callOotleSigner('sendOotleStealth', [req], SIGNER_SEND_TIMEOUT_MS)
  requireStrings(result, ['transactionId'])
  return result as { transactionId: string }
}

export async function waitOotleTransaction(
  transactionId: string,
  timeoutSecs: number,
): Promise<OotleTransactionResult> {
  if (
    typeof transactionId !== 'string' ||
    transactionId.trim() === '' ||
    !Number.isInteger(timeoutSecs) ||
    timeoutSecs <= 0 ||
    timeoutSecs > MAX_OOTLE_WAIT_SECS
  ) {
    throw new OotleSignerError('invalid_arguments')
  }
  // Universe answers by timeoutSecs; the extra minute covers its polling and the round trip.
  const result = await callOotleSigner(
    'waitOotleTransaction',
    [{ transactionId, timeoutSecs }],
    (timeoutSecs + 60) * 1000,
  )
  requireStrings(result, ['status'])
  return result as OotleTransactionResult
}
