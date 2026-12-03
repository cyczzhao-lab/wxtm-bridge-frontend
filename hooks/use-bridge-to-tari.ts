import { ethers } from 'ethers'
import { isWholeMicroUnit } from '@/utils/parse-wxtm-token-amount'
import {
  OotleTokensUnwrappedService,
  TokensUnwrappedService,
  UserUnwrappedTransactionDTO,
} from '@tari-project/wxtm-bridge-backend-api'
import { wTARIAbi, wTARIBridgeAbi, wXTMAbi, wXTMBridgeAbi } from '@/contracts/abis'
import { type Config, useConfig, useConnection, useReadContract, useSwitchChain, useWriteContract } from 'wagmi'
import { getPublicClient, getWalletClient } from 'wagmi/actions'
import {
  BaseError,
  ContractFunctionRevertedError,
  parseEther,
  type ReplacementReason,
  TransactionReceiptNotFoundError,
  UserRejectedRequestError,
} from 'viem'
import i18next from 'i18next'
import {
  confirmLocalBurn,
  findLocalBurn,
  hasUnconfirmedBurn,
  refreshOotleRegistry,
  removeLocalBurn,
  saveUnconfirmedBurn,
  setLastOngoingBridgeTx,
  updateLocalBurn,
} from '@/store/account'
import type { OngoingUserTransaction } from '@/types/tapplet'
import { setBridgeError, setExceededDailyLimit, setUnwrapTxHash, useBridgeStore } from '@/store/bridge'
import useAppStore from '@/store/app'
import {
  AssetConfig,
  amountAfterFee as getAmountAfterFee,
  getOotleUnwrapRefusal,
  getSupportedChainIds,
} from '@/utils/bridge-route'
import { isOotleAddress } from '@/utils/ootle-address'
import { EIP712_DOMAINS } from '@/config/bridge-addresses'
import { KNOWN_EVM_CHAINS } from '@/utils/evm-chains'
import { setIsModalOpen, setModalStep } from '@/store/modal'
import { errorSummary } from '@/utils/error-summary'

// wTARIBridge does not have EnforcedPause or InvalidAmountPrecision yet (SEC-53 A.1/A.4 plans them).
// Remove these entries once the ABI is re-synced after SEC-53.
const wtariUnwrapErrors = [
  { type: 'error', name: 'EnforcedPause', inputs: [] },
  { type: 'error', name: 'InvalidAmountPrecision', inputs: [] },
] as const

// viem wraps a wallet's 4001 (and WalletConnect's 5000) in UserRejectedRequestError.
const isUserRejection = (e: unknown) =>
  e instanceof BaseError && !!e.walk((x) => x instanceof UserRejectedRequestError)

// viem decodes the revert against the ABI passed to writeContract.
const unwrapRevertName = (e: unknown) => {
  const revert = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : undefined
  return revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined
}

