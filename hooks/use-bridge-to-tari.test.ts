// Drives the real unwrap hook (outside React, wagmi stubbed): the checks before the irreversible burn,
// and how its outcome is reported once submitted.
import { readFileSync, readdirSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BaseError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  getContractError,
  parseEther,
  RpcRequestError,
  TransactionReceiptNotFoundError,
  UserRejectedRequestError,
} from 'viem'
import en from '@/public/locales/en/main.json'
import { arbitrumSepolia, baseSepolia, sepolia } from 'viem/chains'
import type { AssetConfig } from '@/utils/bridge-route'
import type { UserUnwrappedTransactionDTO } from '@tari-project/wxtm-bridge-backend-api'

const mocks = vi.hoisted(() => ({
  writeContract: vi.fn(),
  refreshOotleRegistry: vi.fn(),
  signTypedData: vi.fn(),
  domain: { name: 'wTARI', version: '1' },
  waitForTransactionReceipt: vi.fn(),
  getTransaction: vi.fn(),
  getTransactionCount: vi.fn(),
  getTransactionReceipt: vi.fn(),
  getOotleRemainingDailyLimit: vi.fn(),
  getRemainingDailyLimit: vi.fn(),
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
vi.mock('wagmi', () => ({
  useConfig: () => ({}),
  useConnection: () => ({ chainId: baseSepolia.id }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useReadContract: () => ({
    data: [
      '0x0f',
      mocks.domain.name,
      mocks.domain.version,
      BigInt(baseSepolia.id),
      '0x1111111111111111111111111111111111111111',
      '0x',
      [],
    ],
  }),
  useWriteContract: () => ({ mutateAsync: mocks.writeContract, isPending: false, isSuccess: false, isError: false }),
}))
vi.mock('wagmi/actions', () => ({
  getWalletClient: async () => ({ signTypedData: mocks.signTypedData }),
  // viem's public-client wait: it resolves with reverted receipts and reports replacements via onReplaced
  getPublicClient: () => ({
    waitForTransactionReceipt: mocks.waitForTransactionReceipt,
    getTransaction: mocks.getTransaction,
    getTransactionCount: mocks.getTransactionCount,
    getTransactionReceipt: mocks.getTransactionReceipt,
  }),
}))
vi.mock('@/store/account', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/account')>()
  return {
    ...actual,
    refreshOotleRegistry: mocks.refreshOotleRegistry,
    // the real store update, replaceable per test
    setLastOngoingBridgeTx: vi.fn(actual.setLastOngoingBridgeTx),
  }
})
vi.mock('@tari-project/wxtm-bridge-backend-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tari-project/wxtm-bridge-backend-api')>()),
  OotleTokensUnwrappedService: { getOotleRemainingDailyLimit: mocks.getOotleRemainingDailyLimit },
  TokensUnwrappedService: { getRemainingDailyLimit: mocks.getRemainingDailyLimit },
}))

const { useBridgeStore } = await import('@/store/bridge')
const { useTariAccountStore, setLastOngoingBridgeTx, hasUnconfirmedBurn } = await import('@/store/account')
const useAppStore = (await import('@/store/app')).default
const { useModalStore } = await import('@/store/modal')
const { bech32m } = await import('bech32')
const { useBridgeToTari } = await import('./use-bridge-to-tari')

const ASSET = {
  kind: 'ootle',
  chainId: baseSepolia.id,
  chainName: 'Base Sepolia',
  evmToken: 'wTARI',
  status: 'active',
  tokenAddress: '0x1111111111111111111111111111111111111111',
  bridgeAddress: '0x2222222222222222222222222222222222222222',
  unwrapFeeBps: 40,
} as unknown as AssetConfig
const ME = '0x3333333333333333333333333333333333333333'
// an earlier burn submitted here whose receipt never came
const PENDING_BURN = {
  type: 'unwrap' as const,
  paymentId: '',
  amount: '1000000000000000000',
  amountAfterFee: '996000000000000000',
  createdAt: '2026-12-01T10:00:00.000Z',
  transactionHash: '0xearlier',
  blockTimestamp: '',
  status: 'PENDING' as UserUnwrappedTransactionDTO.status,
  destinationAddress: 'otl_dest',
  unconfirmedBurnChainId: baseSepolia.id,
}
const SIGNATURE = `0x${'11'.repeat(32)}${'22'.repeat(32)}1b`
const encode = (hex: string) =>
  bech32m.encode('otl_esm_', bech32m.toWords(Uint8Array.from(Buffer.from(hex, 'hex'))), 1023)
