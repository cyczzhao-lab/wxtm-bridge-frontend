import {
  OotleTokensUnwrappedService,
  OotleUserUnwrapTransactionDTO,
  OotleUserWrapTransactionDTO,
  OotleWrapDetailsDTO,
  OotleWrapTokenService,
  TokensUnwrappedService,
  UserTransactionDTO,
  UserUnwrappedTransactionDTO,
  WrapTokenService,
} from '@tari-project/wxtm-bridge-backend-api'
import { useConnection } from 'wagmi'

import { OngoingUserTransaction } from '@/types/tapplet'
import { isSameTransaction, keyedByReference } from '@/utils/ootle-wrap-reference'
import { loadOotleWrapCapabilities } from '@/utils/ootle-wrap-capabilities'
import { errorSummary } from '@/utils/error-summary'
import { byNewestCreatedAt, createdAtTime } from '@/utils/transaction'
import useAppStore from '@/store/app'
import { BackendBridgeTransaction, BackendUnwrapTransaction, CombinedBridgeTransaction } from '@/types/transactions'
import {
  confirmLocalBurn,
  getBackendBridgeTxsFromTU,
  forgetUnconfirmedBurn,
  isUnconfirmedBurn,
  removeOngoingTransactionExceptBurn,
  setBackendBridgeTxs,
  setBackendUnwrapTxs,
  setCombinedBridgeTxs,
  setLastOngoingBridgeTx,
  useTariAccountStore,
} from '@/store/account'

const PAGE_LIMIT = 100
// Stops a misbehaving backend from keeping this loop going.
const MAX_PAGES = 50

export async function fetchAllPages<T>(
  fetchPage: (limit: number, offset: number) => Promise<{ transactions: T[]; total: number }>,
): Promise<T[]> {
  const all: T[] = []
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await fetchPage(PAGE_LIMIT, all.length)
    all.push(...page.transactions)
    const total = Number(page.total)
    if (page.transactions.length === 0 || !Number.isFinite(total) || all.length >= total) break
  }
  return all
}

// Listings carry a display reference instead of the paymentId; it stands in as the key.
// The public Ootle wrap listing has no amounts, destination or transaction hash; those come only from the
// clientToken-gated lookup. Without them the row is marked detailsHidden and shows chain, time and
// status only (the amount fields are placeholders that must not be displayed).
export function fromOotleWrap(
  tx: OotleUserWrapTransactionDTO,
  details?: OotleWrapDetailsDTO,
): BackendBridgeTransaction {
  const base = {
    paymentId: tx.reference,
    createdAt: tx.createdAt,
    // Same status strings as the wXTM listing.
    status: tx.status as string as UserTransactionDTO.status,
    ootleChainId: tx.toChainId,
  }
  if (!details) {
    return {
      ...base,
      tokenAmount: '0',
      amountAfterFee: '0',
      feeAmount: '0',
      destinationAddress: '',
      detailsHidden: true,
    }
  }
  return {
    ...base,
    tokenAmount: details.tokenAmount,
    amountAfterFee: details.amountAfterFee,
    feeAmount: details.feeAmount,
    transactionHash: details.transactionHash,
    destinationAddress: details.destinationAddress,
  }
}

// Details for this account's wraps whose clientToken we still hold, keyed by reference. The tokens
// travel only in the lookup's request body; failures are logged without the request.
async function lookupOotleWrapDetails(ootleAddress: string): Promise<Map<string, OotleWrapDetailsDTO>> {
  const wraps = loadOotleWrapCapabilities(useAppStore.getState().network, ootleAddress)
  const byReference = new Map<string, OotleWrapDetailsDTO>()
  if (!wraps.length) return byReference
  try {
    const { transactions } = await OotleWrapTokenService.lookupOotleWraps({ wraps })
    for (const details of transactions) byReference.set(details.reference, details)
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] Ootle wrap details lookup failed: ', errorSummary(error))
  }
  return byReference
}