export const useBridgeToTari = (ethAddress: `0x${string}`, asset: AssetConfig) => {
  const { chainId, tokenAddress, bridgeAddress } = asset
  // eip712Domain and bridgeToTariWithAuthorization are identical across the pairs (contracts/abis.test.ts);
  // the wTARI ABIs also decode wTARIBridge-only errors such as InvalidTargetTariAddress.
  const tokenAbi = asset.kind === 'ootle' ? wTARIAbi : wXTMAbi
  const bridgeAbi = asset.kind === 'ootle' ? wTARIBridgeAbi : wXTMBridgeAbi
  // The token's errors too, so a revert inside the token (e.g. EIP3009_*, ERC20InsufficientBalance) decodes.
  const writeAbi = [
    ...bridgeAbi,
    ...tokenAbi.filter((item) => item.type === 'error'),
    ...(asset.kind === 'ootle' ? wtariUnwrapErrors : []),
  ]
  const wagmiConfig = useConfig()
  const { chainId: connectedChainId } = useConnection()
  const { switchChainAsync } = useSwitchChain()
  const { data: domainData } = useReadContract({
    address: tokenAddress,
    abi: tokenAbi,
    functionName: 'eip712Domain',
    args: [],
    chainId,
  })
  const { mutateAsync: writeContract } = useWriteContract()

  const generateAuthorizationSignature = async (
    from: `0x${string}`,
    to: string,
    value: bigint,
    validAfter: bigint,
    validBefore: bigint,
    nonce: string,
  ) => {
    const signer = await getWalletClient(wagmiConfig, { account: from, chainId })

    if (!domainData) {
      console.error(`[ TAPPLET-BRIDGE ] Domain data not available`)
      throw new Error('Domain data not available')
    }
    // The RPC is backend-supplied; never sign for a domain other than the token's pinned one on this chain.
    const expected = EIP712_DOMAINS[asset.kind][chainId]
    if (!expected || domainData[1] !== expected.name || domainData[2] !== expected.version) {
      console.error(`[ TAPPLET-BRIDGE ] Unexpected EIP-712 domain ${domainData[1]} ${domainData[2]} on ${chainId}`)
      setBridgeError(i18next.getFixedT(null, 'main')('unwrap_domain_unverified', { chain: asset.chainName }))
      throw new Error('Unexpected EIP-712 domain')
    }

    const domain = {
      name: domainData[1],
      version: domainData[2],
      chainId,
      verifyingContract: tokenAddress,
    }
    const types = {
      ReceiveWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    }
    const message = {
      from,
      to,
      value: value,
      validAfter,
      validBefore,
      nonce,
    }

    const signature = await signer.signTypedData({
      domain,
      types,
      primaryType: 'ReceiveWithAuthorization',
      message,
    })
    const { v, r, s } = ethers.utils.splitSignature(signature)

    return { v, r, s }
  }

  const getRemainingDailyLimit = () =>
    asset.kind === 'ootle'
      ? OotleTokensUnwrappedService.getOotleRemainingDailyLimit(chainId)
      : TokensUnwrappedService.getRemainingDailyLimit()

  // true only once the burn is mined successfully; a submitted burn always leaves its hash in the store.
  const bridgeToTari = async (amount: string, ethAddress: `0x${string}`, tariAddress: string) => {
    const t = i18next.getFixedT(null, 'main')
    setUnwrapTxHash('')
    setBridgeError('')
    // set again below if this unwrap is over the limit; callers read it when this returns false
    setExceededDailyLimit(false)

    // one unconfirmed burn at a time: its record holds the only ongoing-transaction slot
    if (hasUnconfirmedBurn()) {
      console.error(`[ TAPPLET-BRIDGE ] An earlier unwrap is still unconfirmed`)
      setBridgeError(t('bridge_blocked_by_unwrap'))
      return false
    }

    const supportedChainIds = getSupportedChainIds(
      useAppStore.getState().network,
      useBridgeStore.getState().ootleAssets,
    )
    if (!supportedChainIds.includes(chainId)) {
      console.error(`[ TAPPLET-BRIDGE ] Chain ${chainId} is not supported on this Tari network`)
      setBridgeError(t('chain_not_supported', { chain: asset.chainName }))
      return false
    }

    if (asset.kind === 'ootle' && !isOotleAddress(tariAddress, useAppStore.getState().network)) {
      console.error(`[ TAPPLET-BRIDGE ] Invalid Ootle destination address`)
      setBridgeError(t('invalid_ootle_address'))
      return false
    }

    // The bridge pays out whole micro units; reject excess precision before signing.
    let value: bigint
    try {
      value = parseEther(amount)
      if (!isWholeMicroUnit(value)) throw new Error('more than 6 decimals')
    } catch (e) {
      console.error(`[ TAPPLET-BRIDGE ] Invalid unwrap amount ${amount}: ${errorSummary(e)}`)
      setBridgeError(t('invalid_amount'))
      return false
    }

    // An unknown limit blocks too, with its own message: it is not "reached for the day".
    let limitMicro: bigint
    try {
      limitMicro = BigInt(await getRemainingDailyLimit())
    } catch (e) {
      console.error(`[ TAPPLET-BRIDGE ] Could not read the remaining daily limit: ${errorSummary(e)}`)
      setBridgeError(t('daily_limit_check_failed'))
      return false
    }
    // compared in wei, so a remaining limit of 0 (or under 1 token) still blocks
    if (value > limitMicro * BigInt(10) ** BigInt(12)) {
      console.warn(`[ TAPPLET-BRIDGE ] Daily limit exceeded. Limit: ${limitMicro} micro, Amount: ${amount}`)
      setExceededDailyLimit(true)
      return false
    }

    if (connectedChainId !== chainId) {
      try {
        await switchChainAsync({ chainId })
      } catch (e) {
        console.error(`[ TAPPLET-BRIDGE ] Wallet did not switch to chain ${chainId}: ${errorSummary(e)}`)
        setBridgeError(t('switch_chain_error', { chain: asset.chainName }))
        return false
      }
    }

    // validAfter 0: a client clock running ahead must not make the authorization revert.
    const validBefore = BigInt(Math.floor(Date.now() / 1000) + 3600) // 1 hour
    const authNonce = ethers.utils.hexlify(ethers.utils.randomBytes(32)) as `0x${string}`

    let signature: Awaited<ReturnType<typeof generateAuthorizationSignature>>
    try {
      signature = await generateAuthorizationSignature(
        ethAddress,
        bridgeAddress,
        value,
        BigInt(0),
        validBefore,
        authNonce,
      )

      // The registry can change while the tapplet is open (e.g. the chain is disabled); recheck it right
      // before the irreversible burn rather than trusting the list loaded at startup.
      if (asset.kind === 'ootle') {
        const refusal = getOotleUnwrapRefusal(asset, await refreshOotleRegistry())
        if (refusal) {
          console.error(`[ TAPPLET-BRIDGE ] Not burning on chain ${chainId}: ${refusal}`)
          setBridgeError(t(refusal, { token: asset.evmToken, chain: asset.chainName }))
          return false
        }
      }
    } catch (e) {
      console.error(`[ TAPPLET-BRIDGE ] Unwrap preparation failed: ${errorSummary(e)}`)
      // No transaction exists yet, so there is nothing to look for in the wallet.
      if (!useBridgeStore.getState().bridgeError) {
        setBridgeError(t(isUserRejection(e) ? 'unwrap_cancelled' : 'unwrap_not_started'))
      }
      return false
    }

    let txHash: `0x${string}`
    try {
      const { v, r, s } = signature
      console.debug(`[ TAPPLET-BRIDGE ] Processing bridge to Tari...`)
      txHash = await writeContract({
        address: bridgeAddress,
        abi: writeAbi,
        functionName: 'bridgeToTariWithAuthorization',
        args: [tariAddress, value, BigInt(0), validBefore, authNonce, v, r as `0x${string}`, s as `0x${string}`],
        chainId,
      })
    } catch (e) {
      const revert = unwrapRevertName(e)
      console.error(`[ TAPPLET-BRIDGE ] Unwrap not submitted: ${errorSummary(e)}${revert ? ` (${revert})` : ''}`)
      if (isUserRejection(e)) {
        setBridgeError(t('unwrap_cancelled'))
        return false
      }
      const name = asset.kind === 'ootle' ? revert : undefined
      const messages = {
        EnforcedPause: 'unwrap_paused',
        InvalidTargetTariAddress: 'invalid_ootle_address',
        InvalidAmountPrecision: 'invalid_amount',
        InsufficientAmount: 'unwrap_minimum_amount',
      } as const
      const message = name && Object.hasOwn(messages, name) ? messages[name as keyof typeof messages] : undefined
      setBridgeError(
        message ? t(message) : t('unwrap_failed_message', { evmToken: asset.evmToken, chain: asset.chainName }),
      )
      return false
    }

    // The burn is submitted: from here the UI shows its hash, keeps a pending record of it (tracked by hash
    // like any ongoing unwrap, and saved so a reload still knows it) and never offers a retry.
    setUnwrapTxHash(txHash)
    // Bookkeeping only: an error here must not turn a submitted burn into a failure.
    try {
      // An unwrap record, in the EVM token's 18-decimal units like the backend's unwrap rows.
      const burn: OngoingUserTransaction = {
        destinationAddress: tariAddress,
        amount: value.toString(),
        amountAfterFee: asset.unwrapFeeBps === undefined ? '' : getAmountAfterFee(value, asset.unwrapFeeBps).toString(),
        status: UserUnwrappedTransactionDTO.status.PENDING,
        createdAt: new Date().toISOString(),
        transactionHash: txHash,
        blockTimestamp: '',
        paymentId: '',
        showModal: true,
        type: 'unwrap',
        ootleChainId: asset.kind === 'ootle' ? chainId : undefined,
        unconfirmedBurnChainId: chainId,
      }
      setLastOngoingBridgeTx(burn)
      saveUnconfirmedBurn(ethAddress, burn)
    } catch (e) {
      console.error(`[ TAPPLET-BRIDGE ] Error recording the submitted unwrap: ${errorSummary(e)}`)
    }

    let settled
    try {
      settled = await settleBurn(wagmiConfig, ethAddress, chainId, txHash)
    } catch (e) {
      // Not a failure: the burn may still be mined. Its record stays, and the receipt is watched on.
      console.error(`[ TAPPLET-BRIDGE ] Could not confirm unwrap ${txHash} yet: ${errorSummary(e)}`)
      setBridgeError(t('unwrap_unconfirmed', { chain: asset.chainName }))
      watchBurn(wagmiConfig, ethAddress, chainId, txHash, asset.evmToken)
      return false
    }
    if (settled.outcome === 'replaced') {
      setBridgeError(t('unwrap_replaced', { chain: asset.chainName }))
      return false
    }
    // a sped-up burn is shown under its new hash
    setUnwrapTxHash(settled.hash)
    if (settled.outcome === 'reverted') {
      setBridgeError(t('unwrap_reverted', { token: asset.evmToken, chain: asset.chainName }))
      return false
    }
    return true
  }

  return { bridgeToTari }
}