const DEST = encode('e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76'.repeat(2))

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'debug').mockImplementation(() => {})
  mocks.signTypedData.mockResolvedValue(SIGNATURE)
  mocks.domain = { name: 'wTARI', version: '1' }
  mocks.writeContract.mockResolvedValue('0xhash')
  mocks.waitForTransactionReceipt.mockResolvedValue({ status: 'success', transactionHash: '0xhash' })
  // the burn's nonce is 7 and not used yet
  mocks.getTransaction.mockResolvedValue({ nonce: 7 })
  mocks.getTransactionCount.mockResolvedValue(7)
  mocks.getTransactionReceipt.mockRejectedValue(new TransactionReceiptNotFoundError({ hash: '0xhash' }))
  useModalStore.setState({ isModalOpen: false })
  mocks.getOotleRemainingDailyLimit.mockResolvedValue('1000000000000')
  mocks.getRemainingDailyLimit.mockResolvedValue('1000000000000')
  mocks.refreshOotleRegistry.mockResolvedValue([ASSET])
  // Base Sepolia is supported only as a wTARI chain, through its Ootle asset
  useBridgeStore.setState({ bridgeError: '', unwrapTxHash: '', exceededDailyLimit: false, ootleAssets: [ASSET] })
  useTariAccountStore.setState({ ongoingBridgeTx: undefined })
  useAppStore.setState({ network: 'esmeralda' })
})

describe('useBridgeToTari on an Ootle route (C15c)', () => {
  it('burns when the fresh registry still lists the chain with the same addresses', async () => {
    mocks.refreshOotleRegistry.mockResolvedValue([ASSET])
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(true)
    expect(mocks.writeContract).toHaveBeenCalledTimes(1)
    // recorded as an unwrap, in the EVM token's 18-decimal units
    expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({
      type: 'unwrap',
      amount: '1000000000000000000',
      amountAfterFee: '996000000000000000',
      transactionHash: '0xhash',
    })
    // re-read after the signature prompt, immediately before the burn
    expect(mocks.signTypedData.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.refreshOotleRegistry.mock.invocationCallOrder[0],
    )
    expect(mocks.refreshOotleRegistry.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.writeContract.mock.invocationCallOrder[0],
    )
  })

  it('still burns on an unwrap_only chain', async () => {
    mocks.refreshOotleRegistry.mockResolvedValue([{ ...ASSET, status: 'unwrap_only' }])
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(true)
    expect(mocks.writeContract).toHaveBeenCalledTimes(1)
  })

  it('does not burn after the chain was disabled during the session', async () => {
    // disabled chains are dropped from the fresh asset list
    mocks.refreshOotleRegistry.mockResolvedValue([])
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(useBridgeStore.getState().bridgeError).toBe('ootle_chain_unavailable')
  })

  it('does not burn when the registry cannot be read', async () => {
    mocks.refreshOotleRegistry.mockResolvedValue(undefined)
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(useBridgeStore.getState().bridgeError).toBe('ootle_chain_check_failed')
  })
})

describe('useBridgeToTari destination check (C26)', () => {
  it('refuses a checksum-valid destination with invalid keys before any signature or burn', async () => {
    mocks.refreshOotleRegistry.mockResolvedValue([ASSET])
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, encode('ff'.repeat(64)))).toBe(false)
    expect(useBridgeStore.getState().bridgeError).toBe('invalid_ootle_address')
    expect(mocks.signTypedData).not.toHaveBeenCalled()
    expect(mocks.writeContract).not.toHaveBeenCalled()
  })
})

