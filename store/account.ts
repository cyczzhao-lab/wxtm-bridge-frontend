import { AccountData, OngoingUserTransaction } from '@/types/tapplet'
import { create } from 'zustand'
import useTariSigner from './signer'
import { BackendBridgeTransaction, BackendUnwrapTransaction, CombinedBridgeTransaction } from '@/types/transactions'
import { BridgeTxDetails } from '@/clients/tari-l1-signer'
import { getOotleAccount, getOotleBalance, OotleAccount, OotleSignerError } from '@/clients/tari-ootle-signer'
import { OotleWrapTokenService, UserUnwrappedTransactionDTO } from '@tari-project/wxtm-bridge-backend-api'
import { AssetConfig, getOotleAssets } from '@/utils/bridge-route'
import { DepositAddressProblem, setDepositAddressUnverified, setOotleConfig, setOotleUnavailable } from './bridge'
import useAppStore from './app'
import { isOotleAddress, isOotleParamsForNetwork, isSameOotleAddress } from '@/utils/ootle-address'
import { OOTLE_COLD_ACCOUNT_ADDRESSES } from '@/config/bridge-addresses'
import { parseBaseUnits } from '@/utils/parse-wxtm-token-amount'
import { keyedByReference } from '@/utils/ootle-wrap-reference'
import { errorSummary } from '@/utils/error-summary'
import { byNewestCreatedAt } from '@/utils/transaction'

interface TariL1WalletStoreState {
  tariAccount?: AccountData
  // micro units
  availableBalance: bigint
  ongoingBridgeTx?: OngoingUserTransaction
  lastOngoingPaymentIdFromTU: string
  backendBridgeTxs: BackendBridgeTransaction[]
  backendUnwrapTxs: BackendUnwrapTransaction[]
  combinedBridgeTxs: CombinedBridgeTransaction[]
  detailedTx?: CombinedBridgeTransaction | null
  ootleAccount?: OotleAccount
  // micro TARI
  // micro units
  ootleAvailableBalance: bigint
  // An Ootle wrap whose deposit was sent but not yet confirmed with tokens-sent.
  ootleWrapToResume?: BridgeTxDetails
  // A saved unconfirmed burn restored while the ongoing slot held another record: it blocks, shows and is
  // watched from here instead.
  heldBurn?: OngoingUserTransaction
}

const initialState: TariL1WalletStoreState = {
  tariAccount: {
    account_id: 0,
    address: '',
  },
  availableBalance: BigInt(0),
  ongoingBridgeTx: undefined,
  lastOngoingPaymentIdFromTU: '',
  backendBridgeTxs: [],
  backendUnwrapTxs: [],
  combinedBridgeTxs: [],
  ootleAvailableBalance: BigInt(0),
}

export const useTariAccountStore = create<TariL1WalletStoreState>()(() => ({
  ...initialState,
}))

export const setTariAccount = async () => {
  if (process.env.NODE_ENV === 'development') return

  const signer = useTariSigner.getState().signer

  if (!signer) {
    console.error('[ TAPPLET-BRIDGE ] signer undefined')
    return
  }

  // Universe's address can be empty until its wallet loads; that must not block the balance or wrap recovery.
  try {
    const account = await signer.getAccount()
    useTariAccountStore.setState({ tariAccount: { account_id: account.account_id, address: account.address } })
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] error setting the Tari account: ', errorSummary(error))
  }

  try {
    const balance = await signer.getTariBalance()
    const ongoingBridgeTx = await signer.getOngoingBridgeTx()

    useTariAccountStore.setState({
      availableBalance: parseBaseUnits(balance?.available_balance ?? 0),
      lastOngoingPaymentIdFromTU: ongoingBridgeTx?.paymentId ?? '',
      ootleWrapToResume:
        ongoingBridgeTx?.network === 'Ootle' && ongoingBridgeTx.clientToken && ongoingBridgeTx.ootleTransactionId
          ? ongoingBridgeTx
          : undefined,
    })

  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] error loading the Tari balance and ongoing bridge tx: ', errorSummary(error))
  }
}

export const setLastOngoingBridgeTx = (ongoingBridgeTx: OngoingUserTransaction) =>
  useTariAccountStore.setState({ ongoingBridgeTx })