// Waits for a burn's receipt and applies the outcome to its record and saved copy: the one place a burn is
// settled, for the unwrap in progress and for a burn watched after a timeout or a reload. Throws when no
// receipt came within the timeout (viem's default unless given; 0 waits indefinitely).
export async function settleBurn(
  wagmiConfig: Config,
  evmAddress: string,
  chainId: number,
  hash: `0x${string}`,
  timeout?: number,
): Promise<{ outcome: 'mined' | 'reverted' | 'replaced'; hash: `0x${string}` }> {
  const client = getPublicClient(wagmiConfig, { chainId })
  if (!client) throw new Error(`no client for chain ${chainId}`)
  // viem's own wait: wagmi's throws on a revert, and only viem reports a replaced transaction.
  let replacement: ReplacementReason | undefined
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout,
    onReplaced: ({ reason }) => (replacement = reason),
  })
  const final = receipt.transactionHash

  // A cancel or another transaction took the nonce: nothing was burned.
  if (replacement === 'cancelled' || replacement === 'replaced') {
    console.error(`[ TAPPLET-BRIDGE ] Unwrap ${hash} was ${replacement} by ${final}`)
    removeLocalBurn(hash, final)
    return { outcome: 'replaced', hash: final }
  }
  if (replacement === 'repriced') updateLocalBurn(evmAddress, hash, { transactionHash: final })
  if (receipt.status !== 'success') {
    console.error(`[ TAPPLET-BRIDGE ] Unwrap ${final} reverted`)
    removeLocalBurn(hash, final)
    return { outcome: 'reverted', hash: final }
  }
  console.debug(`[ TAPPLET-BRIDGE ] Unwrap ${final} mined`)
  confirmLocalBurn(final)
  return { outcome: 'mined', hash: final }
}

