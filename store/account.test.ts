import { beforeEach, describe, expect, it, vi } from 'vitest'
import type TariL1Signer from '@/clients/tari-l1-signer'
import {
  confirmLocalBurn,
  hasUnconfirmedBurn,
  removeLocalBurn,
  removeOngoingTransactionExceptBurn,
  restoreUnconfirmedBurn,
  saveUnconfirmedBurn,
  setTariAccount,
  useTariAccountStore,
} from './account'
import useAppStore from './app'
import { UserTransactionDTO, UserUnwrappedTransactionDTO } from '@tari-project/wxtm-bridge-backend-api'
import { setSigner } from './signer'

describe('setTariAccount', () => {
  it('loads the balance and the Ootle wrap to resume when the address is rejected', async () => {
    const ongoing = { paymentId: 'p1', network: 'Ootle', clientToken: 'secret', ootleTransactionId: 'tx1' }
    setSigner({
      getAccount: vi.fn(async () => {
        throw new Error('Universe returned an invalid Tari address')
      }),
      getTariBalance: vi.fn(async () => ({ available_balance: 42 })),
      getOngoingBridgeTx: vi.fn(async () => ongoing),
    } as unknown as TariL1Signer)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await setTariAccount()

    const state = useTariAccountStore.getState()
    expect(state.tariAccount).toEqual({ account_id: 0, address: '' })
    expect(state.availableBalance).toBe(BigInt(42))
    expect(state.lastOngoingPaymentIdFromTU).toBe('p1')
    expect(state.ootleWrapToResume).toEqual(ongoing)
  })
})

describe('removeOngoingTransactionExceptBurn (SEC-28)', () => {
  const burn = {
    type: 'unwrap' as const,
    paymentId: '',
    amount: '1000000000000000000',
    amountAfterFee: '',
    createdAt: '2026-12-01T10:00:00.000Z',
    transactionHash: '0xburn',
    blockTimestamp: '',
    status: UserUnwrappedTransactionDTO.status.PENDING,
    destinationAddress: 'tari-me',
  }

  it('keeps a pending burn when a failed bridge is closed', () => {
    useTariAccountStore.setState({ ongoingBridgeTx: burn, lastOngoingPaymentIdFromTU: 'p1' })
    removeOngoingTransactionExceptBurn()
    expect(useTariAccountStore.getState()).toMatchObject({ ongoingBridgeTx: burn, lastOngoingPaymentIdFromTU: 'p1' })
  })

  it('clears anything else, such as a failed wrap', () => {
    useTariAccountStore.setState({
      ongoingBridgeTx: {
        type: 'wrap',
        paymentId: 'p1',
        tokenAmount: '1000',
        amountAfterFee: '995',
        createdAt: '2026-12-01T10:00:00.000Z',
        status: UserTransactionDTO.status.TIMEOUT,
        destinationAddress: '0x1',
      },
      lastOngoingPaymentIdFromTU: 'p1',
    })
    removeOngoingTransactionExceptBurn()
    expect(useTariAccountStore.getState()).toMatchObject({ ongoingBridgeTx: undefined, lastOngoingPaymentIdFromTU: '' })
  })
})

// Node has no usable localStorage; a minimal Storage stand-in.
class MemoryStorage {
  items = new Map<string, string>()
  get length() {
    return this.items.size
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null
  }
  getItem(key: string) {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value))
  }
  removeItem(key: string) {
    this.items.delete(key)
  }
}