// A burn submitted here and still pending: until the backend lists it, its record is what tracks it.
export const hasPendingLocalBurn = (): boolean => {
  const tx = useTariAccountStore.getState().ongoingBridgeTx
  return tx?.type === 'unwrap' && !!tx.transactionHash && tx.status === UserUnwrappedTransactionDTO.status.PENDING
}

// A burn submitted here whose receipt has not confirmed it.
export const isUnconfirmedBurn = (tx: OngoingUserTransaction | undefined): boolean =>
  tx?.type === 'unwrap' && tx.unconfirmedBurnChainId !== undefined

// The unconfirmed burn, in the slot or held: no new bridge starts until it is confirmed (or listed by the
// backend) or the user dismisses it.
export const selectUnconfirmedBurn = (s: TariL1WalletStoreState) =>
  isUnconfirmedBurn(s.ongoingBridgeTx) ? s.ongoingBridgeTx : isUnconfirmedBurn(s.heldBurn) ? s.heldBurn : undefined
export const hasUnconfirmedBurn = (): boolean => !!selectUnconfirmedBurn(useTariAccountStore.getState())

const sameHash = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
const isBurnOf = (tx: OngoingUserTransaction | undefined, hashes: string[]) =>
  tx?.type === 'unwrap' && hashes.some((hash) => sameHash(hash, tx.transactionHash))

// The burn with this hash, in the slot or held.
export const findLocalBurn = (hash: string) => {
  const { ongoingBridgeTx, heldBurn } = useTariAccountStore.getState()
  return [ongoingBridgeTx, heldBurn].find((tx) => isBurnOf(tx, [hash]))
}

// An unconfirmed burn outlives a reload in localStorage, under the Universe network and the burning address.
const BURN_KEY_PREFIX = 'tari-bridge:unconfirmed-burn:'
const burnKey = (evmAddress: string) =>
  `${BURN_KEY_PREFIX}${useAppStore.getState().network}:${evmAddress.toLowerCase()}`

export const saveUnconfirmedBurn = (evmAddress: string, burn: OngoingUserTransaction) => {
  try {
    localStorage.setItem(burnKey(evmAddress), JSON.stringify(burn))
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] Could not save the unconfirmed burn: ', errorSummary(error))
  }
}

// Drops the saved copy of the burn with one of these hashes (and any unreadable entry).
export const forgetUnconfirmedBurn = (...hashes: string[]) => {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
    for (const key of keys.filter((k) => k.startsWith(BURN_KEY_PREFIX))) {
      let hash = ''
      try {
        hash = String(JSON.parse(localStorage.getItem(key) ?? '').transactionHash).toLowerCase()
      } catch {
        // unreadable: dropped below
      }
      if (!hash || hashes.some((h) => h.toLowerCase() === hash)) localStorage.removeItem(key)
    }
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] Could not clear the saved unconfirmed burn: ', errorSummary(error))
  }
}

// Puts this address's saved unconfirmed burn back in the ongoing slot unless the slot holds the same or a
// newer burn; returns it so its receipt can be watched again. Unreadable data is dropped.
export const restoreUnconfirmedBurn = (evmAddress: string): OngoingUserTransaction | undefined => {
  let burn
  try {
    const raw = localStorage.getItem(burnKey(evmAddress))
    if (!raw) return undefined
    burn = JSON.parse(raw)
  } catch {
    burn = undefined
  }
  if (
    burn?.type !== 'unwrap' ||
    !/^0x[0-9a-fA-F]{64}$/.test(burn.transactionHash) ||
    !Number.isInteger(burn.unconfirmedBurnChainId) ||
    typeof burn.amount !== 'string' ||
    Number.isNaN(new Date(burn.createdAt).getTime())
  ) {
    try {
      localStorage.removeItem(burnKey(evmAddress))
    } catch {
      // storage unavailable: nothing to drop
    }
    return undefined
  }
  const { ongoingBridgeTx: current, heldBurn, backendUnwrapTxs } = useTariAccountStore.getState()
  if (backendUnwrapTxs?.some((tx) => sameHash(tx.transactionHash, burn.transactionHash))) {
    forgetUnconfirmedBurn(burn.transactionHash)
    return undefined
  }
  if (isBurnOf(current, [burn.transactionHash]) || isBurnOf(heldBurn, [burn.transactionHash])) {
    // already tracked here; once the backend's row holds the slot, the saved copy is no longer needed
    if (isBurnOf(current, [burn.transactionHash]) && !isUnconfirmedBurn(current)) {
      forgetUnconfirmedBurn(burn.transactionHash)
    }
    return undefined
  }
  const restored: OngoingUserTransaction = { ...burn, showModal: false }
  // never replace another record: hold the burn beside it instead
  if (current) useTariAccountStore.setState({ heldBurn: restored })
  else setLastOngoingBridgeTx(restored)
  return restored
}

