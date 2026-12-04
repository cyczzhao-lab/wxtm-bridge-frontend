// Drives the real history hook outside React: the wXTM listings carry only a reference (SEC-20).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { baseSepolia } from 'viem/chains'

const mocks = vi.hoisted(() => ({
  wraps: vi.fn(),
  unwraps: vi.fn(),
  ootleWraps: vi.fn(),
  ootleUnwraps: vi.fn(),
  evm: { address: undefined as string | undefined },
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
vi.mock('wagmi', () => ({ useConnection: () => mocks.evm }))
vi.mock('@tari-project/wxtm-bridge-backend-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tari-project/wxtm-bridge-backend-api')>()),
  WrapTokenService: { getUserTransactions: mocks.wraps },
  TokensUnwrappedService: { getUserTransactions: mocks.unwraps },
  OotleWrapTokenService: { getOotleUserWrapTransactions: mocks.ootleWraps, lookupOotleWraps: vi.fn() },
  OotleTokensUnwrappedService: { getOotleUserUnwrapTransactions: mocks.ootleUnwraps },
}))

const { UserTransactionDTO, UserUnwrappedTransactionDTO } = await import('@tari-project/wxtm-bridge-backend-api')
const { hasUnconfirmedBurn, saveUnconfirmedBurn, useTariAccountStore } = await import('@/store/account')
const useAppStore = (await import('@/store/app')).default
const { ootleWrapReference } = await import('@/utils/ootle-wrap-reference')
const { useBridgeTransaction } = await import('./use-bridge-transaction')

const PAYMENT_ID = '9b2f4c1e-3a5d-4e6f-8a7b-1c2d3e4f5a6b'
const listed = (status: (typeof UserTransactionDTO.status)[keyof typeof UserTransactionDTO.status]) => ({
  reference: ootleWrapReference(PAYMENT_ID),
  tokenAmount: '1000',
  amountAfterFee: '997',
  feeAmount: '3',
  createdAt: '2026-11-10T10:00:00.000Z',
  status,
  destinationAddress: '0x1',
})

