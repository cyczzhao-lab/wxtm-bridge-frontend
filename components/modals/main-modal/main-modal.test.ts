import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { baseSepolia, mainnet, sepolia } from 'viem/chains'
import { UserTransactionDTO } from '@tari-project/wxtm-bridge-backend-api'
import type TariL1Signer from '@/clients/tari-l1-signer'
import type { WagmiAddress } from '@/contracts/deployments'
import type { BridgeRoute } from '@/utils/bridge-route'

const mocks = vi.hoisted(() => ({
  ethAddress: '0x1111111111111111111111111111111111111111' as `0x${string}` | undefined,
  isConnected: true,
  bridgeToEthereum: vi.fn(),
  bridgeOotleToEvm: vi.fn(),
  bridgeToTari: vi.fn(),
  getUserBackendBridgeTxs: vi.fn(),
  route: undefined as unknown as BridgeRoute,
  fromNetwork: { name: 'Tari', icon: '/icons/tari.png', token: 'XTM', option: 'Tari' as const },
  toNetwork: {
    name: 'Ethereum',
    icon: '/icons/eth.png',
    token: 'wXTM',
    option: { kind: 'evm' as const, chainId: 1, asset: 'wxtm' as const },
  },
  capturedReviewProps: undefined as
    | {
        handleBridgeToEthereum?: () => unknown
        handleBridgeToTari?: () => Promise<void>
      }
    | undefined,
  capturedModalButtonProps: undefined as { disabled?: boolean; onClick?: () => void } | undefined,
  pinnedInitialRouteKey: undefined as string | undefined,
}))

vi.mock('zustand', async () => {
  const { createStore } = await import('zustand/vanilla')
  type StateCreator<T> = import('zustand/vanilla').StateCreator<T>
  return {
    create:
      () =>
      <T>(init: StateCreator<T>) => {
        const api = createStore<T>()(init)
        const hook = (selector: (s: T) => unknown = (s) => s) => selector(api.getState())
        return Object.assign(hook, api)
      },
  }
})

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: <T>(initial: T | (() => T)) => {
      const value = typeof initial === 'function' ? (initial as () => T)() : initial
      if (mocks.pinnedInitialRouteKey !== undefined && typeof value === 'string') {
        return [mocks.pinnedInitialRouteKey as unknown as T, vi.fn()]
      }
      return [value, vi.fn()]
    },
  }
})

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => React.createElement('img', { alt: String(props.alt ?? '') }),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}))

vi.mock('i18next', () => ({
  default: {
    getFixedT: () => (key: string) => key,
  },
}))

vi.mock('wagmi', () => ({
  useConnection: () => ({ address: mocks.ethAddress, isConnected: mocks.isConnected }),
}))

vi.mock('@/hooks/use-bridge-route', () => ({
  useBridgeRoute: () => ({
    from: mocks.fromNetwork,
    to: mocks.toNetwork,
    route: mocks.route,
    assets: [mocks.route.asset],
  }),
}))

vi.mock('@/hooks/use-bridge-transaction', () => ({
  useBridgeTransaction: () => ({ getUserBackendBridgeTxs: mocks.getUserBackendBridgeTxs }),
}))

vi.mock('@/hooks/use-bridge-to-ethereum', () => ({
  useBridgeToEthereum: () => ({ bridgeToEthereum: mocks.bridgeToEthereum }),
}))

vi.mock('@/hooks/use-bridge-ootle-to-evm', () => ({
  useBridgeOotleToEvm: () => ({ bridgeOotleToEvm: mocks.bridgeOotleToEvm }),
}))

vi.mock('@/hooks/use-bridge-to-tari', () => ({
  useBridgeToTari: () => ({ bridgeToTari: mocks.bridgeToTari }),
}))

vi.mock('@/components/modals/modal-button', () => ({
  ModalButton: (props: { label: string; onClick?: () => void; disabled?: boolean }) => {
    mocks.capturedModalButtonProps = props
    return React.createElement('button', { disabled: props.disabled }, props.label)
  },
}))

const { useBridgeStore } = await import('@/store/bridge')
const { useTariAccountStore } = await import('@/store/account')
const { setSigner } = await import('@/store/signer')
const { ReviewModal } = await import('@/components/modals/review-modal')
const { MainModal } = await import('./main-modal')

