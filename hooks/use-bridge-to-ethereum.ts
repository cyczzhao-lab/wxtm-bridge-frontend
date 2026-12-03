import { useMutation } from '@tanstack/react-query'

import {
  GetWrapTokenParamsRespDTO,
  UpdateToTokensSentReqDTO,
  UserTransactionDTO,
  WrapTokenService,
} from '@tari-project/wxtm-bridge-backend-api'

import {
  claimBridgeStart,
  releaseBridgeStart,
  useBridgeStore,
  setBridgeError,
  setDepositAddressUnverified,
  setTariColdWalletAddress,
  setUnwrapTokenFeePercentageBps,
  setUnconfirmedError,
  setWrapTokenFeePercentageBps,
} from '@/store/bridge'
import { claimStoredWrap, getUnfinishedOotleWrapError, removeStoredWrap } from './use-bridge-ootle-to-evm'
import { SignerRefusedError } from '@/clients/tari-l1-signer'
import i18next from 'i18next'
import useTariSigner from '@/store/signer'
import { normalizeWxtmTokenAmount, parseWxtmTokenAmount } from '@/utils/parse-wxtm-token-amount'
import { stringifyProperties } from '@/utils/stringifyProperties'
import { useBridgeTransaction } from './use-bridge-transaction'
import { hasUnconfirmedBurn, setLastOngoingBridgeTx, useTariAccountStore } from '@/store/account'
import useAppStore from '@/store/app'
import { TARI_COLD_WALLET_ADDRESSES } from '@/config/bridge-addresses'
import { isSameTariAddress } from '@/utils/tari-address'
import { errorSummary } from '@/utils/error-summary'

