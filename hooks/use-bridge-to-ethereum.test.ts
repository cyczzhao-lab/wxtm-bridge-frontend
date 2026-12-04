// Drives the real wrap hook outside React to check what a send Universe refuses leaves behind.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type TariL1Signer from '@/clients/tari-l1-signer'

const mocks = vi.hoisted(() => ({
  createWrapTokenTransaction: vi.fn(),
  updateToTokensSent: vi.fn(),
  getUserBackendBridgeTxs: vi.fn(),
  getWrapTokenParams: vi.fn(),
  sendErrorMessage: vi.fn(),
  pins: {} as Record<string, string>,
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
vi.mock('i18next', () => ({ default: { getFixedT: () => (key: string) => key } }))
vi.mock('@tanstack/react-query', () => ({
  useMutation: ({ mutationFn }: { mutationFn: (...args: unknown[]) => unknown }) => ({ mutateAsync: mutationFn }),
}))
vi.mock('./use-bridge-transaction', () => ({
  useBridgeTransaction: () => ({ getUserBackendBridgeTxs: mocks.getUserBackendBridgeTxs }),
}))
// test-local pinned cold wallets, filled in beforeEach
vi.mock('@/config/bridge-addresses', () => ({ TARI_COLD_WALLET_ADDRESSES: mocks.pins }))
vi.mock('@/utils/universe', () => ({ sendErrorMessage: mocks.sendErrorMessage }))
vi.mock('@tari-project/wxtm-bridge-backend-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tari-project/wxtm-bridge-backend-api')>()),
  WrapTokenService: {
    createWrapTokenTransaction: mocks.createWrapTokenTransaction,
    updateToTokensSent: mocks.updateToTokensSent,
    getWrapTokenParams: mocks.getWrapTokenParams,
  },
}))

const { ApiError, UserTransactionDTO, UserUnwrappedTransactionDTO } = await import('@tari-project/wxtm-bridge-backend-api')
const { useBridgeStore } = await import('@/store/bridge')
const { useTariAccountStore } = await import('@/store/account')
const { setSigner } = await import('@/store/signer')
const useAppStore = (await import('@/store/app')).default
const { useBridgeToEthereum } = await import('./use-bridge-to-ethereum')

const { SignerRefusedError, SignerTimeoutError } = await import('@/clients/tari-l1-signer')

const PAYMENT_ID = 'payment-1'

describe('useBridgeToEthereum when the send is not confirmed', () => {
  let stored: { paymentId: string } | undefined
  const signer = {
    getBaseNodeStatus: vi.fn(async () => ({})),
    getOngoingBridgeTx: vi.fn(async () => stored),
    setOngoingBridgeTx: vi.fn(async (tx: { paymentId: string }) => {
      stored = tx
      return true
    }),
    removeOngoingBridgeTx: vi.fn(async () => {
      stored = undefined
      return true
    }),
    sendOneSided: vi.fn(),
  }

  const WRAP = { amount: '10', ethAddress: '0x1', amountAfterFee: '9' } as const

  beforeEach(() => {
    stored = undefined
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    mocks.createWrapTokenTransaction.mockResolvedValue({ paymentId: PAYMENT_ID })
    setSigner(signer as unknown as TariL1Signer)
    useTariAccountStore.setState({ tariAccount: { account_id: 0, address: 'tari-address' } })
    useBridgeStore.setState({ bridgeError: '', tariColdWalletAddress: 'cold-wallet' })
  })

  it.each(['Wraps are paused', 'Wrap submissions are paused'])(
    'does not store or send when the backend says %s',
    async (message) => {
      const error = new ApiError(
        { method: 'POST', url: '/wrap-token' },
        { url: '', ok: false, status: 400, statusText: '', body: { message } },
        message,
      )
      mocks.createWrapTokenTransaction.mockRejectedValueOnce(error)
      useTariAccountStore.setState({ ongoingBridgeTx: undefined })

      await expect(useBridgeToEthereum().bridgeToEthereum(WRAP)).rejects.toBe(error)
      expect(signer.setOngoingBridgeTx).not.toHaveBeenCalled()
      expect(signer.sendOneSided).not.toHaveBeenCalled()
      expect(stored).toBeUndefined()
      expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
    },
  )

  it('fails the wrap and clears the stored record when Universe refused the request', async () => {
    signer.sendOneSided.mockRejectedValue(new SignerRefusedError('Invalid arguments'))
    await useBridgeToEthereum().bridgeToEthereum(WRAP)

    expect(useBridgeStore.getState().bridgeError).toBe('wrap_send_failed')
    expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({
      paymentId: PAYMENT_ID,
      status: UserTransactionDTO.status.TIMEOUT,
      showModal: true,
    })
    expect(signer.removeOngoingBridgeTx).toHaveBeenCalled()
    expect(stored).toBeUndefined()
    expect(mocks.updateToTokensSent).not.toHaveBeenCalled()
  })

  it.each([
    ['Universe returned false', new Error('Universe did not send the transaction')],
    ['the call timed out', new SignerTimeoutError('timed out')],
    ['Universe answered with a resultError', 'Error: wallet failure'],
  ])('keeps the stored record and asks the user to check when %s', async (_, error) => {
    signer.sendOneSided.mockRejectedValue(error)
    await useBridgeToEthereum().bridgeToEthereum(WRAP)

    expect(useBridgeStore.getState().bridgeError).toBe('wrap_unconfirmed')
    expect(useTariAccountStore.getState().ongoingBridgeTx?.status).toBe(UserTransactionDTO.status.PENDING)
    expect(signer.removeOngoingBridgeTx).not.toHaveBeenCalled()
    expect(stored).toMatchObject({ paymentId: PAYMENT_ID })
    expect(mocks.updateToTokensSent).not.toHaveBeenCalled()
  })
})

