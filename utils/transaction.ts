import { BridgeFees } from '@/hooks/use-bridge-fees'
import { BridgeInfo } from '@/hooks/use-bridge-info'
import { OngoingUserTransaction } from '@/types/tapplet'
import { UserTransactionDTO, UserUnwrappedTransactionDTO } from '@tari-project/wxtm-bridge-backend-api'
import { formatTokenAmount, parseBaseUnits } from './parse-wxtm-token-amount'
import i18n from 'i18next'

// A finished-but-failed bridge: a wrap that timed out, or an unwrap that failed (ERROR) or whose burn
// cannot be paid as recorded (REJECTED).
export function isFailedTransaction(tx: Pick<OngoingUserTransaction, 'type' | 'status'> | undefined): boolean {
  if (!tx) return false
  return tx.type === 'wrap'
    ? tx.status === UserTransactionDTO.status.TIMEOUT
    : tx.status === UserUnwrappedTransactionDTO.status.ERROR ||
        tx.status === UserUnwrappedTransactionDTO.status.REJECTED
}

export function getTransactionAmount(tx: OngoingUserTransaction): {
  amount: string
  amountAfterFee: string
  decimals: number
} {
  if (tx.type === 'wrap') {
    return {
      amount: tx.tokenAmount,
      amountAfterFee: tx.amountAfterFee,
      decimals: 6,
    }
  } else {
    return {
      amount: tx.amount,
      amountAfterFee: tx.amountAfterFee,
      decimals: 18,
    }
  }
}

export function getWrapModalTitle(
  bridgeInfo: BridgeInfo,
  feeData: BridgeFees,
  tx?: OngoingUserTransaction,
  language?: string,
  type?: 'wrap' | 'unwrap',
): { title: string; subtext: string } {
  const t = i18n.getFixedT(language || null, 'main')

  if (!tx)
    return {
      title: t('unknown_transaction_status'),
      subtext: ``,
    }

  const { amount: tokenAmount, decimals, amountAfterFee } = getTransactionAmount(tx)
  const amountWithFee = formatTokenAmount(parseBaseUnits(amountAfterFee), decimals)

  const amount = formatTokenAmount(parseBaseUnits(tokenAmount), decimals)

  const bridgingTime = feeData.isOverHighBridgeThreshold ? '24-72h' : '12h'
  const fromToken = bridgeInfo.fromToken

  switch (tx.status) {
    case UserTransactionDTO.status.PENDING:
      return {
        title: t('pending_title', {
          action: type === 'wrap' ? t('wrapping') : t('unwrapping'),
          amount,
          fromToken,
        }),
        // an unwrap recorded while the fee was unknown has no amountAfterFee
        subtext: t(amountAfterFee ? 'pending_subtext' : 'pending_subtext_fee_unknown', {
          amount: amountWithFee,
          toToken: bridgeInfo.toToken,
          bridgingTime,
          direction: type === 'wrap' ? t('from') : t('to'),
        }),
      }
    // Held for review by the bridge operators; shown as still processing.
    case UserTransactionDTO.status.ON_HOLD:
    case UserTransactionDTO.status.PROCESSING:
      return {
        title: t('processing_title'),
        subtext: t('processing_subtext', {
          action: type === 'wrap' ? t('wrapped') : t('unwrapped'),
        }),
      }
    case UserTransactionDTO.status.SUCCESS:
      return {
        title: t('success_title', {
          action: type === 'wrap' ? t('wrapped') : t('unwrapped'),
          amount,
          fromToken,
        }),
        subtext: t('success_subtext'),
      }
    case UserTransactionDTO.status.TIMEOUT:
      return {
        title: t('timeout_title'),
        subtext: t('timeout_subtext'),
      }
    case UserTransactionDTO.status.TOKENS_RECEIVED:
      return {
        title: t('tokens_received_title', { fromToken }),
        subtext: t('tokens_received_subtext', { fromToken }),
      }
    default:
      return {
        title: t('unknown_transaction_status'),
        subtext: ``,
      }
  }
}

export const createdAtTime = (tx: { createdAt: string }) => {
  const time = new Date(tx.createdAt).getTime()
  return isNaN(time) ? -Infinity : time
}

// Newest first; a missing or malformed createdAt sorts last instead of breaking the order.
export const byNewestCreatedAt = (a: { createdAt: string }, b: { createdAt: string }) =>
  createdAtTime(b) - createdAtTime(a) || 0
