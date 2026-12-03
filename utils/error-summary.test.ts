import { describe, expect, it } from 'vitest'
import { HttpRequestError } from 'viem'
import { errorSummary } from './error-summary'

describe('errorSummary', () => {
  it('keeps only the short message of a viem error', () => {
    const error = new HttpRequestError({
      url: 'https://rpc.example/secret-key',
      body: { method: 'eth_call', params: [{ from: '0x1111111111111111111111111111111111111111' }] },
      status: 500,
    })
    expect(error.message).toContain('secret-key')
    expect(errorSummary(error)).toBe('HTTP request failed.')
  })
})