describe('useBridgeToTari EIP-712 domain check (SEC-27)', () => {
  // live Base Sepolia wTARI domain is wTARI / 1
  it.each([
    ['name', { name: 'wXTM', version: '1' }],
    ['version', { name: 'wTARI', version: '2' }],
  ])('does not sign or burn when the RPC reports another domain %s', async (_, domain) => {
    mocks.domain = domain
    mocks.refreshOotleRegistry.mockResolvedValue([ASSET])
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(mocks.signTypedData).not.toHaveBeenCalled()
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(useBridgeStore.getState().bridgeError).toBe('unwrap_domain_unverified')
  })

  it('does not sign on a chain with no pinned domain', async () => {
    // Sepolia passes the chain check (a wXTM chain) but has no pinned wTARI domain
    const unknown = { ...ASSET, chainId: sepolia.id, chainName: 'Sepolia' } as AssetConfig
    mocks.refreshOotleRegistry.mockResolvedValue([unknown])
    expect(await useBridgeToTari(ME, unknown).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(mocks.signTypedData).not.toHaveBeenCalled()
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(useBridgeStore.getState().bridgeError).toBe('unwrap_domain_unverified')
  })
})

describe('useBridgeToTari daily limit (SEC-28)', () => {
  it.each([
    ['above the remaining limit', async () => '1000000000'],
    ['with a remaining limit of 0', async () => '0'],
  ])('does not sign %s', async (_, limit) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.getOotleRemainingDailyLimit.mockImplementation(limit)
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1000.0001', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState().exceededDailyLimit).toBe(true)
    expect(mocks.signTypedData).not.toHaveBeenCalled()
    expect(mocks.writeContract).not.toHaveBeenCalled()
  })

  it('does not sign when the limit cannot be read, and says so instead of "reached for the day"', async () => {
    mocks.getOotleRemainingDailyLimit.mockRejectedValue(new Error('backend down'))
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1000.0001', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({
      exceededDailyLimit: false,
      bridgeError: 'daily_limit_check_failed',
    })
    expect(mocks.signTypedData).not.toHaveBeenCalled()
  })

  it('signs when the amount is exactly the remaining limit', async () => {
    mocks.getOotleRemainingDailyLimit.mockResolvedValue('1000000100')
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1000.0001', ME, DEST)).toBe(true)
    expect(useBridgeStore.getState().exceededDailyLimit).toBe(false)
  })
})

