import { afterEach, describe, expect, it, vi } from 'vitest'
import { mainnet } from 'viem/chains'
import useAppStore from '@/store/app'
import { getConfig, isAllowedRpcUrl } from './config'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('isAllowedRpcUrl in a production build', () => {
  it('keeps https RPC URLs only and rejects embedded credentials', () => {
    expect(isAllowedRpcUrl('https://rpc.example.org/key')).toBe(true)
    expect(isAllowedRpcUrl('https://user:secret@rpc.example.org/key')).toBe(false)
    expect(isAllowedRpcUrl('https://user@rpc.example.org/key')).toBe(false)
    expect(isAllowedRpcUrl('http://rpc.example.org')).toBe(false)
    expect(isAllowedRpcUrl('ws://rpc.example.org')).toBe(false)
    expect(isAllowedRpcUrl('')).toBe(false)
    expect(isAllowedRpcUrl('rpc.example.org')).toBe(false)
  })
})

describe('isAllowedRpcUrl in dev builds', () => {
  it('restricts http RPC URLs in UNIVERSE_DEV_BUILD to localhost, matching CSP', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_ALLOW_UNIVERSE_DEV_ORIGIN', 'true')
    vi.resetModules()
    const mod = await import('./config')
    expect(mod.isAllowedRpcUrl('http://localhost:8545')).toBe(true)
    expect(mod.isAllowedRpcUrl('http://rpc.example.org:8545')).toBe(false)
    expect(mod.isAllowedRpcUrl('http://user:pass@localhost:8545')).toBe(false)
  })

  it('allows loopback http RPC URLs on the standalone dev server and rejects remote http', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('NEXT_PUBLIC_ALLOW_UNIVERSE_DEV_ORIGIN', 'false')
    vi.resetModules()
    const mod = await import('./config')
    expect(mod.isAllowedRpcUrl('http://localhost:8545')).toBe(true)
    expect(mod.isAllowedRpcUrl('http://127.0.0.1:8545')).toBe(true)
    expect(mod.isAllowedRpcUrl('http://[::1]:8545')).toBe(true)
    expect(mod.isAllowedRpcUrl('http://rpc.example.org:8545')).toBe(false)
  })
})

describe('getConfig ethereumNodes merging', () => {
  it('preserves valid RPC URLs when multiple node entries share the same chainId', async () => {
    const httpCalls: (string | undefined)[] = []
    vi.doMock('wagmi', async (importOriginal) => {
      const actual = await importOriginal<typeof import('wagmi')>()
      return {
        ...actual,
        http: (url?: string) => {
          if (url !== undefined) httpCalls.push(url)
          return actual.http(url)
        },
      }
    })
    vi.resetModules()
    const storeMod = (await import('@/store/app')).default
    storeMod.setState({
      walletConnectProjectId: 'wc-test',
      network: 'mainnet',
      ethereumNodes: [
        { chainId: mainnet.id, urls: ['https://rpc-a.example.org', 'https://rpc-b.example.org'] },
        { chainId: mainnet.id, urls: ['http://insecure.example.org', 'https://rpc-b.example.org', 'https://rpc-c.example.org'] },
      ],
    })
    const { getConfig: freshGetConfig } = await import('./config')
    freshGetConfig('wc-test')

    expect(httpCalls).toEqual([
      'https://rpc-a.example.org',
      'https://rpc-b.example.org',
      'https://rpc-c.example.org',
    ])
    vi.doUnmock('wagmi')
    useAppStore.setState({ ethereumNodes: [], network: '', walletConnectProjectId: '' })
    void getConfig
  })
})