function makeRoute(kind: 'wxtm' | 'ootle', chainId: number, isWrapping: boolean): BridgeRoute {
  return {
    isWrapping,
    asset: {
      kind,
      tariNetwork: kind === 'ootle' ? 'Ootle' : 'Tari',
      tariToken: kind === 'ootle' ? 'TARI' : 'XTM',
      evmToken: kind === 'ootle' ? 'wTARI' : 'wXTM',
      chainId,
      chainName: chainId === mainnet.id ? 'Ethereum' : 'Sepolia',
      status: 'active',
      tariDecimals: 6,
      evmDecimals: 18,
      minAmount: 1000,
      maxAmount: 1000000000,
      highThreshold: 100000,
      tokenAddress: '0x0000000000000000000000000000000000000001' as WagmiAddress,
      bridgeAddress: '0x0000000000000000000000000000000000000002' as WagmiAddress,
      explorerUrl: 'https://sepolia.etherscan.io',
      wrapFeeBps: 50,
      unwrapFeeBps: 50,
    },
  }
}

describe('MainModal wrap error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    mocks.ethAddress = '0x1111111111111111111111111111111111111111'
    mocks.isConnected = true
    mocks.route = makeRoute('wxtm', sepolia.id, true)
    mocks.getUserBackendBridgeTxs.mockResolvedValue(null)
    useBridgeStore.setState({
      bridgeError: '',
      unconfirmedPaymentId: '',
      exceededDailyLimit: true,
      tariColdWalletAddress: 'tari-cold-wallet',
      ootleColdAccountAddress: 'ootle-cold-account',
    })
    useTariAccountStore.setState({ ongoingBridgeTx: undefined })
    setSigner({ getOngoingBridgeTx: vi.fn(async () => undefined) } as unknown as TariL1Signer)
  })

  function renderMainModal(tariWalletAddress: string | undefined = 'tari-user-wallet') {
    const html = renderToStaticMarkup(
      React.createElement(MainModal, {
        success: false,
        failed: false,
        step: 1,
        amount: '1000',
        tariWalletAddress,
        ethereumAddress: mocks.ethAddress,
        feesData: {
          feeAmount: '5',
          amountAfterFee: '995',
          feePercentage: 0.5,
          isOverHighBridgeThreshold: false,
        },
        closeModalAction: vi.fn(),
        type: 'wrap',
      }),
    )
    return html
  }

  it('surfaces wrap_failed_message instead of freezing ReviewModal when pre-deposit wrap creation rejects', async () => {
    mocks.bridgeToEthereum.mockRejectedValueOnce(new Error('502 Bad Gateway'))
    renderMainModal()

    expect(mocks.capturedModalButtonProps?.disabled).toBe(false)
    mocks.capturedModalButtonProps?.onClick?.()
    await new Promise((r) => setTimeout(r, 0))

    expect(useBridgeStore.getState().bridgeError).toBe('wrap_failed_message')
  })

  it('clears premature PENDING ongoing record when pre-deposit storage fails before sendOneSided', async () => {
    mocks.bridgeToEthereum.mockImplementationOnce(async () => {
      useTariAccountStore.setState({
        ongoingBridgeTx: {
          destinationAddress: '0x1111111111111111111111111111111111111111',
          tokenAmount: '1000000000',
          amountAfterFee: '995000000',
          status: UserTransactionDTO.status.PENDING,
          createdAt: new Date().toISOString(),
          paymentId: 'pay-unsent',
          showModal: true,
          type: 'wrap',
        },
      })
      throw new Error('claimStoredWrap failed')
    })
    renderMainModal()
    mocks.capturedModalButtonProps?.onClick?.()
    await new Promise((r) => setTimeout(r, 0))

    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
    expect(useBridgeStore.getState().bridgeError).toBe('wrap_failed_message')
  })

  it('marks wrap_unconfirmed and preserves ongoing record when post-send confirmTokenSent rejects', async () => {
    setSigner({
      getOngoingBridgeTx: vi.fn(async () => ({ paymentId: 'pay-sent' })),
    } as unknown as TariL1Signer)
    mocks.bridgeToEthereum.mockImplementationOnce(async () => {
      useTariAccountStore.setState({
        ongoingBridgeTx: {
          destinationAddress: '0x1111111111111111111111111111111111111111',
          tokenAmount: '1000000000',
          amountAfterFee: '995000000',
          status: UserTransactionDTO.status.PENDING,
          createdAt: new Date().toISOString(),
          paymentId: 'pay-sent',
          showModal: true,
          type: 'wrap',
        },
      })
      throw new Error('confirmTokenSent 500')
    })
    renderMainModal()
    mocks.capturedModalButtonProps?.onClick?.()
    await new Promise((r) => setTimeout(r, 0))

    expect(useBridgeStore.getState().bridgeError).toBe('wrap_unconfirmed')
    expect(useBridgeStore.getState().unconfirmedPaymentId).toBe('pay-sent')
    expect(useTariAccountStore.getState().ongoingBridgeTx?.paymentId).toBe('pay-sent')
  })

  it('clears exceededDailyLimit and isolates post-wrap history refresh failures', async () => {
    mocks.bridgeToEthereum.mockResolvedValueOnce(undefined)
    mocks.getUserBackendBridgeTxs.mockRejectedValueOnce(new Error('history timeout'))
    renderMainModal()

    mocks.capturedModalButtonProps?.onClick?.()
    await new Promise((r) => setTimeout(r, 0))

    expect(useBridgeStore.getState().exceededDailyLimit).toBe(false)
    expect(useBridgeStore.getState().bridgeError).toBe('')
  })
})