describe('useBridgeToTari outcome (SEC-28)', () => {
  it('unwraps 1000.0001 with validAfter 0 and reports it mined', async () => {
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1000.0001', ME, DEST)).toBe(true)
    const { args, chainId } = mocks.writeContract.mock.calls[0][0]
    expect(args[1]).toBe(parseEther('1000.0001'))
    expect(args[2]).toBe(BigInt(0))
    expect(chainId).toBe(baseSepolia.id)
    expect(mocks.waitForTransactionReceipt).toHaveBeenCalledWith(expect.objectContaining({ hash: '0xhash' }))
    expect(useBridgeStore.getState()).toMatchObject({ unwrapTxHash: '0xhash', bridgeError: '' })
    expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({
      amount: '1000000100000000000000',
      transactionHash: '0xhash',
    })
    // confirmed: no longer holds back new bridges
    expect(useTariAccountStore.getState().ongoingBridgeTx).not.toHaveProperty('unconfirmedBurnChainId', baseSepolia.id)
  })

  it('removes only its own record when the burn reverts', async () => {
    const other = { ...PENDING_BURN, transactionHash: '0xother', unconfirmedBurnChainId: undefined }
    mocks.waitForTransactionReceipt.mockImplementation(async () => {
      // a background refresh put another record in the slot meanwhile
      useTariAccountStore.setState({ ongoingBridgeTx: other, lastOngoingPaymentIdFromTU: 'tu-payment' })
      return { status: 'reverted', transactionHash: '0xhash' }
    })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useTariAccountStore.getState()).toMatchObject({
      ongoingBridgeTx: { transactionHash: '0xother' },
      lastOngoingPaymentIdFromTU: 'tu-payment',
    })
  })

  it('refuses a second unwrap while an earlier burn is unconfirmed, and keeps that burn', async () => {
    useTariAccountStore.setState({ ongoingBridgeTx: PENDING_BURN })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState().bridgeError).toBe('bridge_blocked_by_unwrap')
    expect(mocks.signTypedData).not.toHaveBeenCalled()
    expect(useTariAccountStore.getState().ongoingBridgeTx).toEqual(PENDING_BURN)
  })

  it('records no amount after fee when the unwrap fee is unknown', async () => {
    const unknownFee = { ...ASSET, unwrapFeeBps: undefined }
    mocks.refreshOotleRegistry.mockResolvedValue([unknownFee])
    expect(await useBridgeToTari(ME, unknownFee).bridgeToTari('1', ME, DEST)).toBe(true)
    expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({ amountAfterFee: '' })
  })

  it('reports a reverted burn as failed, with its hash', async () => {
    mocks.waitForTransactionReceipt.mockResolvedValue({ status: 'reverted', transactionHash: '0xhash' })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({ unwrapTxHash: '0xhash', bridgeError: 'unwrap_reverted' })
    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
  })

  it('records the burn as pending as soon as it has a hash', async () => {
    mocks.waitForTransactionReceipt.mockImplementation(async () => {
      expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({
        transactionHash: '0xhash',
        status: 'PENDING',
      })
      return { status: 'success', transactionHash: '0xhash' }
    })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(true)
  })

  it('reports a burn it cannot confirm as submitted and keeps tracking it', async () => {
    mocks.waitForTransactionReceipt.mockRejectedValue(new Error('rpc timeout'))
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({ unwrapTxHash: '0xhash', bridgeError: 'unwrap_unconfirmed' })
    expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({
      transactionHash: '0xhash',
      status: 'PENDING',
      unconfirmedBurnChainId: baseSepolia.id,
    })
  })

  it('keeps watching a burn after a timeout and lifts the block once it is mined', async () => {
    mocks.waitForTransactionReceipt
      .mockRejectedValueOnce(new Error('timed out'))
      .mockResolvedValueOnce({ status: 'success', transactionHash: '0xhash' })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    await vi.waitFor(() =>
      expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({ unconfirmedBurnChainId: undefined }),
    )
    expect(mocks.waitForTransactionReceipt).toHaveBeenLastCalledWith(
      expect.objectContaining({ hash: '0xhash', timeout: 5 * 60_000 }),
    )
  })

  it('tells the user when the background watch sees the burn reverted', async () => {
    mocks.waitForTransactionReceipt
      .mockRejectedValueOnce(new Error('timed out'))
      .mockResolvedValueOnce({ status: 'reverted', transactionHash: '0xhash' })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    await vi.waitFor(() => expect(useBridgeStore.getState().bridgeError).toBe('unwrap_reverted'))
    expect(useBridgeStore.getState().unwrapTxHash).toBe('0xhash')
    expect(useModalStore.getState().isModalOpen).toBe(true)
    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
  })

  it('retries the background watch after an RPC error', async () => {
    vi.useFakeTimers()
    try {
      mocks.waitForTransactionReceipt
        .mockRejectedValueOnce(new Error('timed out'))
        .mockRejectedValueOnce(new Error('rpc down'))
        .mockResolvedValueOnce({ status: 'success', transactionHash: '0xhash' })
      expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(mocks.waitForTransactionReceipt).toHaveBeenCalledTimes(3)
      expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({ unconfirmedBurnChainId: undefined })
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps blocking a burn whose nonce was used without it, since a speed-up looks the same', async () => {
    vi.useFakeTimers()
    try {
      mocks.waitForTransactionReceipt.mockRejectedValue(new Error('timed out'))
      mocks.getTransactionCount.mockResolvedValue(8)
      expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(useBridgeStore.getState()).toMatchObject({
        bridgeError: 'unwrap_outcome_unknown',
        unwrapTxHash: '0xhash',
      })
      expect(useModalStore.getState().isModalOpen).toBe(true)
      // not reported as "nothing was burned": the record stays and still blocks new bridges
      expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({
        transactionHash: '0xhash',
        unconfirmedBurnChainId: baseSepolia.id,
      })
      expect(hasUnconfirmedBurn()).toBe(true)
      // and the watch stopped: this hash will never get a receipt
      await vi.advanceTimersByTimeAsync(60 * 60_000)
      expect(mocks.waitForTransactionReceipt).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a cancelled burn as failed, even though the cancel itself mined', async () => {
    mocks.waitForTransactionReceipt.mockImplementation(async ({ onReplaced }) => {
      onReplaced({ reason: 'cancelled' })
      return { status: 'success', transactionHash: '0xcancel' }
    })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({ unwrapTxHash: '0xhash', bridgeError: 'unwrap_replaced' })
    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
  })

  it('follows a sped-up burn to its new hash', async () => {
    mocks.waitForTransactionReceipt.mockImplementation(async ({ onReplaced }) => {
      onReplaced({ reason: 'repriced' })
      return { status: 'success', transactionHash: '0xfaster' }
    })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(true)
    expect(useBridgeStore.getState().unwrapTxHash).toBe('0xfaster')
    expect(useTariAccountStore.getState().ongoingBridgeTx).toMatchObject({ transactionHash: '0xfaster' })
  })

  it('includes wTARI token and bridge errors in the write ABI', async () => {
    await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)
    const { abi } = mocks.writeContract.mock.calls[0][0]
    const errors = abi
      .filter((item: { type: string }) => item.type === 'error')
      .map((item: { name: string }) => item.name)
    expect(errors).toEqual(
      expect.arrayContaining([
        'EnforcedPause',
        'InvalidAmountPrecision',
        'InvalidTargetTariAddress',
        'InsufficientAmount',
        'EIP3009_InvalidSignature',
        'ERC20InsufficientBalance',
      ]),
    )
    expect(abi.some((item: { name?: string }) => item.name === 'bridgeToTariWithAuthorization')).toBe(true)
  })

  it('still reports a mined burn as successful when the bookkeeping fails', async () => {
    vi.mocked(setLastOngoingBridgeTx).mockImplementationOnce(() => {
      throw new Error('store broke')
    })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(true)
    expect(useBridgeStore.getState().bridgeError).toBe('')
  })

  it('reports nothing submitted when the wallet rejects the burn', async () => {
    mocks.writeContract.mockRejectedValue(new Error('user rejected'))
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState().unwrapTxHash).toBe('')
    expect(mocks.waitForTransactionReceipt).not.toHaveBeenCalled()
  })
})