describe('wXTM history keyed by reference (SEC-20)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.unwraps.mockResolvedValue({ transactions: [], total: 0 })
    useTariAccountStore.setState({
      tariAccount: { account_id: 1, address: 'tari-me' },
      ootleAccount: undefined,
      heldBurn: undefined,
      lastOngoingPaymentIdFromTU: '',
      ongoingBridgeTx: {
        type: 'wrap',
        paymentId: PAYMENT_ID,
        tokenAmount: '1000',
        amountAfterFee: '997',
        createdAt: '2026-11-10T10:00:01.000Z',
        status: UserTransactionDTO.status.PENDING,
        destinationAddress: '0x1',
      },
    })
  })

  it('pages the wrap list and keeps the real paymentId of the stored wrap when it completes', async () => {
    mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.SUCCESS)], total: 1 })

    const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

    expect(mocks.wraps).toHaveBeenCalledWith('tari-me')
    expect(ongoing).toMatchObject({ paymentId: PAYMENT_ID, status: UserTransactionDTO.status.SUCCESS })
  })

  it('updates only the status of the stored wrap while it is on hold', async () => {
    mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.ON_HOLD)], total: 1 })

    const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

    expect(ongoing).toMatchObject({ paymentId: PAYMENT_ID, status: UserTransactionDTO.status.ON_HOLD })
  })

  describe('after a restart, with only the id Universe stored', () => {
    beforeEach(() => {
      useTariAccountStore.setState({ ongoingBridgeTx: undefined, lastOngoingPaymentIdFromTU: PAYMENT_ID })
    })

    it('stores an in-progress wrap under its real paymentId', async () => {
      mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.PENDING)], total: 1 })

      await useBridgeTransaction().getUserBackendBridgeTxs()

      expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({ paymentId: PAYMENT_ID })
    })

    it('completes the wrap under its real paymentId, even once one was stored under the reference', async () => {
      useTariAccountStore.setState({
        ongoingBridgeTx: {
          type: 'wrap',
          paymentId: ootleWrapReference(PAYMENT_ID),
          tokenAmount: '1000',
          amountAfterFee: '997',
          createdAt: '2026-11-10T10:00:00.000Z',
          status: UserTransactionDTO.status.PENDING,
          destinationAddress: '0x1',
        },
      })
      mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.SUCCESS)], total: 1 })

      const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

      expect(ongoing).toMatchObject({ paymentId: PAYMENT_ID, status: UserTransactionDTO.status.SUCCESS })
    })
  })

  it('shows a burn rejected for its target as failed, found by its transaction hash (SEC-20)', async () => {
    const BURNER = '0x1111111111111111111111111111111111111111'
    mocks.evm.address = BURNER
    mocks.wraps.mockResolvedValue({ transactions: [], total: 0 })
    mocks.ootleUnwraps.mockResolvedValue({
      transactions: [
        {
          reference: 'ref-rejected',
          chainId: baseSepolia.id,
          destinationAddress: '',
          amount: '1000',
          amountAfterFee: '0',
          feeAmount: '0',
          createdAt: '2026-11-10T10:05:00.000Z',
          transactionHash: '0xabcdef',
          blockTimestamp: '2026-11-10T10:00:00.000Z',
          status: 'REJECTED',
        },
      ],
      total: 1,
    })
    useTariAccountStore.setState({
      ootleAccount: undefined,
      lastOngoingPaymentIdFromTU: '',
      ongoingBridgeTx: {
        type: 'unwrap',
        paymentId: '',
        amount: '1000',
        amountAfterFee: '990',
        createdAt: '2026-11-10T10:00:00.000Z',
        transactionHash: '0xABCDEF',
        blockTimestamp: '',
        status: UserUnwrappedTransactionDTO.status.PENDING,
        destinationAddress: 'otl_bad',
        ootleChainId: baseSepolia.id,
      },
    })

    const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

    expect(mocks.ootleUnwraps).toHaveBeenCalledWith(BURNER, 100, 0)
    expect(ongoing).toMatchObject({
      type: 'unwrap',
      status: UserUnwrappedTransactionDTO.status.REJECTED,
      showModal: true,
    })
    mocks.evm.address = undefined
  })

  describe('with no backend rows yet (SEC-28)', () => {
    const burn = {
      type: 'unwrap' as const,
      paymentId: '',
      amount: '1000000000000000000',
      amountAfterFee: '',
      createdAt: '2026-11-10T10:00:00.000Z',
      transactionHash: '0xburn',
      blockTimestamp: '',
      destinationAddress: 'tari-me',
    }

    beforeEach(() => {
      mocks.wraps.mockResolvedValue({ transactions: [], total: 0 })
    })

    it('keeps a pending burn submitted here, which the backend has not indexed yet', async () => {
      useTariAccountStore.setState({ ongoingBridgeTx: { ...burn, status: UserUnwrappedTransactionDTO.status.PENDING } })
      await useBridgeTransaction().getUserBackendBridgeTxs()
      expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({ transactionHash: '0xburn' })
    })

    it('still clears any other record', async () => {
      useTariAccountStore.setState({ ongoingBridgeTx: { ...burn, status: UserUnwrappedTransactionDTO.status.ERROR } })
      await useBridgeTransaction().getUserBackendBridgeTxs()
      expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
    })
  })

  describe('while a burn submitted here is unconfirmed (SEC-28)', () => {
    const burn = {
      type: 'unwrap' as const,
      paymentId: '',
      amount: '1000000000000000000',
      amountAfterFee: '',
      createdAt: '2026-11-10T09:00:00.000Z',
      transactionHash: '0xBURN',
      blockTimestamp: '',
      destinationAddress: 'tari-me',
      status: UserUnwrappedTransactionDTO.status.PENDING,
      unconfirmedBurnChainId: baseSepolia.id,
    }

    it('keeps the burn record when an older Universe wrap finishes', async () => {
      mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.SUCCESS)], total: 1 })
      useTariAccountStore.setState({ ongoingBridgeTx: burn, lastOngoingPaymentIdFromTU: PAYMENT_ID })
      await useBridgeTransaction().getUserBackendBridgeTxs()
      expect(useTariAccountStore.getState().ongoingBridgeTx).toEqual(burn)
    })

    it('keeps the burn record when another transaction is pending', async () => {
      mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.PENDING)], total: 1 })
      useTariAccountStore.setState({ ongoingBridgeTx: burn, lastOngoingPaymentIdFromTU: '' })
      await useBridgeTransaction().getUserBackendBridgeTxs()
      expect(useTariAccountStore.getState().ongoingBridgeTx).toEqual(burn)
    })

    it("shows the burn's finished row even while another row is pending", async () => {
      mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.PENDING)], total: 1 })
      mocks.unwraps.mockResolvedValue({
        transactions: [
          {
            reference: 'ref-burn',
            destinationAddress: 'tari-me',
            amount: '1000000000000000000',
            amountAfterFee: '996000000000000000',
            feeAmount: '4000000000000000',
            createdAt: '2026-11-10T09:30:00.000Z',
            transactionHash: '0xburn',
            blockTimestamp: '2026-11-10T09:00:00.000Z',
            status: UserUnwrappedTransactionDTO.status.SUCCESS,
          },
        ],
        total: 1,
      })
      useTariAccountStore.setState({ ongoingBridgeTx: burn, lastOngoingPaymentIdFromTU: '' })
      await useBridgeTransaction().getUserBackendBridgeTxs()
      const ongoing = useTariAccountStore.getState().ongoingBridgeTx
      expect(ongoing).toMatchObject({ transactionHash: '0xburn', status: 'SUCCESS', showModal: true })
      expect(ongoing).not.toHaveProperty('unconfirmedBurnChainId')
    })

    it("takes the burn's own row, whatever its createdAt", async () => {
      mocks.wraps.mockResolvedValue({ transactions: [], total: 0 })
      mocks.unwraps.mockResolvedValue({
        transactions: [
          {
            reference: 'ref-burn',
            destinationAddress: 'tari-me',
            amount: '1000000000000000000',
            amountAfterFee: '996000000000000000',
            feeAmount: '4000000000000000',
            // earlier than the local record: the backend's clock is behind
            createdAt: '2026-11-10T08:00:00.000Z',
            transactionHash: '0xburn',
            blockTimestamp: '2026-11-10T08:00:00.000Z',
            status: UserUnwrappedTransactionDTO.status.PENDING,
          },
        ],
        total: 1,
      })
      useTariAccountStore.setState({ ongoingBridgeTx: burn, lastOngoingPaymentIdFromTU: '' })
      await useBridgeTransaction().getUserBackendBridgeTxs()
      expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({ transactionHash: '0xburn' })
      expect(useTariAccountStore.getState().ongoingBridgeTx).not.toHaveProperty('unconfirmedBurnChainId')
    })

    it('clears a heldBurn and its saved copy once the backend lists it alongside an active wrap', async () => {
      const storage = new Map<string, string>()
      vi.stubGlobal('localStorage', {
        get length() {
          return storage.size
        },
        key: (i: number) => [...storage.keys()][i] ?? null,
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, String(v)),
        removeItem: (k: string) => storage.delete(k),
      })
      useAppStore.setState({ network: 'esmeralda' })
      const held = { ...burn, transactionHash: `0x${'cd'.repeat(32)}` }
      saveUnconfirmedBurn('0x1111111111111111111111111111111111111111', held)

      mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.ON_HOLD)], total: 1 })
      mocks.unwraps.mockResolvedValue({
        transactions: [
          {
            reference: 'ref-held-burn',
            destinationAddress: 'tari-me',
            amount: '1000000000000000000',
            amountAfterFee: '996000000000000000',
            feeAmount: '4000000000000000',
            createdAt: '2026-11-10T09:30:00.000Z',
            transactionHash: held.transactionHash.toUpperCase().replace('0X', '0x'),
            blockTimestamp: '2026-11-10T09:00:00.000Z',
            status: UserUnwrappedTransactionDTO.status.SUCCESS,
          },
        ],
        total: 1,
      })
      useTariAccountStore.setState({ heldBurn: held })

      const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

      expect(hasUnconfirmedBurn()).toBe(false)
      expect(useTariAccountStore.getState().heldBurn).toBeUndefined()
      expect(storage.size).toBe(0)
      expect(ongoing).toMatchObject({ paymentId: PAYMENT_ID, status: UserTransactionDTO.status.ON_HOLD })
      vi.unstubAllGlobals()
    })

    it('promotes a finished heldBurn into ongoingBridgeTx once the previous ongoing record settled', async () => {
      mocks.wraps.mockResolvedValue({ transactions: [listed(UserTransactionDTO.status.SUCCESS)], total: 1 })
      mocks.unwraps.mockResolvedValue({
        transactions: [
          {
            reference: 'ref-held-rejected',
            destinationAddress: 'tari-me',
            amount: '1000000000000000000',
            amountAfterFee: '0',
            feeAmount: '0',
            createdAt: '2026-11-10T09:05:00.000Z',
            transactionHash: '0xburn',
            blockTimestamp: '2026-11-10T09:00:00.000Z',
            status: UserUnwrappedTransactionDTO.status.REJECTED,
          },
        ],
        total: 1,
      })
      useTariAccountStore.setState({
        ongoingBridgeTx: {
          type: 'wrap',
          paymentId: PAYMENT_ID,
          tokenAmount: '1000',
          amountAfterFee: '997',
          createdAt: '2026-11-10T10:00:01.000Z',
          status: UserTransactionDTO.status.TIMEOUT,
          destinationAddress: '0x1',
          showModal: false,
        },
        heldBurn: burn,
      })

      const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

      expect(hasUnconfirmedBurn()).toBe(false)
      expect(useTariAccountStore.getState().heldBurn).toBeUndefined()
      expect(ongoing).toMatchObject({
        type: 'unwrap',
        transactionHash: '0xburn',
        status: UserUnwrappedTransactionDTO.status.REJECTED,
        showModal: true,
      })
    })
  })

  it('fetches Ootle history and rejected EVM burns when the L1 Tari address is empty', async () => {
    const BURNER = '0x1111111111111111111111111111111111111111'
    mocks.evm.address = BURNER
    mocks.ootleWraps.mockResolvedValue({ transactions: [], total: 0 })
    mocks.ootleUnwraps.mockImplementation(async (address: string) => ({
      transactions:
        address === BURNER
          ? [
              {
                reference: 'ref-ootle-rejected',
                chainId: baseSepolia.id,
                destinationAddress: '',
                amount: '1000',
                amountAfterFee: '0',
                feeAmount: '0',
                createdAt: '2026-11-10T10:05:00.000Z',
                transactionHash: '0xdeadbeef',
                blockTimestamp: '2026-11-10T10:00:00.000Z',
                status: 'REJECTED',
              },
            ]
          : [],
      total: address === BURNER ? 1 : 0,
    }))
    useTariAccountStore.setState({
      tariAccount: { account_id: 0, address: '' },
      ootleAccount: { address: 'otl_esm_me', network: 'esmeralda' },
      ongoingBridgeTx: {
        type: 'unwrap',
        paymentId: '',
        amount: '1000',
        amountAfterFee: '990',
        createdAt: '2026-11-10T10:00:00.000Z',
        transactionHash: '0xDEADBEEF',
        blockTimestamp: '',
        status: UserUnwrappedTransactionDTO.status.PENDING,
        destinationAddress: 'otl_bad',
        ootleChainId: baseSepolia.id,
        unconfirmedBurnChainId: baseSepolia.id,
      },
    })

    try {
      const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

      expect(mocks.wraps).not.toHaveBeenCalled()
      expect(mocks.unwraps).not.toHaveBeenCalled()
      expect(mocks.ootleWraps).toHaveBeenCalledWith('otl_esm_me', 100, 0)
      expect(mocks.ootleUnwraps).toHaveBeenCalledWith('otl_esm_me', 100, 0)
      expect(mocks.ootleUnwraps).toHaveBeenCalledWith(BURNER, 100, 0)
      expect(hasUnconfirmedBurn()).toBe(false)
      expect(ongoing).toMatchObject({
        type: 'unwrap',
        transactionHash: '0xdeadbeef',
        status: UserUnwrappedTransactionDTO.status.REJECTED,
        showModal: true,
      })
    } finally {
      mocks.evm.address = undefined
    }
  })

  it('reads the wrap list of a backend from before paging in one call', async () => {
    // No reference and no total: an older backend.
    const { reference, ...old } = listed(UserTransactionDTO.status.SUCCESS)
    mocks.wraps.mockResolvedValue({ transactions: [{ ...old, paymentId: PAYMENT_ID }] })

    const ongoing = await useBridgeTransaction().getUserBackendBridgeTxs()

    expect(reference).toBeDefined()
    expect(mocks.wraps).toHaveBeenCalledTimes(1)
    expect(mocks.wraps).toHaveBeenCalledWith('tari-me')
    expect(ongoing).toMatchObject({ paymentId: PAYMENT_ID, status: UserTransactionDTO.status.SUCCESS })
  })
})