describe('ReviewModal confirmation guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.ethAddress = '0x1111111111111111111111111111111111111111'
    mocks.route = makeRoute('ootle', baseSepolia.id, true)
    useBridgeStore.setState({
      tariColdWalletAddress: 'tari-cold-wallet',
      ootleColdAccountAddress: 'ootle-cold-account',
    })
  })

  it('renders without crashing and disables Confirm & Bridge when addresses or wrap fees are missing', () => {
    mocks.ethAddress = undefined
    expect(() =>
      renderToStaticMarkup(
        React.createElement(ReviewModal, {
          closeModalAction: vi.fn(),
          amount: '1000',
          tariWalletAddress: undefined,
          feesData: {
            feeAmount: '',
            amountAfterFee: '',
            feePercentage: undefined,
            isOverHighBridgeThreshold: false,
          },
          handleBridgeToEthereum: vi.fn(),
          handleBridgeToTari: vi.fn(),
        }),
      ),
    ).not.toThrow()
    expect(mocks.capturedModalButtonProps?.disabled).toBe(true)

    // Connected EVM address and Tari address present, wrap fee still undefined -> disabled for wrap
    mocks.ethAddress = '0x1111111111111111111111111111111111111111'
    renderToStaticMarkup(
      React.createElement(ReviewModal, {
        closeModalAction: vi.fn(),
        amount: '1000',
        tariWalletAddress: 'otl_esm_1234',
        feesData: {
          feeAmount: '',
          amountAfterFee: '',
          feePercentage: undefined,
          isOverHighBridgeThreshold: false,
        },
        handleBridgeToEthereum: vi.fn(),
        handleBridgeToTari: vi.fn(),
      }),
    )
    expect(mocks.capturedModalButtonProps?.disabled).toBe(true)

    // Unwrap with unknown feePercentage IS allowed when addresses are present
    mocks.route = makeRoute('wxtm', sepolia.id, false)
    renderToStaticMarkup(
      React.createElement(ReviewModal, {
        closeModalAction: vi.fn(),
        amount: '1000',
        tariWalletAddress: 'tari-addr',
        feesData: {
          feeAmount: '',
          amountAfterFee: '',
          feePercentage: undefined,
          isOverHighBridgeThreshold: false,
        },
        handleBridgeToEthereum: vi.fn(),
        handleBridgeToTari: vi.fn(),
      }),
    )
    expect(mocks.capturedModalButtonProps?.disabled).toBe(false)
  })

  it('disables Confirm & Bridge if the live route drifts while ReviewModal remains open', () => {
    mocks.pinnedInitialRouteKey = undefined

    // Initial render on Ootle -> wTARI
    mocks.route = makeRoute('ootle', baseSepolia.id, true)
    renderToStaticMarkup(
      React.createElement(ReviewModal, {
        closeModalAction: vi.fn(),
        amount: '1000',
        tariWalletAddress: 'otl_esm_1234',
        feesData: {
          feeAmount: '5',
          amountAfterFee: '995',
          feePercentage: 0.5,
          isOverHighBridgeThreshold: false,
        },
        handleBridgeToEthereum: vi.fn(),
        handleBridgeToTari: vi.fn(),
      }),
    )
    expect(mocks.capturedModalButtonProps?.disabled).toBe(false)

    // Pin the mounted route key and simulate background registry refresh falling back to Tari -> wXTM
    mocks.pinnedInitialRouteKey = `ootle:${baseSepolia.id}:wrap`
    mocks.route = makeRoute('wxtm', sepolia.id, true)
    const bridgeHandler = vi.fn()
    renderToStaticMarkup(
      React.createElement(ReviewModal, {
        closeModalAction: vi.fn(),
        amount: '1000',
        tariWalletAddress: 'tari-addr',
        feesData: {
          feeAmount: '5',
          amountAfterFee: '995',
          feePercentage: 0.5,
          isOverHighBridgeThreshold: false,
        },
        handleBridgeToEthereum: bridgeHandler,
        handleBridgeToTari: vi.fn(),
      }),
    )
    expect(mocks.capturedModalButtonProps?.disabled).toBe(true)
    mocks.capturedModalButtonProps?.onClick?.()
    expect(bridgeHandler).not.toHaveBeenCalled()
    mocks.pinnedInitialRouteKey = undefined
  })
})