describe('useBridgeToTari chain and amount checks (SEC-28)', () => {
  it('does not sign on a test chain without wXTM or a wTARI asset', async () => {
    const arbitrum = { ...ASSET, chainId: arbitrumSepolia.id }
    expect(await useBridgeToTari(ME, arbitrum).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState().bridgeError).toBe('chain_not_supported')
    expect(mocks.signTypedData).not.toHaveBeenCalled()
  })

  it('does not sign on a testnet chain when Universe is on mainnet', async () => {
    useAppStore.setState({ network: 'mainnet' })
    // a limit banner left from an earlier unwrap must not stand in for this error; on mainnet the Ootle
    // assets hold no testnet chain
    useBridgeStore.setState({ exceededDailyLimit: true, ootleAssets: [] })
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState().bridgeError).toBe('chain_not_supported')
    expect(useBridgeStore.getState().exceededDailyLimit).toBe(false)
    expect(mocks.signTypedData).not.toHaveBeenCalled()
  })

  it('does not sign an amount that is not a whole micro unit', async () => {
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1.0000001', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState().bridgeError).toBe('invalid_amount')
    expect(mocks.signTypedData).not.toHaveBeenCalled()
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(setLastOngoingBridgeTx).not.toHaveBeenCalled()
  })
})

describe('useBridgeToTari pre-submission reverts (SEC-53)', () => {
  const cases = [
    ['EnforcedPause', 'unwrap_paused', /paused/i],
    ['InvalidTargetTariAddress', 'invalid_ootle_address', /address/i],
    ['InvalidAmountPrecision', 'invalid_amount', /6 decimal/i],
    ['InsufficientAmount', 'unwrap_minimum_amount', /1000/],
  ] as const

  // What viem's writeContract throws for a node's revert: the RPC error run through getContractError with
  // the ABI the hook passed, so the hand-added errors must be in that ABI to decode.
  const rejectWriteWithRevert = (data: unknown) =>
    mocks.writeContract.mockImplementation(async ({ abi, address, args, functionName }) => {
      const rpcError = new RpcRequestError({
        body: {},
        error: { code: 3, message: 'execution reverted', data },
        url: 'http://rpc.invalid',
      })
      throw getContractError(rpcError, { abi, address, args, functionName })
    })

  describe.each(['plain', 'nested'] as const)('revert with %s RPC data', (format) => {
    it.each(cases)('test_%s_wtari_shows_message_without_recording_burn', async (name, key, message) => {
      const data = encodeErrorResult({ abi: [{ type: 'error', name, inputs: [] }] as const, errorName: name })
      rejectWriteWithRevert(format === 'nested' ? { data } : data)
      expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1000', ME, DEST)).toBe(false)
      expect(useBridgeStore.getState()).toMatchObject({ bridgeError: key, unwrapTxHash: '' })
      expect(en[key]).toMatch(message)
      expect(setLastOngoingBridgeTx).not.toHaveBeenCalled()
      expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
      expect(hasUnconfirmedBurn()).toBe(false)
      expect(mocks.waitForTransactionReceipt).not.toHaveBeenCalled()
      expect(console.error).toHaveBeenCalledWith(
        `[ TAPPLET-BRIDGE ] Unwrap not submitted: The contract function "bridgeToTariWithAuthorization" reverted. (${name})`,
      )
    })
  })

  it('shows the generic failure for an unknown revert selector', async () => {
    useBridgeStore.setState({ bridgeError: 'stale previous failure' })
    rejectWriteWithRevert('0x12345678')
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1000', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({ bridgeError: 'unwrap_failed_message', unwrapTxHash: '' })
    expect(setLastOngoingBridgeTx).not.toHaveBeenCalled()
    expect(mocks.waitForTransactionReceipt).not.toHaveBeenCalled()
  })

  it('says nothing was sent when the signature request fails, even with revert-shaped data', async () => {
    const abi = [{ type: 'error', name: 'EnforcedPause', inputs: [] }] as const
    mocks.signTypedData.mockRejectedValue(
      Object.assign(new Error('Signature request failed'), {
        data: encodeErrorResult({ abi }),
      }),
    )
    expect(await useBridgeToTari(ME, ASSET).bridgeToTari('1000', ME, DEST)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({ bridgeError: 'unwrap_not_started', unwrapTxHash: '' })
    expect(en.unwrap_not_started).toMatch(/no transaction was sent/i)
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(
      '[ TAPPLET-BRIDGE ] Unwrap preparation failed: Signature request failed',
    )
  })

  // as viem's transport wraps a wallet's 4001
  const rejection = () =>
    new BaseError('request failed', {
      cause: new UserRejectedRequestError(new Error('User rejected the request.')),
    })
  const WXTM = { ...ASSET, kind: 'wxtm', chainId: sepolia.id, evmToken: 'wXTM' } as AssetConfig

  it.each([
    ['wTARI', ASSET, DEST, { name: 'wTARI', version: '1' }],
    ['wXTM', WXTM, 'tari-address', { name: 'wXTM', version: '7' }],
  ] as const)('shows the cancel message when the %s signature is rejected', async (_, asset, dest, domain) => {
    mocks.domain = domain
    mocks.signTypedData.mockRejectedValue(rejection())
    expect(await useBridgeToTari(ME, asset).bridgeToTari('1000', ME, dest)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({ bridgeError: 'unwrap_cancelled', unwrapTxHash: '' })
    expect(en.unwrap_cancelled).toMatch(/cancelled/i)
    expect(mocks.writeContract).not.toHaveBeenCalled()
    expect(setLastOngoingBridgeTx).not.toHaveBeenCalled()
    expect(hasUnconfirmedBurn()).toBe(false)
  })

  it.each([
    ['wTARI', ASSET, DEST, { name: 'wTARI', version: '1' }],
    ['wXTM', WXTM, 'tari-address', { name: 'wXTM', version: '7' }],
  ] as const)('shows the cancel message when the %s write is rejected', async (_, asset, dest, domain) => {
    mocks.domain = domain
    mocks.writeContract.mockRejectedValue(rejection())
    expect(await useBridgeToTari(ME, asset).bridgeToTari('1000', ME, dest)).toBe(false)
    expect(useBridgeStore.getState()).toMatchObject({ bridgeError: 'unwrap_cancelled', unwrapTxHash: '' })
    expect(setLastOngoingBridgeTx).not.toHaveBeenCalled()
    expect(useTariAccountStore.getState().ongoingBridgeTx).toBeUndefined()
    expect(hasUnconfirmedBurn()).toBe(false)
    expect(mocks.waitForTransactionReceipt).not.toHaveBeenCalled()
  })

  it('test_wxtm_revert_does_not_show_wtari_message_or_use_wtari_errors', async () => {
    mocks.domain = { name: 'wXTM', version: '7' }
    const asset = { ...ASSET, kind: 'wxtm', chainId: sepolia.id, evmToken: 'wXTM' } as AssetConfig
    const abi = [{ type: 'error', name: 'InvalidTargetTariAddress', inputs: [] }] as const
    mocks.writeContract.mockRejectedValue(
      new BaseError('write failed', {
        cause: new ContractFunctionRevertedError({
          abi,
          data: encodeErrorResult({ abi }),
          functionName: 'bridgeToTariWithAuthorization',
        }),
      }),
    )
    expect(await useBridgeToTari(ME, asset).bridgeToTari('1000', ME, 'tari-address')).toBe(false)
    expect(useBridgeStore.getState().bridgeError).toBe('unwrap_failed_message')
    const errors = mocks.writeContract.mock.calls[0][0].abi.filter((item: { type: string }) => item.type === 'error')
    expect(errors.map((item: { name: string }) => item.name)).not.toContain('InvalidTargetTariAddress')
  })
})

it('test_unwrap_revert_messages_exist_in_each_locale', () => {
  const locales = new URL('../public/locales/', import.meta.url)
  for (const name of readdirSync(locales)) {
    const locale = JSON.parse(readFileSync(new URL(`${name}/main.json`, locales), 'utf8'))
    const keys = [
      'invalid_ootle_address',
      'invalid_amount',
      'unwrap_paused',
      'unwrap_minimum_amount',
      'unwrap_failed_message',
      'unwrap_cancelled',
      'unwrap_not_started',
    ] as const
    for (const key of keys) {
      expect(locale[key]).toBeTruthy()
      if (name !== 'en') expect(locale[key]).not.toBe(en[key])
    }
    expect(locale.invalid_amount).toContain('6')
    expect(locale.unwrap_minimum_amount).toContain('1000')
    expect(locale.unwrap_failed_message).toContain('{{chain}}')
    expect(locale.unwrap_failed_message).toContain('{{evmToken}}')
  }
})
