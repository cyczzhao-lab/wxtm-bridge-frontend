import { create } from 'zustand'
import { Network } from '@/components/network-box'
import type { AssetConfig } from '@/utils/bridge-route'
import { sendErrorMessage } from '@/utils/universe'

// asset matches AssetConfig['kind'], so wXTM and wTARI on the same chain stay distinct.
export type EvmNetworkOption = { kind: 'evm'; chainId: number; asset: 'wxtm' | 'ootle' }
export type NetworkOption = 'Tari' | 'Ootle' | EvmNetworkOption

interface BridgeConfigStoreState {
  fromNetwork: Network
  toNetwork: Network
  // undefined until the wrap params load, so no fee is shown from a default
  wrapTokenFeePercentageBps: number | undefined
  // undefined while the backend does not report the wXTM unwrap fee
  unwrapTokenFeePercentageBps: number | undefined
  // The pinned cold-wallet address once the params' address matched it; '' blocks wXTM wraps.
  tariColdWalletAddress: string
  // The params' deposit address did not match the pinned one, or the network has none pinned.
  depositAddressUnverified: Record<AssetConfig['tariNetwork'], boolean>
  unwrapFailed: boolean
  unwrapSuccess: boolean
  // Hash of the current unwrap's burn once submitted ('' before); shown until the modal closes.
  unwrapTxHash: string
  exceededDailyLimit: boolean
  ootleAssets: AssetConfig[]
  // The pinned cold-account address once the params' address matched it; '' blocks wTARI wraps.
  ootleColdAccountAddress: string
  // params.depositAddressReady: false while the backend is not accepting Ootle deposits (create answers 503).
  ootleDepositsReady: boolean
  ootleUnavailable: boolean
  // paymentId of the Ootle wrap between its deposit and tokens-sent ('' if none); no new bridge may
  // start meanwhile, and only that wrap may release it.
  ootleWrapInFlightId: string
  // Id of the bridge start (Ootle or wXTM wrap) currently running ('' if none). Claimed synchronously
  // before the start's first await and held until it returns, so two starts can't both pass the
  // unfinished-wrap check and then race for Universe's single ongoing-tx slot.
  bridgeStartId: string
  // Shown in the failed modal instead of the generic failure text.
  bridgeError: string
  // paymentId of the stored record the bridgeError is about, when its deposit could not be confirmed;
  // the user may dismiss that record ('' if none).
  unconfirmedPaymentId: string
}
const initialState: BridgeConfigStoreState = {
  wrapTokenFeePercentageBps: undefined,
  unwrapTokenFeePercentageBps: undefined,
  tariColdWalletAddress: '',
  depositAddressUnverified: { Tari: false, Ootle: false },
  // Placeholders until the route hook resolves them by option against the current networks.
  fromNetwork: { name: 'Tari', icon: '/icons/tari.png', token: 'XTM', option: 'Tari' },
  toNetwork: {
    name: 'Ethereum',
    icon: '/icons/eth.png',
    token: 'wXTM',
    option: { kind: 'evm', chainId: 1, asset: 'wxtm' },
  },
  unwrapFailed: false,
  unwrapSuccess: false,
  unwrapTxHash: '',
  exceededDailyLimit: false,
  ootleAssets: [],
  ootleColdAccountAddress: '',
  ootleDepositsReady: true,
  ootleUnavailable: false,
  ootleWrapInFlightId: '',
  bridgeStartId: '',
  bridgeError: '',
  unconfirmedPaymentId: '',
}

export const useBridgeStore = create<BridgeConfigStoreState>()(() => ({
  ...initialState,
}))

export const setWrapTokenFeePercentageBps = (fee: number) =>
  useBridgeStore.setState({
    wrapTokenFeePercentageBps: fee,
  })

export const setUnwrapTokenFeePercentageBps = (fee: number | undefined) =>
  useBridgeStore.setState({
    unwrapTokenFeePercentageBps: fee,
  })

export const setTariColdWalletAddress = (address: string) =>
  useBridgeStore.setState({
    tariColdWalletAddress: address,
  })

// Why a network's params deposit address was not accepted (undefined: it matched the pinned one).
export type DepositAddressProblem = 'unpinned' | 'mismatch' | undefined

const DEPOSIT_ADDRESS_PROBLEMS = {
  unpinned: 'no deposit address is pinned for this network in this release',
  mismatch: 'the backend deposit address does not match the one pinned in this release',
}

// Reports to Universe once each time a network's deposit address becomes unverified.
export const setDepositAddressUnverified = (network: AssetConfig['tariNetwork'], problem: DepositAddressProblem) => {
  const current = useBridgeStore.getState().depositAddressUnverified
  if (problem && !current[network]) {
    const message = `Bridge ${network} wraps blocked: ${DEPOSIT_ADDRESS_PROBLEMS[problem]}`
    console.error(`[ TAPPLET-BRIDGE ] ${message}`)
    sendErrorMessage(message)
  }
  useBridgeStore.setState({ depositAddressUnverified: { ...current, [network]: !!problem } })
}

export const setNetworks = (fromNetwork: Network, toNetwork: Network) =>
  useBridgeStore.setState({ fromNetwork, toNetwork })

export const setOotleConfig = (
  ootleAssets: AssetConfig[],
  ootleColdAccountAddress: string,
  ootleDepositsReady = true,
) => useBridgeStore.setState({ ootleAssets, ootleColdAccountAddress, ootleDepositsReady })

export const setOotleUnavailable = (ootleUnavailable: boolean) => useBridgeStore.setState({ ootleUnavailable })
// Takes the in-flight lock for paymentId when it is free or already this wrap's; false when another wrap holds it.
export const lockOotleWrapInFlight = (paymentId: string): boolean => {
  const held = useBridgeStore.getState().ootleWrapInFlightId
  if (held && held !== paymentId) return false
  if (!held) useBridgeStore.setState({ ootleWrapInFlightId: paymentId })
  return true
}
export const releaseOotleWrapInFlight = (paymentId: string) => {
  if (useBridgeStore.getState().ootleWrapInFlightId === paymentId) useBridgeStore.setState({ ootleWrapInFlightId: '' })
}
// Check-and-set in one synchronous step: returns the claim id, or '' when another start holds it.
export const claimBridgeStart = (): string => {
  if (useBridgeStore.getState().bridgeStartId) return ''
  const id = crypto.randomUUID()
  useBridgeStore.setState({ bridgeStartId: id })
  return id
}
export const releaseBridgeStart = (id: string) => {
  if (id && useBridgeStore.getState().bridgeStartId === id) useBridgeStore.setState({ bridgeStartId: '' })
}
export const setBridgeError = (bridgeError: string) =>
  useBridgeStore.setState({ bridgeError, unconfirmedPaymentId: '' })
export const setUnconfirmedError = (bridgeError: string, paymentId: string) =>
  useBridgeStore.setState({ bridgeError, unconfirmedPaymentId: paymentId })

export const setUnwrapFailed = (unwrapFailed: boolean) => useBridgeStore.setState({ unwrapFailed })
export const setUnwrapSuccess = (unwrapSuccess: boolean) => useBridgeStore.setState({ unwrapSuccess })
export const setUnwrapTxHash = (unwrapTxHash: string) => useBridgeStore.setState({ unwrapTxHash })
export const setExceededDailyLimit = (exceededDailyLimit: boolean) => useBridgeStore.setState({ exceededDailyLimit })
