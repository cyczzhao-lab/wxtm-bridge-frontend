import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EthereumNodesService, OpenAPI } from '@tari-project/wxtm-bridge-backend-api'
import type TariL1Signer from '@/clients/tari-l1-signer'
import useAppStore, { setAppConfig } from './app'
import { setSigner } from './signer'

describe('setAppConfig', () => {
  beforeEach(() => {
    OpenAPI.BASE = ''
    useAppStore.setState({
      walletConnectProjectId: '',
      bridgeAPI: '',
      isMainNet: false,
      network: '',
      ethereumNodes: [],
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(EthereumNodesService, 'getPublicNodes').mockImplementation(
      () =>
        Object.assign(Promise.resolve([]), {
          cancel: vi.fn(),
        }) as unknown as ReturnType<typeof EthereumNodesService.getPublicNodes>,
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('leaves isMainNet false when Universe does not confirm the network', async () => {
    const getNetwork = vi.fn(async () => {
      throw new Error('Universe returned an unknown network')
    })
    setSigner({ getNetwork } as unknown as TariL1Signer)

    await setAppConfig()

    expect(getNetwork).toHaveBeenCalled()
    expect(useAppStore.getState().isMainNet).toBe(false)
    expect(useAppStore.getState().walletConnectProjectId).toBe('')
  })

  it('strips trailing slashes from bridgeAPI before assigning OpenAPI.BASE', async () => {
    setSigner({
      getNetwork: vi.fn(async () => 'esmeralda'),
      getBridgeEnvs: vi.fn(async () => ['wc-proj', 'https://bridge.example/api///']),
      getAppLanguage: vi.fn(async () => undefined),
    } as unknown as TariL1Signer)

    await setAppConfig()

    expect(OpenAPI.BASE).toBe('https://bridge.example/api')
    expect(useAppStore.getState().bridgeAPI).toBe('https://bridge.example/api')
    expect(useAppStore.getState().walletConnectProjectId).toBe('wc-proj')
  })

  it.each([
    ['embedded credentials', 'https://user:secret@bridge.example'],
    ['query parameters', 'https://bridge.example?env=prod'],
    ['fragment identifier', 'https://bridge.example#frag'],
    ['remote cleartext http', 'http://bridge.example'],
  ])('rejects bridgeAPI with %s without exposing walletConnectProjectId', async (_, badUrl) => {
    setSigner({
      getNetwork: vi.fn(async () => 'mainnet'),
      getBridgeEnvs: vi.fn(async () => ['wc-proj', badUrl]),
      getAppLanguage: vi.fn(async () => undefined),
    } as unknown as TariL1Signer)

    await setAppConfig()

    expect(OpenAPI.BASE).toBe('')
    expect(useAppStore.getState().bridgeAPI).toBe('')
    expect(useAppStore.getState().walletConnectProjectId).toBe('')
    expect(useAppStore.getState().isMainNet).toBe(false)
    expect(EthereumNodesService.getPublicNodes).not.toHaveBeenCalled()
  })

  it('normalizes mixed-case NEXT_PUBLIC_TARI_NETWORK in development so isMainNet matches cold-wallet lookup', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('NEXT_PUBLIC_TARI_NETWORK', '  MainNet ')
    vi.stubEnv('NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID', 'wc-dev')
    vi.stubEnv('NEXT_PUBLIC_BACKEND_API_URL', 'http://127.0.0.1:3001/')
    setSigner({
      getAppLanguage: vi.fn(async () => undefined),
    } as unknown as TariL1Signer)

    await setAppConfig()

    expect(useAppStore.getState().network).toBe('mainnet')
    expect(useAppStore.getState().isMainNet).toBe(true)
    expect(OpenAPI.BASE).toBe('http://127.0.0.1:3001')
  })
})