// Drops the burn with one of these hashes, from the slot or held, and its saved copy; the Universe payment id
// stays.
export const removeLocalBurn = (...hashes: string[]) => {
  const { ongoingBridgeTx, heldBurn } = useTariAccountStore.getState()
  if (isBurnOf(ongoingBridgeTx, hashes)) useTariAccountStore.setState({ ongoingBridgeTx: undefined })
  if (isBurnOf(heldBurn, hashes)) useTariAccountStore.setState({ heldBurn: undefined })
  forgetUnconfirmedBurn(...hashes)
}

// Updates the burn with this hash (a new hash once sped up, its nonce once known) and its saved copy.
export const updateLocalBurn = (
  evmAddress: string,
  hash: string,
  changes: { transactionHash?: string; unconfirmedBurnNonce?: number },
) => {
  const { ongoingBridgeTx, heldBurn } = useTariAccountStore.getState()
  for (const key of ['ongoingBridgeTx', 'heldBurn'] as const) {
    const burn = key === 'ongoingBridgeTx' ? ongoingBridgeTx : heldBurn
    if (!isBurnOf(burn, [hash])) continue
    const updated = { ...burn, ...changes } as OngoingUserTransaction
    useTariAccountStore.setState({ [key]: updated })
    saveUnconfirmedBurn(evmAddress, updated)
  }
}

// The burn's receipt confirmed it: it no longer holds back new bridges or needs saving.
export const confirmLocalBurn = (hash: string) => {
  const { ongoingBridgeTx, heldBurn } = useTariAccountStore.getState()
  if (ongoingBridgeTx && isBurnOf(ongoingBridgeTx, [hash])) {
    setLastOngoingBridgeTx({ ...ongoingBridgeTx, unconfirmedBurnChainId: undefined })
  }
  if (isBurnOf(heldBurn, [hash])) useTariAccountStore.setState({ heldBurn: undefined })
  forgetUnconfirmedBurn(hash)
}

export const removeOngoingTransaction = () => {
  useTariAccountStore.setState({
    ongoingBridgeTx: undefined,
    lastOngoingPaymentIdFromTU: '',
  })
}

// For closing a bridge that ended here: a submitted burn's pending record (from this attempt or an earlier
// one) stays, since it is what tracks that burn.
export const removeOngoingTransactionExceptBurn = () => {
  if (!hasPendingLocalBurn()) removeOngoingTransaction()
}

export const getBackendBridgeTxsFromTU = async () => {
  const signer = useTariSigner.getState().signer
  try {
    if (!signer) {
      console.error('[ TAPPLET-BRIDGE ] signer undefined')
      return []
    }
    const backendBridgeTxs = (await signer.getBackendBridgeTxs()).map(keyedByReference)

    useTariAccountStore.setState({
      backendBridgeTxs: backendBridgeTxs,
    })
    return backendBridgeTxs
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] error getting bridge transactions:', errorSummary(error))
    return []
  }
}
export const setBackendBridgeTxs = (txs: BackendBridgeTransaction[]) => {
  useTariAccountStore.setState({
    backendBridgeTxs: txs,
  })
}
export const setBackendUnwrapTxs = (txs: BackendUnwrapTransaction[]) => {
  useTariAccountStore.setState({
    backendUnwrapTxs: txs,
  })
}
export const setCombinedBridgeTxs = (wrapTxs: BackendBridgeTransaction[], unwrapTxs: BackendUnwrapTransaction[]) => {
  const combined: CombinedBridgeTransaction[] = [
    ...wrapTxs.map((tx) => ({ ...tx, type: 'wrap' as const })),
    ...unwrapTxs.map((tx) => ({ ...tx, type: 'unwrap' as const })),
  ].sort(byNewestCreatedAt)

  useTariAccountStore.setState({
    combinedBridgeTxs: combined,
  })
}
export const setDetailedTx = (detailedTx: CombinedBridgeTransaction | null) =>
  useTariAccountStore.setState({
    detailedTx: detailedTx,
  })

export const clearOotleWrapToResume = () => useTariAccountStore.setState({ ootleWrapToResume: undefined })