function fromOotleUnwrap(tx: OotleUserUnwrapTransactionDTO): BackendUnwrapTransaction {
  return {
    paymentId: keyedByReference(tx).paymentId,
    amount: tx.amount,
    amountAfterFee: tx.amountAfterFee,
    feeAmount: tx.feeAmount,
    createdAt: tx.createdAt,
    transactionHash: tx.transactionHash,
    blockTimestamp: tx.blockTimestamp,
    destinationAddress: tx.destinationAddress,
    status: tx.status as string as UserUnwrappedTransactionDTO.status,
    ootleChainId: tx.chainId,
  }
}

const ootleUnwrapsOf = (address: string) =>
  fetchAllPages((limit, offset) => OotleTokensUnwrappedService.getOotleUserUnwrapTransactions(address, limit, offset))

// A burn rejected for its target has no Ootle address to be listed under, so the backend lists it
// under the EVM address that burned it. Fetched on its own, so a failure here loses nothing else.
async function rejectedBurnsOf(burnerAddress: string | undefined): Promise<BackendUnwrapTransaction[]> {
  if (!burnerAddress) return []
  try {
    return (await ootleUnwrapsOf(burnerAddress)).map(fromOotleUnwrap)
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] failed to get rejected Ootle burns:', errorSummary(error))
    return []
  }
}

export async function getOotleTransactions(
  ootleAddress: string | undefined,
  // The connected EVM wallet, whatever the Ootle account.
  burnerAddress?: string,
): Promise<{ wraps: BackendBridgeTransaction[]; unwraps: BackendUnwrapTransaction[] }> {
  const rejected = await rejectedBurnsOf(burnerAddress)
  if (!ootleAddress) return { wraps: [], unwraps: rejected }
  try {
    const wraps = await fetchAllPages((limit, offset) =>
      OotleWrapTokenService.getOotleUserWrapTransactions(ootleAddress, limit, offset),
    )
    const unwraps = await ootleUnwrapsOf(ootleAddress)
    const details = await lookupOotleWrapDetails(ootleAddress)
    return {
      wraps: wraps.map((tx) => fromOotleWrap(tx, details.get(tx.reference))),
      unwraps: [...unwraps.map(fromOotleUnwrap), ...rejected],
    }
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] failed to get Ootle transactions:', errorSummary(error))
    return { wraps: [], unwraps: rejected }
  }
}

