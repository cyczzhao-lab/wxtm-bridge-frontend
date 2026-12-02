import { describe, expect, it } from 'vitest'
import { isAllowedRpcUrl } from './config'

describe('isAllowedRpcUrl in a production build', () => {
  it('keeps https RPC URLs only', () => {
    expect(isAllowedRpcUrl('https://rpc.example.org/key')).toBe(true)
    expect(isAllowedRpcUrl('http://rpc.example.org')).toBe(false)
    expect(isAllowedRpcUrl('ws://rpc.example.org')).toBe(false)
    expect(isAllowedRpcUrl('')).toBe(false)
    expect(isAllowedRpcUrl('rpc.example.org')).toBe(false)
  })
})