// Two valid mainnet single addresses (Ristretto base point key) that differ only in their features byte.
const PINNED = '122ARDuM8KMpBJbqWScWawZH6tADYYUZi4ieMss2phuTSqR2'
const OTHER = '132ARDuM8KMpBJbqWScWawZH6tADYYUZi4ieMss2phuTSqRY'

describe('useBridgeToEthereum pinned deposit address (SEC-27)', () => {
  const signer = {
    getBaseNodeStatus: vi.fn(async () => ({})),
    getOngoingBridgeTx: vi.fn(async () => undefined),
    setOngoingBridgeTx: vi.fn(async () => true),
    removeOngoingBridgeTx: vi.fn(async () => true),
    sendOneSided: vi.fn(async () => true),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    mocks.pins.mainnet = PINNED
    mocks.createWrapTokenTransaction.mockResolvedValue({ paymentId: PAYMENT_ID })
    mocks.updateToTokensSent.mockResolvedValue({ success: true })
    setSigner(signer as unknown as TariL1Signer)
    useAppStore.setState({ network: 'mainnet' })
    useTariAccountStore.setState({ tariAccount: { account_id: 0, address: 'tari-address' } })
    useBridgeStore.setState({
      bridgeError: '',
      tariColdWalletAddress: '',
      wrapTokenFeePercentageBps: 50,
      depositAddressUnverified: { Tari: false, Ootle: false },
    })
  })

  it('takes the pinned address and the fee when the params match it', async () => {
    useAppStore.setState({ network: 'MainNet' })
    mocks.getWrapTokenParams.mockResolvedValue({ coldWalletAddress: PINNED, wrapTokenFeePercentageBps: 30 })
    expect(await useBridgeToEthereum().getBridgeTxParams()).toBe(true)
    expect(useBridgeStore.getState()).toMatchObject({ tariColdWalletAddress: PINNED, wrapTokenFeePercentageBps: 30 })
    expect(mocks.sendErrorMessage).not.toHaveBeenCalled()
  })

  it.each([
    ['the params name another address', () => {}],
    ['the network has no pinned address', () => (mocks.pins.mainnet = '')],
  ])('blocks wraps and reports when %s', async (_, arrange) => {
    arrange()
    mocks.getWrapTokenParams.mockResolvedValue({ coldWalletAddress: OTHER, wrapTokenFeePercentageBps: 30 })
    expect(await useBridgeToEthereum().getBridgeTxParams()).toBe(false)
    expect(useBridgeStore.getState().tariColdWalletAddress).toBe('')
    expect(useBridgeStore.getState().depositAddressUnverified.Tari).toBe(true)
    expect(mocks.sendErrorMessage).toHaveBeenCalledTimes(1)

    await useBridgeToEthereum().bridgeToEthereum({ amount: '10', ethAddress: '0x1', amountAfterFee: '9' })
    expect(useBridgeStore.getState().bridgeError).toBe('deposit_address_unverified')
    expect(mocks.createWrapTokenTransaction).not.toHaveBeenCalled()
    expect(signer.sendOneSided).not.toHaveBeenCalled()
  })

  it('rejects when the params cannot be fetched, so the caller retries', async () => {
    mocks.getWrapTokenParams.mockRejectedValue(new Error('offline'))
    await expect(useBridgeToEthereum().getBridgeTxParams()).rejects.toThrow('offline')
    expect(useBridgeStore.getState().tariColdWalletAddress).toBe('')
  })

  it('sends the normalised amount to the pinned address, then reports tokens sent', async () => {
    mocks.getWrapTokenParams.mockResolvedValue({ coldWalletAddress: PINNED, wrapTokenFeePercentageBps: 30 })
    await useBridgeToEthereum().getBridgeTxParams()
    await useBridgeToEthereum().bridgeToEthereum({ amount: '1,000.50', ethAddress: '0x1', amountAfterFee: '997' })
    expect(signer.sendOneSided).toHaveBeenCalledWith({ amount: '1000.5', address: PINNED, paymentId: PAYMENT_ID })
    expect(mocks.updateToTokensSent).toHaveBeenCalledTimes(1)
    expect(signer.sendOneSided.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.updateToTokensSent.mock.invocationCallOrder[0],
    )
  })
})