export const refreshOotleBalance = async () => {
  try {
    const balance = await getOotleBalance()
    useTariAccountStore.setState({ ootleAvailableBalance: parseBaseUnits(balance.available) })
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] error getting the Ootle balance: ', errorSummary(error))
  }
}

// The chain registry's Ootle assets for Universe's current network: [] when the params are for another
// network or carry an invalid cold account, undefined when they can't be fetched. coldAccountAddress is
// the pinned address, or '' (wraps blocked, unwraps still offered) when the params' one doesn't match it;
// the caller reports depositAddressProblem only once the Ootle bridge is offered.
async function fetchOotleRegistry(): Promise<
  | {
      assets: AssetConfig[]
      coldAccountAddress: string
      depositsReady: boolean
      depositAddressProblem?: DepositAddressProblem
    }
  | undefined
> {
  let params
  try {
    params = await OotleWrapTokenService.getOotleWrapTokenParams()
  } catch (error) {
    console.info('[ TAPPLET-BRIDGE ] Ootle bridge not available: ', errorSummary(error))
    return undefined
  }
  const network = useAppStore.getState().network
  if (!isOotleParamsForNetwork(params.ootleNetwork, params.coldAccountAddress, network)) {
    console.warn(
      `[ TAPPLET-BRIDGE ] Ootle params are for ${params.ootleNetwork}, not ${network}, or the cold account is invalid; hiding Ootle`,
    )
    return { assets: [], coldAccountAddress: '', depositsReady: false }
  }
  const pinned = OOTLE_COLD_ACCOUNT_ADDRESSES[network.toLowerCase()]
  const depositAddressProblem: DepositAddressProblem = !pinned
    ? 'unpinned'
    : isSameOotleAddress(pinned, params.coldAccountAddress, network)
      ? undefined
      : 'mismatch'
  return {
    assets: getOotleAssets(params, network),
    coldAccountAddress: depositAddressProblem ? '' : pinned,
    depositAddressProblem,
    // older backends omit it; create's 503 is the authority either way
    depositsReady: params.depositAddressReady !== false,
  }
}

// Offers the Ootle routes only when the backend has a usable wTARI chain and Universe's Ootle wallet is open.
export const loadOotleBridge = async () => {
  if (process.env.NODE_ENV === 'development') return

  const registry = await fetchOotleRegistry()
  if (!registry?.assets.length) return

  try {
    const ootleAccount = await getOotleAccount()
    // The account address is the unwrap destination: validate Universe's reply once at the boundary.
    const network = useAppStore.getState().network
    if (
      ootleAccount.network.toLowerCase() !== network.toLowerCase() ||
      !isOotleAddress(ootleAccount.address, network)
    ) {
      console.error(`[ TAPPLET-BRIDGE ] Universe's Ootle account is not a valid address on ${network}; hiding Ootle`)
      return
    }
    useTariAccountStore.setState({ ootleAccount })
  } catch (error) {
    if (error instanceof OotleSignerError && error.code === 'l2_unavailable') {
      setOotleUnavailable(true)
    } else {
      console.error('[ TAPPLET-BRIDGE ] error getting the Ootle account: ', errorSummary(error))
    }
    return
  }

  await refreshOotleBalance()
  setDepositAddressUnverified('Ootle', registry.depositAddressProblem)
  setOotleConfig(registry.assets, registry.coldAccountAddress, registry.depositsReady)
}

let registryRefresh: Promise<AssetConfig[] | undefined> | undefined

// Re-reads the chain registry during an open session so status changes (unwrap_only, disabled, removed)
// reach the selector without a reload. Returns the fresh Ootle assets, or undefined when the registry
// could not be read; the selector then keeps its current list. Concurrent calls share one request.
export const refreshOotleRegistry = (): Promise<AssetConfig[] | undefined> => {
  registryRefresh ??= (async () => {
    try {
      const registry = await fetchOotleRegistry()
      if (!registry) return undefined
      // Only a loaded Ootle bridge has a selector to update.
      if (useTariAccountStore.getState().ootleAccount) {
        setDepositAddressUnverified('Ootle', registry.depositAddressProblem)
        setOotleConfig(registry.assets, registry.coldAccountAddress, registry.depositsReady)
      }
      return registry.assets
    } finally {
      registryRefresh = undefined
    }
  })()
  return registryRefresh
}
