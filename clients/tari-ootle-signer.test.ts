import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sendSignerCall } from './tari-l1-signer'
import {
  getOotleAccount,
  getOotleBalance,
  getOotleTransactionOutcome,
  isOotleSendRefused,
  OotleSignerError,
  sendOotleStealth,
  toOotleSignerError,
  waitOotleTransaction,
} from './tari-ootle-signer'

vi.mock('./tari-l1-signer', () => ({ sendSignerCall: vi.fn(), SIGNER_SEND_TIMEOUT_MS: 600000 }))

const mockedSendSignerCall = vi.mocked(sendSignerCall)

beforeEach(() => {
  mockedSendSignerCall.mockReset()
})

describe('toOotleSignerError', () => {
  it('maps Universe signer errors to codes', () => {
    expect(toOotleSignerError('l2_unavailable').code).toBe('l2_unavailable')
    expect(toOotleSignerError('Error: busy').code).toBe('busy')
    expect(toOotleSignerError('Error: denied').code).toBe('denied')
    expect(toOotleSignerError('Error: Invalid arguments for tapplet signer method: sendOotleStealth').code).toBe(
      'invalid_arguments',
    )
    expect(toOotleSignerError('Error: failed').code).toBe('failed')
    expect(toOotleSignerError(new Error('something else')).code).toBe('failed')
    expect(toOotleSignerError(undefined).code).toBe('failed')
  })

  it('preserves existing OotleSignerError codes and avoids misclassifying runtime substrings as refusals', () => {
    for (const code of ['l2_unavailable', 'busy', 'denied', 'invalid_arguments', 'failed'] as const) {
      const existing = new OotleSignerError(code)
      expect(toOotleSignerError(existing)).toBe(existing)
      expect(toOotleSignerError(existing).code).toBe(code)
    }

    for (const msg of [
      'SQLITE_BUSY: database is locked after broadcast',
      'RPC server busy while indexing',
      'Permission denied writing local cache',
      'Access denied by upstream proxy',
    ]) {
      const mapped = toOotleSignerError(new Error(msg))
      expect(mapped.code).toBe('failed')
      expect(isOotleSendRefused(mapped)).toBe(false)
    }
  })
})

describe('Ootle signer calls', () => {
  it('sends the method and arguments over the signer channel', async () => {
    mockedSendSignerCall.mockResolvedValue({ transactionId: 'tx-1' })
    const req = { amount: '1000000', address: 'otl_esm_cold', payRef: '9b2f4c1e-3a5d-4e6f-8a7b-1c2d3e4f5a6b' }

    await expect(sendOotleStealth(req)).resolves.toEqual({ transactionId: 'tx-1' })
    expect(mockedSendSignerCall).toHaveBeenCalledWith('sendOotleStealth', [req], 600000)
  })

  it('turns an l2_unavailable result into an OotleSignerError', async () => {
    mockedSendSignerCall.mockResolvedValue({ error: 'l2_unavailable' })

    const error = await getOotleAccount().catch((e) => e)
    expect(error).toBeInstanceOf(OotleSignerError)
    expect(error.code).toBe('l2_unavailable')
  })

  it('turns a resultError rejection into an OotleSignerError', async () => {
    mockedSendSignerCall.mockRejectedValue('Error: busy')

    const error = await getOotleAccount().catch((e) => e)
    expect(error).toBeInstanceOf(OotleSignerError)
    expect(error.code).toBe('busy')
  })

  it('maps malformed results to failed', async () => {
    const calls = [
      () => getOotleAccount(),
      () => getOotleBalance(),
      () => sendOotleStealth({ amount: '1', address: 'a', payRef: 'p' }),
      () => waitOotleTransaction('tx-1', 1),
    ]
    for (const call of calls) {
      mockedSendSignerCall.mockResolvedValue({ address: 1, available: null, transactionId: 2, status: {} })
      const error = await call().catch((e) => e)
      expect(error).toBeInstanceOf(OotleSignerError)
      expect(error.code).toBe('failed')
    }
  })

  it('maps a timed-out call to failed and gives the wait its timeout plus a minute', async () => {
    mockedSendSignerCall.mockRejectedValue(new Error('Signer call waitOotleTransaction timed out'))

    const error = await waitOotleTransaction('tx-1', 600).catch((e) => e)
    expect(error).toBeInstanceOf(OotleSignerError)
    expect(error.code).toBe('failed')
    expect(mockedSendSignerCall).toHaveBeenCalledWith(
      'waitOotleTransaction',
      [{ transactionId: 'tx-1', timeoutSecs: 600 }],
      660000,
    )
  })

  it('rejects empty or whitespace-only string fields in signer replies', async () => {
    mockedSendSignerCall.mockResolvedValueOnce({ transactionId: '' })
    await expect(sendOotleStealth({ amount: '1', address: 'a', payRef: 'p' })).rejects.toMatchObject({
      code: 'failed',
    })

    mockedSendSignerCall.mockResolvedValueOnce({ transactionId: '   ' })
    await expect(sendOotleStealth({ amount: '1', address: 'a', payRef: 'p' })).rejects.toMatchObject({
      code: 'failed',
    })

    mockedSendSignerCall.mockResolvedValueOnce({ address: '', network: 'esmeralda' })
    await expect(getOotleAccount()).rejects.toMatchObject({ code: 'failed' })

    mockedSendSignerCall.mockResolvedValueOnce({ available: '', pending: '0' })
    await expect(getOotleBalance()).rejects.toMatchObject({ code: 'failed' })

    mockedSendSignerCall.mockResolvedValueOnce({ status: '  ' })
    await expect(waitOotleTransaction('tx-1', 10)).rejects.toMatchObject({ code: 'failed' })
  })

  it('validates transactionId and timeoutSecs bounds before calling waitOotleTransaction', async () => {
    for (const [txId, secs] of [
      ['', 60],
      ['   ', 60],
      ['tx-1', 0],
      ['tx-1', -5],
      ['tx-1', 601],
      ['tx-1', 1.5],
      ['tx-1', Number.NaN],
    ] as const) {
      const error = await waitOotleTransaction(txId, secs).catch((e) => e)
      expect(error).toBeInstanceOf(OotleSignerError)
      expect(error.code).toBe('invalid_arguments')
    }
    expect(mockedSendSignerCall).not.toHaveBeenCalled()
  })
})

describe('getOotleTransactionOutcome', () => {
  it('treats only final statuses as final', () => {
    expect(getOotleTransactionOutcome('Accepted')).toBe('accepted')
    expect(getOotleTransactionOutcome('Rejected')).toBe('failed')
    expect(getOotleTransactionOutcome('InvalidTransaction')).toBe('failed')
    expect(getOotleTransactionOutcome('OnlyFeeAccepted')).toBe('fee_only')
    expect(getOotleTransactionOutcome('Pending')).toBe('pending')
    expect(getOotleTransactionOutcome('New')).toBe('pending')
    expect(getOotleTransactionOutcome('DryRun')).toBe('pending')
  })
})

describe('isOotleSendRefused', () => {
  it('is true only for refusals where nothing was sent', () => {
    for (const code of ['denied', 'busy', 'invalid_arguments', 'l2_unavailable'] as const) {
      expect(isOotleSendRefused(new OotleSignerError(code))).toBe(true)
    }
    expect(isOotleSendRefused(new OotleSignerError('failed'))).toBe(false)
    expect(isOotleSendRefused(new Error('Signer call sendOotleStealth timed out'))).toBe(false)
  })
})