describe('the saved unconfirmed burn (SEC-28)', () => {
  const ME = '0xAbC0000000000000000000000000000000000001'
  const HASH = `0x${'ab'.repeat(32)}`
  const burn = {
    type: 'unwrap' as const,
    paymentId: '',
    amount: '1000000000000000000',
    amountAfterFee: '996000000000000000',
    createdAt: '2026-12-01T10:00:00.000Z',
    transactionHash: HASH,
    blockTimestamp: '',
    status: UserUnwrappedTransactionDTO.status.PENDING,
    destinationAddress: 'tari-me',
    unconfirmedBurnChainId: 11155111,
  }
  let storage: MemoryStorage

  beforeEach(() => {
    storage = new MemoryStorage()
    vi.stubGlobal('localStorage', storage)
    useAppStore.setState({ network: 'esmeralda' })
    useTariAccountStore.setState({ ongoingBridgeTx: undefined, heldBurn: undefined, backendUnwrapTxs: [] })
  })

  it('drops the saved copy instead of restoring when backendUnwrapTxs already lists the burn', () => {
    saveUnconfirmedBurn(ME, burn)
    useTariAccountStore.setState({
      backendUnwrapTxs: [
        {
          paymentId: 'ref-burn',
          amount: burn.amount,
          amountAfterFee: burn.amountAfterFee,
          feeAmount: '4000000000000000',
          createdAt: '2026-12-01T10:05:00.000Z',
          transactionHash: HASH.toUpperCase().replace('0X', '0x'),
          blockTimestamp: '2026-12-01T10:01:00.000Z',
          status: UserUnwrappedTransactionDTO.status.SUCCESS,
          destinationAddress: 'tari-me',
        },
      ],
    })

    expect(restoreUnconfirmedBurn(ME)).toBeUndefined()
    expect(hasUnconfirmedBurn()).toBe(false)
    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
    expect(useTariAccountStore.getState().heldBurn).toBeUndefined()
    expect(storage.length).toBe(0)
  })

  it('is restored after a reload, for the same network and address only', () => {
    saveUnconfirmedBurn(ME, burn)
    useAppStore.setState({ network: 'mainnet' })
    expect(restoreUnconfirmedBurn(ME)).toBeUndefined()
    useAppStore.setState({ network: 'esmeralda' })
    expect(restoreUnconfirmedBurn('0x0000000000000000000000000000000000000002')).toBeUndefined()

    expect(restoreUnconfirmedBurn(ME.toLowerCase())).toMatchObject({ transactionHash: HASH })
    expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({
      transactionHash: HASH,
      unconfirmedBurnChainId: 11155111,
    })
  })

  it("drops the saved copy once the backend's row for the burn holds the slot", () => {
    saveUnconfirmedBurn(ME, burn)
    const listed = {
      ...burn,
      transactionHash: HASH.toUpperCase().replace('0X', '0x'),
      unconfirmedBurnChainId: undefined,
    }
    useTariAccountStore.setState({ ongoingBridgeTx: listed })
    expect(restoreUnconfirmedBurn(ME)).toBeUndefined()
    expect(useTariAccountStore.getState().ongoingBridgeTx).toEqual(listed)
    expect(storage.length).toBe(0)
  })

  it('holds the burn beside another record instead of replacing it, still blocking', () => {
    saveUnconfirmedBurn(ME, burn)
    const wrap = {
      type: 'wrap' as const,
      paymentId: 'p1',
      tokenAmount: '1000',
      amountAfterFee: '995',
      createdAt: '2026-12-01T12:00:00.000Z',
      status: UserTransactionDTO.status.PENDING,
      destinationAddress: '0x1',
    }
    useTariAccountStore.setState({ ongoingBridgeTx: wrap })
    expect(restoreUnconfirmedBurn(ME)).toMatchObject({ transactionHash: HASH })
    expect(useTariAccountStore.getState().ongoingBridgeTx).toEqual(wrap)
    expect(hasUnconfirmedBurn()).toBe(true)
    // a second restore does not start a second watch
    expect(restoreUnconfirmedBurn(ME)).toBeUndefined()

    removeLocalBurn(HASH)
    expect(hasUnconfirmedBurn()).toBe(false)
    expect(useTariAccountStore.getState().ongoingBridgeTx).toEqual(wrap)
    expect(storage.length).toBe(0)
  })

  it('is cleared once the burn is confirmed, and when dismissed (any hash case)', () => {
    saveUnconfirmedBurn(ME, burn)
    useTariAccountStore.setState({ ongoingBridgeTx: burn })
    confirmLocalBurn(HASH.toUpperCase().replace('0X', '0x'))
    expect(storage.length).toBe(0)
    expect(useTariAccountStore.getState().ongoingBridgeTx).not.toHaveProperty('unconfirmedBurnChainId', 11155111)

    saveUnconfirmedBurn(ME, burn)
    useTariAccountStore.setState({ ongoingBridgeTx: burn })
    removeLocalBurn(HASH.toUpperCase().replace('0X', '0x'))
    expect(storage.length).toBe(0)
    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
  })

  it('drops unreadable data instead of restoring it', () => {
    saveUnconfirmedBurn(ME, burn)
    const [key] = storage.items.keys()
    storage.setItem(key, '{not json')
    expect(restoreUnconfirmedBurn(ME)).toBeUndefined()
    expect(storage.length).toBe(0)

    storage.setItem(key, JSON.stringify({ ...burn, transactionHash: 'nope' }))
    expect(restoreUnconfirmedBurn(ME)).toBeUndefined()
    expect(storage.length).toBe(0)
    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
  })
})
