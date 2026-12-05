import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { base, mainnet } from 'viem/chains'
import type { AssetConfig } from '@/utils/bridge-route'
import type { WagmiAddress } from '@/contracts/deployments'

const mockGetConnection = vi.fn()
const mockSwitchChain = vi.fn()
const mockRequest = vi.fn()
const mockGetWalletClient = vi.fn()
const mockConnect = vi.fn()

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const hooks = {
    useState: <T>(initial: T) => [initial, vi.fn()],
    useMemo: <T>(compute: () => T) => compute(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useSyncExternalStore: <T>(_subscribe: unknown, getSnapshot: () => T) => getSnapshot(),
  }
  return {
    ...actual,
    ...hooks,
  }
})

vi.mock('wagmi', () => ({
  useConfig: () => ({ id: 'wagmi-cfg' }),
  useConnectors: () => [{ uid: 'wc-1', name: 'WalletConnect' }],
  useConnect: () => ({ mutateAsync: mockConnect, status: 'idle' }),
  useConnection: () => ({ address: '0x00000000000000000000000000000000000000aa', chain: mainnet }),
}))

vi.mock('wagmi/actions', () => ({
  getConnection: (...args: unknown[]) => mockGetConnection(...args),
  switchChain: (...args: unknown[]) => mockSwitchChain(...args),
  getWalletClient: (...args: unknown[]) => mockGetWalletClient(...args),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/store/signer', () => ({
  default: () => null,
}))

vi.mock('@/store/account', () => ({
  useTariAccountStore: () => undefined,
  removeOngoingTransaction: vi.fn(),
}))

vi.mock('@/hooks/use-bridge-route', () => ({
  useBridgeRoute: () => ({
    route: {
      isWrapping: true,
      asset: {
        kind: 'wxtm',
        tariNetwork: 'Tari',
        tariToken: 'XTM',
        evmToken: 'wXTM',
        chainId: mainnet.id,
        chainName: 'Ethereum',
        status: 'active',
        tariDecimals: 6,
        evmDecimals: 18,
        minAmount: 1000,
        maxAmount: 1000000000,
        highThreshold: 100000,
        tokenAddress: '0x0000000000000000000000000000000000000001' as WagmiAddress,
        bridgeAddress: '0x0000000000000000000000000000000000000002' as WagmiAddress,
        explorerUrl: 'https://etherscan.io',
        wrapFeeBps: 50,
        unwrapFeeBps: 50,
      },
    },
  }),
}))

const { useWalletUtils } = await import('./use-wallet')
const { default: ConnectionModal } = await import('@/components/modals/connection-modal/connection-modal')
const { SuccessModal } = await import('@/components/modals/success-modal/success-modal')

const wxtmAsset: AssetConfig = {
  kind: 'wxtm',
  tariNetwork: 'Tari',
  tariToken: 'XTM',
  evmToken: 'wXTM',
  chainId: mainnet.id,
  chainName: 'Ethereum',
  status: 'active',
  tariDecimals: 6,
  evmDecimals: 18,
  minAmount: 1000,
  maxAmount: 1000000000,
  highThreshold: 100000,
  tokenAddress: '0x0000000000000000000000000000000000000001' as WagmiAddress,
  bridgeAddress: '0x0000000000000000000000000000000000000002' as WagmiAddress,
  explorerUrl: 'https://etherscan.io',
  wrapFeeBps: 50,
  unwrapFeeBps: 50,
}

beforeEach(() => {
  mockGetConnection.mockReset()
  mockSwitchChain.mockReset()
  mockRequest.mockReset().mockResolvedValue(true)
  mockGetWalletClient.mockReset().mockResolvedValue({ request: mockRequest })
  mockConnect.mockReset()
})

function findButtons(node: unknown): React.ReactElement<{ onClick?: () => unknown }>[] {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(findButtons)
  const el = node as React.ReactElement<{ children?: unknown; onClick?: () => unknown }>
  const own = el.type === 'button' ? [el] : []
  return [...own, ...findButtons(el.props?.children)]
}

function findByProp<K extends string>(node: unknown, prop: K): React.ReactElement<Record<K, () => unknown>>[] {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap((child) => findByProp(child, prop))
  const el = node as React.ReactElement<Record<string, unknown> & { children?: unknown }>
  const own = el.props && typeof el.props[prop] === 'function' ? [el as React.ReactElement<Record<K, () => unknown>>] : []
  return [...own, ...findByProp(el.props?.children, prop)]
}

describe('useWalletUtils and wallet modals', () => {
  it('requests the wallet client scoped to asset.chainId after switching chains', async () => {
    mockGetConnection.mockReturnValue({ chainId: base.id })
    const { addTokenToWalletAction } = useWalletUtils()
    await addTokenToWalletAction(wxtmAsset, true)

    expect(mockSwitchChain).toHaveBeenCalledWith({ id: 'wagmi-cfg' }, { chainId: mainnet.id })
    expect(mockGetWalletClient).toHaveBeenCalledWith({ id: 'wagmi-cfg' }, { chainId: mainnet.id })
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'wallet_watchAsset',
      }),
    )
  })

  it('switches to the wXTM asset chain from SuccessModal when the wallet is connected to another chain', async () => {
    mockGetConnection.mockReturnValue({ chainId: base.id })
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const tree = SuccessModal({
      closeModalAction: vi.fn(),
      amount: '1000',
      tariWalletAddress: 'tari-addr',
      ethereumAddress: '0x00000000000000000000000000000000000000aa',
      type: 'wrap',
      asset: wxtmAsset,
    })
    const clickableSpans = findByProp(tree, 'onClick').filter((el) => el.type === 'span')
    expect(clickableSpans).toHaveLength(1)
    clickableSpans[0].props.onClick()
    await new Promise((r) => setTimeout(r, 0))

    expect(mockSwitchChain).toHaveBeenCalledWith({ id: 'wagmi-cfg' }, { chainId: mainnet.id })
    expect(mockGetWalletClient).toHaveBeenCalledWith({ id: 'wagmi-cfg' }, { chainId: mainnet.id })
  })

  it('awaits connect() in ConnectionModal so rejected WalletConnect attempts do not leak unhandled rejections', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockConnect.mockRejectedValueOnce(new Error('User rejected request'))

    const tree = ConnectionModal({ closeModalAction: vi.fn() })
    const buttons = findButtons(tree)
    const connectButton = buttons[1]
    await connectButton.props.onClick?.()

    expect(mockConnect).toHaveBeenCalledTimes(1)
    expect(errSpy).toHaveBeenCalledWith('WC Connect Error: ', 'User rejected request')
    errSpy.mockRestore()
  })
})