export const useBridgeToEthereum = () => {
  const createTransaction = useMutation({
    mutationFn: WrapTokenService.createWrapTokenTransaction,
  })
  const confirmTokenSent = useMutation({
    mutationFn: async ({ paymentId, requestBody }: { paymentId: string; requestBody?: UpdateToTokensSentReqDTO }) =>
      WrapTokenService.updateToTokensSent(paymentId, requestBody),
  })
  const { getUserBackendBridgeTxs } = useBridgeTransaction()
  const signer = useTariSigner((s) => s.signer)
  const tariAccount = useTariAccountStore((s) => s.tariAccount)
  const tariColdWalletAddress = useBridgeStore((s) => s.tariColdWalletAddress)

  type WrapArgs = { amount: string; ethAddress: `0x${string}`; amountAfterFee: string }

  // Shares the start claim with Ootle wraps: both write Universe's single ongoing-tx slot.
  const bridgeToEthereum = async (args: WrapArgs) => {
    if (!tariAccount || !signer) return
    // Only set once the params' address matched the pinned one.
    if (!tariColdWalletAddress) {
      setBridgeError(i18next.getFixedT(null, 'main')('deposit_address_unverified'))
      return
    }
    // a new ongoing record would replace the unconfirmed burn's
    if (hasUnconfirmedBurn()) {
      setBridgeError(i18next.getFixedT(null, 'main')('bridge_blocked_by_unwrap'))
      return
    }
    const startId = claimBridgeStart()
    if (!startId) {
      setBridgeError(i18next.getFixedT(null, 'main')('bridge_start_in_progress'))
      return
    }
    try {
      await startWxtmWrap(args)
    } finally {
      releaseBridgeStart(startId)
    }
  }

  const startWxtmWrap = async ({ amount: enteredAmount, ethAddress, amountAfterFee }: WrapArgs) => {
    if (!tariAccount || !signer) return
    // TU parses this string in `send_one_sided_to_stealth_address`, so send it in canonical form.
    const amount = normalizeWxtmTokenAmount(enteredAmount)

    // Universe keeps one ongoing tx; don't overwrite an Ootle wrap that is still being confirmed.
    const unfinished = await getUnfinishedOotleWrapError(signer)
    if (unfinished) {
      setBridgeError(i18next.getFixedT(null, 'main')(unfinished))
      return
    }

    const parsedAmount = parseWxtmTokenAmount(amount)

    const baseNodeStatusBefore = await signer?.getBaseNodeStatus()
    const { paymentId } = await createTransaction.mutateAsync({
      to: ethAddress,
      from: tariAccount.address,
      tokenAmount: parsedAmount,
      debug: stringifyProperties(baseNodeStatusBefore),
    })

    // set ongoing to immediately display wrap modal
    setLastOngoingBridgeTx({
      destinationAddress: ethAddress,
      tokenAmount: parsedAmount,
      amountAfterFee: parseWxtmTokenAmount(amountAfterFee),
      status: UserTransactionDTO.status.PENDING,
      createdAt: new Date().toISOString(),
      paymentId: paymentId,
      showModal: true,
      type: 'wrap',
    })

    // add this line to store ongoing tx also in the TU to check on tapplet reload
    // if any previous tx was finished with success/fail status to display it to a user;
    // stored before the send so a send that never answers still leaves a record
    // Never replaces an Ootle wrap's clientToken; nothing has been sent yet, so stop here.
    const stored = await claimStoredWrap(signer, {
      amount: amount,
      amountToReceive: amountAfterFee,
      destinationAddress: ethAddress,
      paymentId: paymentId,
    })
    if (!stored) {
      setBridgeError(i18next.getFixedT(null, 'main')('ootle_wrap_unfinished'))
      setLastOngoingBridgeTx({
        destinationAddress: ethAddress,
        tokenAmount: parsedAmount,
        amountAfterFee: parseWxtmTokenAmount(amountAfterFee),
        status: UserTransactionDTO.status.TIMEOUT,
        createdAt: new Date().toISOString(),
        paymentId,
        showModal: true,
        type: 'wrap',
      })
      return
    }

    try {
      await signer.sendOneSided({
        amount: amount,
        address: tariColdWalletAddress,
        paymentId: paymentId,
      })
    } catch (error) {
      if (error instanceof SignerRefusedError) {
        // Universe rejected the request before sending, so nothing left the wallet.
        console.error('[ TAPPLET-BRIDGE ] send one sided refused: ', errorSummary(error))
        setBridgeError(i18next.getFixedT(null, 'main')('wrap_send_failed'))
        await removeStoredWrap(signer, paymentId)
        setLastOngoingBridgeTx({
          destinationAddress: ethAddress,
          tokenAmount: parsedAmount,
          amountAfterFee: parseWxtmTokenAmount(amountAfterFee),
          status: UserTransactionDTO.status.TIMEOUT,
          createdAt: new Date().toISOString(),
          paymentId,
          showModal: true,
          type: 'wrap',
        })
        return
      }
      // A timeout, false or resultError: Universe may still have sent it, so ask the user to check first
      console.error('[ TAPPLET-BRIDGE ] send one sided unconfirmed: ', errorSummary(error))
      setUnconfirmedError(i18next.getFixedT(null, 'main')('wrap_unconfirmed'), paymentId)
      const ongoing = useTariAccountStore.getState().ongoingBridgeTx
      if (ongoing) setLastOngoingBridgeTx({ ...ongoing, showModal: true })
      return
    }

    // get user txs to update history immediately after the tx starts
    await getUserBackendBridgeTxs()

    const baseNodeStatusAfter = await signer?.getBaseNodeStatus()
    const { success } = await confirmTokenSent.mutateAsync({
      paymentId,
      requestBody: {
        debug: stringifyProperties(baseNodeStatusAfter),
      },
    })
    if (!success) {
      console.error('[ TAPPLET-BRIDGE ] confirm token sent failed')
    }
  }

  // Throws when the params can't be fetched, for the caller to retry. Returns whether the params'
  // address matches the address pinned for the network; only then are wraps allowed, to the pinned one.
  const getBridgeTxParams = async (): Promise<boolean> => {
    // shortcut: the client type lacks unwrapTokenFeePercentageBps; drop the intersection once a client release has it.
    const params: GetWrapTokenParamsRespDTO & { unwrapTokenFeePercentageBps?: unknown } =
      await WrapTokenService.getWrapTokenParams()
    const { coldWalletAddress, wrapTokenFeePercentageBps, unwrapTokenFeePercentageBps: unwrapFeeBps } = params
    const pinned = TARI_COLD_WALLET_ADDRESSES[useAppStore.getState().network.toLowerCase()]
    const problem = !pinned ? 'unpinned' : isSameTariAddress(pinned, coldWalletAddress) ? undefined : 'mismatch'
    setDepositAddressUnverified('Tari', problem)
    setTariColdWalletAddress(problem ? '' : pinned)
    setWrapTokenFeePercentageBps(wrapTokenFeePercentageBps)
    // anything but a valid basis-point figure leaves the unwrap fee unknown
    setUnwrapTokenFeePercentageBps(
      typeof unwrapFeeBps === 'number' && Number.isInteger(unwrapFeeBps) && unwrapFeeBps >= 0 && unwrapFeeBps <= 10000
        ? unwrapFeeBps
        : undefined,
    )
    return !problem
  }

  return {
    bridgeToEthereum,
    getBridgeTxParams,
  }
}