export const useBridgeTransaction = () => {
  const tariAccount = useTariAccountStore((s) => s.tariAccount)
  const ootleAccount = useTariAccountStore((s) => s.ootleAccount)
  const { address: evmAddress } = useConnection()

  /**
   * Fetch user bridge transactions and update the store's ongoing transaction state.
   * Returns the updated ongoing transaction or null if none.
   */
  const getUserBackendBridgeTxs = async (getFromTU = false): Promise<OngoingUserTransaction | null> => {
    const walletAddress = tariAccount?.address
    const ootleAddress = ootleAccount?.address
    if (getFromTU ? !walletAddress : !walletAddress && !ootleAddress && !evmAddress) return null

    console.debug(`[ TAPPLET-BRIDGE ] get txs from ${getFromTU ? 'TU' : 'backend'}`)

    let wrapTransactions: BackendBridgeTransaction[]
    let unwrapTransactions: BackendUnwrapTransaction[] = []
    let combinedTransactions: CombinedBridgeTransaction[]

    if (getFromTU) {
      /** @TODO We would need to add getter for unwraps in TU and add those in below combinedTransactions */
      wrapTransactions = await getBackendBridgeTxsFromTU()
      combinedTransactions = wrapTransactions.map((tx) => ({
        ...tx,
        type: 'wrap' as const,
      }))
    } else {
      // The first page without paging parameters: a backend from before paging refuses them, and
      // answers with every row and no total, which ends the paging.
      const wraps = walletAddress
        ? await fetchAllPages((limit, offset) =>
            offset
              ? WrapTokenService.getUserTransactions(walletAddress, limit, offset)
              : WrapTokenService.getUserTransactions(walletAddress),
          )
        : []
      const unwraps = walletAddress
        ? await fetchAllPages((limit, offset) =>
            TokensUnwrappedService.getUserTransactions(walletAddress, limit, offset),
          )
        : []
      const ootle = await getOotleTransactions(ootleAddress, evmAddress)

      wrapTransactions = [...wraps.map(keyedByReference), ...ootle.wraps]
      unwrapTransactions = [...unwraps.map(keyedByReference), ...ootle.unwraps]

      setBackendBridgeTxs(wrapTransactions)
      setBackendUnwrapTxs(unwrapTransactions)
      setCombinedBridgeTxs(wrapTransactions, unwrapTransactions)

      combinedTransactions = [
        ...wrapTransactions.map((tx) => ({ ...tx, type: 'wrap' as const })),
        ...unwrapTransactions.map((tx) => ({ ...tx, type: 'unwrap' as const })),
      ]

      combinedTransactions.sort(byNewestCreatedAt)
    }

    if (Array.isArray(combinedTransactions) && combinedTransactions.length > 0) {
      const { ongoingBridgeTx: localTx } = useTariAccountStore.getState()
      // An Ootle wrap without details can't fill a modal; it is used only to update a local record.
      const candidates = combinedTransactions.filter(
        (tx) => !(tx.type === 'wrap' && tx.detailsHidden) || isSameTransaction(tx, localTx?.paymentId),
      )
      // A pending transaction (checking both wrap and unwrap statuses)
      const isPendingRow = (tx: CombinedBridgeTransaction | OngoingUserTransaction) => {
        if (tx.type === 'wrap') {
          return (
            tx.status === UserTransactionDTO.status.PENDING ||
            tx.status === UserTransactionDTO.status.PROCESSING ||
            tx.status === UserTransactionDTO.status.TOKENS_RECEIVED ||
            tx.status === UserTransactionDTO.status.ON_HOLD
          )
        } else {
          return (
            tx.status === UserUnwrappedTransactionDTO.status.PENDING ||
            tx.status === UserUnwrappedTransactionDTO.status.PROCESSING ||
            tx.status === UserUnwrappedTransactionDTO.status.ON_HOLD
          )
        }
      }
      // Read at call time: callers run this right after changing the ongoing tx.
      const { ongoingBridgeTx, heldBurn, lastOngoingPaymentIdFromTU } = useTariAccountStore.getState()
      const heldBurnPromotable = isUnconfirmedBurn(heldBurn) && (!ongoingBridgeTx || !isPendingRow(ongoingBridgeTx))
      // While a burn submitted here is unconfirmed, only its own row may take its record's place.
      const burnUnconfirmed = isUnconfirmedBurn(ongoingBridgeTx) || heldBurnPromotable
      // The listing has only the reference; prefer the real paymentId a row was matched by, which the
      // stored record in Universe is removed by (after a restart only lastOngoingPaymentIdFromTU has it).
      const realPaymentId = (row: CombinedBridgeTransaction) =>
        [ongoingBridgeTx?.paymentId, lastOngoingPaymentIdFromTU].find(
          (id) => id !== row.paymentId && isSameTransaction(row, id),
        ) ?? row.paymentId

      // A burn submitted here has no paymentId ('') until a listing row takes its place, and one
      // rejected for its target is never pending: it is recognised by its burn transaction hash.
      const matchesBurn = (burn: OngoingUserTransaction | undefined, tx: CombinedBridgeTransaction) =>
        tx.type === 'unwrap' &&
        burn?.type === 'unwrap' &&
        !!burn.transactionHash &&
        tx.transactionHash?.toLowerCase() === burn.transactionHash.toLowerCase()
      const isLocalBurn = (tx: CombinedBridgeTransaction) =>
        matchesBurn(ongoingBridgeTx, tx) || (heldBurnPromotable && matchesBurn(heldBurn, tx))

      // Listed by the backend: its row tracks the burn from now on, so the saved copy (and any held record) goes.
      if (ongoingBridgeTx?.type === 'unwrap' && candidates.some((tx) => matchesBurn(ongoingBridgeTx, tx))) {
        forgetUnconfirmedBurn(ongoingBridgeTx.transactionHash)
      }
      if (heldBurn?.type === 'unwrap' && candidates.some((tx) => matchesBurn(heldBurn, tx))) {
        confirmLocalBurn(heldBurn.transactionHash)
      }

      const ongoing = candidates.find((tx) => isPendingRow(tx) && isLocalBurn(tx)) ?? candidates.find(isPendingRow)
      // The burn's own row already finished: it takes the completion path below, even with another row pending.
      const burnFinished = burnUnconfirmed && candidates.some((tx) => isLocalBurn(tx) && !isPendingRow(tx))
      if (ongoing && burnUnconfirmed && !burnFinished && !isLocalBurn(ongoing)) return ongoingBridgeTx ?? null
      if (ongoing && !burnFinished) {
        // A wrap row is keyed by its reference; keep the local record (real paymentId, failed state).
        if (
          ongoing.type === 'wrap' &&
          ongoingBridgeTx?.type === 'wrap' &&
          isSameTransaction(ongoing, ongoingBridgeTx.paymentId)
        ) {
          if (
            ongoingBridgeTx.status !== UserTransactionDTO.status.TIMEOUT &&
            ongoingBridgeTx.status !== ongoing.status
          ) {
            setLastOngoingBridgeTx({ ...ongoingBridgeTx, status: ongoing.status } as OngoingUserTransaction)
          }
          return useTariAccountStore.getState().ongoingBridgeTx ?? null
        }
        const ongoingTransaction: OngoingUserTransaction = { ...ongoing, paymentId: realPaymentId(ongoing) }
        // the burn's own row replaces its record whatever its createdAt (clock skew)
        if (
          isLocalBurn(ongoing) ||
          ((ongoingTransaction.paymentId !== ongoingBridgeTx?.paymentId ||
            ongoingTransaction.status !== ongoingBridgeTx?.status) &&
            (!ongoingBridgeTx || createdAtTime(ongoing) > createdAtTime(ongoingBridgeTx)))
        ) {
          setLastOngoingBridgeTx(ongoingTransaction)
        }
        return ongoingTransaction
      }

      // If no pending tx found, but previously had one, check if it succeeded/failed
      // check also with the paymentId from the TU to display modal after the bridge relaunch
      const ongoingCompleted = candidates.find((tx) => {
        const hasValidPaymentId = burnUnconfirmed
          ? isLocalBurn(tx)
          : isSameTransaction(tx, ongoingBridgeTx?.paymentId) ||
            isSameTransaction(tx, lastOngoingPaymentIdFromTU) ||
            isLocalBurn(tx)

        if (tx.type === 'wrap') {
          return (
            hasValidPaymentId &&
            (tx.status === UserTransactionDTO.status.SUCCESS || tx.status === UserTransactionDTO.status.TIMEOUT)
          )
        } else {
          return (
            hasValidPaymentId &&
            (tx.status === UserUnwrappedTransactionDTO.status.SUCCESS ||
              tx.status === UserUnwrappedTransactionDTO.status.ERROR ||
              tx.status === UserUnwrappedTransactionDTO.status.REJECTED)
          )
        }
      })

      if (ongoingCompleted) {
        // A row without details only contributes its status to the local record's amounts and destination.
        const ongoingTransaction: OngoingUserTransaction =
          ongoingCompleted.type === 'wrap' && ongoingCompleted.detailsHidden && localTx?.type === 'wrap'
            ? { ...localTx, status: ongoingCompleted.status, showModal: true }
            : { ...ongoingCompleted, paymentId: realPaymentId(ongoingCompleted), showModal: true }
        setLastOngoingBridgeTx(ongoingTransaction)
        return ongoingTransaction
      }
    } else {
      // No transactions found, clear any pending transaction, except a burn the backend has not indexed yet
      removeOngoingTransactionExceptBurn()
    }

    return null
  }

  return {
    getUserBackendBridgeTxs,
  }
}