describe('useBridgeToEthereum getBridgeTxParams unwrap fee', () => {
  const PARAMS = { coldWalletAddress: 'cold-wallet', wrapTokenFeePercentageBps: 30 }

  beforeEach(() => {
    useBridgeStore.setState({ unwrapTokenFeePercentageBps: undefined })
  })

  it('stores the unwrap fee when the backend reports it', async () => {
    mocks.getWrapTokenParams.mockResolvedValue({ ...PARAMS, unwrapTokenFeePercentageBps: 40 })
    await useBridgeToEthereum().getBridgeTxParams()
    expect(useBridgeStore.getState()).toMatchObject({ wrapTokenFeePercentageBps: 30, unwrapTokenFeePercentageBps: 40 })
  })

  it.each([
    ['absent', PARAMS],
    ['not a basis-point figure', { ...PARAMS, unwrapTokenFeePercentageBps: '40' }],
  ])('leaves the unwrap fee unknown when it is %s', async (_, params) => {
    mocks.getWrapTokenParams.mockResolvedValue(params)
    await useBridgeToEthereum().getBridgeTxParams()
    expect(useBridgeStore.getState().unwrapTokenFeePercentageBps).toBeUndefined()
  })
})

describe('useBridgeToEthereum while an earlier burn is unconfirmed (SEC-28)', () => {
  it('starts no wrap and keeps the burn record', async () => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setSigner({ getOngoingBridgeTx: vi.fn() } as unknown as TariL1Signer)
    const burn = {
      type: 'unwrap' as const,
      paymentId: '',
      amount: '1000000000000000000',
      amountAfterFee: '',
      createdAt: '2026-12-01T10:00:00.000Z',
      transactionHash: '0xearlier',
      blockTimestamp: '',
      status: UserUnwrappedTransactionDTO.status.PENDING,
      destinationAddress: 'tari-me',
      unconfirmedBurnChainId: 11155111,
    }
    useTariAccountStore.setState({ tariAccount: { account_id: 0, address: 'tari-address' }, ongoingBridgeTx: burn })
    // the deposit address is verified, so only the burn holds the wrap back
    useBridgeStore.setState({ bridgeError: '', tariColdWalletAddress: 'cold-wallet' })

    await useBridgeToEthereum().bridgeToEthereum({ amount: '10', ethAddress: '0x1', amountAfterFee: '9' })

    expect(mocks.createWrapTokenTransaction).not.toHaveBeenCalled()
    expect(useBridgeStore.getState().bridgeError).toBe('bridge_blocked_by_unwrap')
    expect(useTariAccountStore.getState().ongoingBridgeTx).toEqual(burn)
  })
})