const WATCH_ROUND_MS = 5 * 60_000

// Keeps watching, in the background, a burn whose receipt has not come yet: in rounds, retried with backoff
// on a timeout or an RPC error, until it settles or the record is gone (dismissed or listed). When the burn did
// not happen, or its outcome can't be told here, the user is told, with its hash, in the failed modal.
export function watchBurn(
  wagmiConfig: Config,
  evmAddress: string,
  chainId: number,
  hash: `0x${string}`,
  token: string,
  attempt = 0,
) {
  if (!findLocalBurn(hash)) return
  const tell = (key: 'unwrap_reverted' | 'unwrap_replaced' | 'unwrap_outcome_unknown', shownHash: string) => {
    setUnwrapTxHash(shownHash)
    setBridgeError(i18next.getFixedT(null, 'main')(key, { token, chain: KNOWN_EVM_CHAINS[chainId]?.name ?? chainId }))
    setModalStep(1)
    setIsModalOpen(true)
  }
  const round = async () => {
    const client = getPublicClient(wagmiConfig, { chainId })
    if (!client) throw new Error(`no client for chain ${chainId}`)
    if (findLocalBurn(hash)?.unconfirmedBurnNonce === undefined) {
      try {
        updateLocalBurn(evmAddress, hash, { unconfirmedBurnNonce: (await client.getTransaction({ hash })).nonce })
      } catch {
        // this RPC has not seen it (yet)
      }
    }
    try {
      return await settleBurn(wagmiConfig, evmAddress, chainId, hash, WATCH_ROUND_MS)
    } catch (e) {
      // After a reload viem cannot see a replacement: the burn's nonce mined without the burn means it was
      // replaced, but a wallet speed-up looks the same, so whether it burned can't be told. The record stays
      // (still blocking) until the backend lists the burn or the user dismisses it; the watch stops, as this
      // hash will never get a receipt.
      const nonce = findLocalBurn(hash)?.unconfirmedBurnNonce
      const used =
        nonce !== undefined &&
        (await client.getTransactionCount({ address: evmAddress as `0x${string}`, blockTag: 'latest' })) > nonce
      if (used) {
        try {
          await client.getTransactionReceipt({ hash })
        } catch (err) {
          if (err instanceof TransactionReceiptNotFoundError) return { outcome: 'unknown', hash } as const
        }
      }
      throw e
    }
  }
  round()
    .then(({ outcome, hash: settledHash }) => {
      if (outcome === 'reverted') tell('unwrap_reverted', settledHash)
      if (outcome === 'replaced') tell('unwrap_replaced', hash)
      if (outcome === 'unknown') tell('unwrap_outcome_unknown', hash)
    })
    .catch((e) => {
      const delay = Math.min(5_000 * 2 ** attempt, WATCH_ROUND_MS)
      console.error(
        `[ TAPPLET-BRIDGE ] Unwrap ${hash} not settled yet, checking again in ${delay} ms: ${errorSummary(e)}`,
      )
      setTimeout(() => watchBurn(wagmiConfig, evmAddress, chainId, hash, token, attempt + 1), delay)
    })
}
