import React, { useCallback } from 'react'
import Image from 'next/image'
import { FailedModalProps } from './failed-modal.types'
import { ModalButton } from '@/components/modals/modal-button'

import useTariSigner from '@/store/signer'
import { useTranslation } from 'react-i18next'
import { useBridgeStore } from '@/store/bridge'
import { clearOotleWrapToResume, removeOngoingTransactionExceptBurn, useTariAccountStore } from '@/store/account'
import { useBridgeRoute } from '@/hooks/use-bridge-route'
import { keepOotleWrapCapability, removeStoredWrap } from '@/hooks/use-bridge-ootle-to-evm'
import { getTransactionLabels } from '@/utils/bridge-route'
import { buildEtherscanLink } from '@/utils/tariNetwork'
import { openExternalLink } from '@/utils/universe'
import { errorSummary } from '@/utils/error-summary'

export const FailedModal = ({
  closeModalAction,
  paymentId: paymentIdProp,
  fromHistory,
  asset,
  ootleChainId,
}: FailedModalProps) => {
  const signer = useTariSigner((s) => s.signer)
  const bridgeError = useBridgeStore((s) => s.bridgeError)
  const unconfirmedPaymentId = useBridgeStore((s) => s.unconfirmedPaymentId)
  const unwrapTxHash = useBridgeStore((s) => s.unwrapTxHash)
  const { route } = useBridgeRoute()
  const { isWrapping } = route
  const labels = getTransactionLabels(asset, ootleChainId, route.asset)
  const ongoingBridgeTx = useTariAccountStore((s) => s.ongoingBridgeTx)
  const { t } = useTranslation('main', { useSuspense: false })
  // A burn submitted but not confirmed yet keeps its pending record, which goes on tracking it.
  const burnPending =
    !fromHistory &&
    unwrapTxHash !== '' &&
    ongoingBridgeTx?.type === 'unwrap' &&
    ongoingBridgeTx.transactionHash === unwrapTxHash

  const handleOnClick = useCallback(async () => {
    closeModalAction()
    // A history entry is not the current bridge: its close must not clear the current one's state or TU record.
    if (fromHistory) return
    const failed = useTariAccountStore.getState().ongoingBridgeTx
    removeOngoingTransactionExceptBurn()
    // Only a wrap has a Universe record (with no record there is no paymentId to remove).
    if (failed?.type === 'unwrap') return
    // With a bridgeError, TU may hold a deposit that is not confirmed yet (Ootle or wXTM); keep it.
    // Otherwise remove TU's record only if it is still this transaction's.
    if (!bridgeError) await removeStoredWrap(signer, failed?.paymentId)
  }, [bridgeError, closeModalAction, fromHistory, signer])

  // Stop waiting for an unconfirmed deposit; the backend still credits it by its paymentId/payRef.
  const handleDismissUnconfirmed = useCallback(async () => {
    closeModalAction()
    removeOngoingTransactionExceptBurn()
    clearOotleWrapToResume()
    try {
      const stored = await signer?.getOngoingBridgeTx()
      if (stored && stored.paymentId === unconfirmedPaymentId) {
        // the deposit may still be credited; keep its history details
        if (stored.network === 'Ootle') keepOotleWrapCapability(stored)
        await signer?.removeOngoingBridgeTx()
      }
    } catch (error) {
      console.error('[ TAPPLET-BRIDGE ] Could not dismiss the unconfirmed deposit: ', errorSummary(error))
    }
  }, [closeModalAction, signer, unconfirmedPaymentId])

  return (
    <div className="w-full flex flex-col p-6">
      <div className="mt-2">
        {/* Top Section */}
        <div className="flex flex-col items-center justify-center">
          <div className="w-[49px] h-[49px] rounded-full overflow-hidden mr-1 relative">
            <Image src="/icons/timeout.png" fill sizes="49px" alt="Timeout" className="rounded-full object-cover" />
          </div>
          <div className="font-semibold text-lg mt-2">
            {t(burnPending ? 'unwrap_submitted' : 'something_went_wrong')}
          </div>
          <div className="font-normal text-xs mt-2 text-center px-3">
            {bridgeError ||
              (isWrapping
                ? t('wrap_failed_message', { tariToken: labels.tariToken })
                : t('unwrap_failed_message', { evmToken: labels.evmToken, chain: labels.chainName }))}
          </div>
        </div>

        {/* Section 1 */}
        <div className="flex flex-col my-4">
          {/* a burn's hash, also when its outcome arrives from the background watch whatever the form shows */}
          {!fromHistory && unwrapTxHash ? (
            <div className="font-medium">
              <div className="text-xs text-gray-500">{t('transaction_hash')}</div>
              <a
                onClick={(e) => openExternalLink(buildEtherscanLink(unwrapTxHash, route.asset.explorerUrl), e)}
                className="text-sm underline cursor-pointer break-all"
              >
                {unwrapTxHash}
              </a>
            </div>
          ) : isWrapping && (paymentIdProp || ongoingBridgeTx?.paymentId) ? (
            <div className="font-medium">
              <div className="text-xs text-gray-500">{t('transaction_id')}</div>
              <div className="text-sm">{paymentIdProp || ongoingBridgeTx?.paymentId}</div>
            </div>
          ) : (
            <div></div>
          )}

          <div className="py-[0.5px] w-full bg-gray-300 my-2"></div>
          <ModalButton label={t('close')} onClick={handleOnClick} disabled={false} />
          {!fromHistory && unconfirmedPaymentId !== '' && (
            <div className="mt-2">
              <ModalButton label={t('ootle_wrap_dismiss')} onClick={handleDismissUnconfirmed} disabled={false} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
