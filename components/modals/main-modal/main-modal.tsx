'use client'

import React, { useCallback, useRef } from 'react'
import { useConnection } from 'wagmi'
import i18next from 'i18next'

import ConnectionModal from '@/components/modals/connection-modal/connection-modal'
import { InfoModal } from '@/components/modals/info-modal'
import { ReviewModal } from '@/components/modals/review-modal'
import { SuccessModal } from '@/components/modals/success-modal'
import { WrapModal } from '@/components/modals/wrap-modal'
import { FailedModal } from '../failed-modal'
import { MainModalProps } from './main-modal.types'

import {
  setBridgeError,
  setExceededDailyLimit,
  setUnconfirmedError,
  setUnwrapFailed,
  setUnwrapSuccess,
  useBridgeStore,
} from '@/store/bridge'
import { useBridgeTransaction } from '@/hooks/use-bridge-transaction'
import { useBridgeToEthereum } from '@/hooks/use-bridge-to-ethereum'
import { useBridgeOotleToEvm } from '@/hooks/use-bridge-ootle-to-evm'
import { useBridgeToTari } from '@/hooks/use-bridge-to-tari'
import { useBridgeRoute } from '@/hooks/use-bridge-route'
import { removeOngoingTransactionExceptBurn, useTariAccountStore } from '@/store/account'
import useTariSigner from '@/store/signer'
import { getTransactionAsset } from '@/utils/bridge-route'
import { setIsModalOpen, setModalStep } from '@/store/modal'
import { errorSummary } from '@/utils/error-summary'
import { isWrapDailyLimitError, isWrapPausedError } from '@/utils/wrap-errors'

export const MainModal = ({
  success,
  failed,
  step,
  amount,
  tariWalletAddress,
  ethereumAddress,
  feesData,
  closeModalAction,
  type,
}: MainModalProps) => {
  const modalRef = useRef<HTMLDivElement>(null)
  const { address: ethAddress, isConnected } = useConnection()
  const { route, assets } = useBridgeRoute()
  const { asset } = route
  const ongoingBridgeTx = useTariAccountStore((s) => s.ongoingBridgeTx)
  const ongoingAsset = ongoingBridgeTx ? getTransactionAsset(ongoingBridgeTx.ootleChainId, assets) : undefined

  const { getUserBackendBridgeTxs } = useBridgeTransaction()
  const { bridgeToEthereum } = useBridgeToEthereum()
  const { bridgeOotleToEvm } = useBridgeOotleToEvm()

  const { bridgeToTari } = useBridgeToTari(ethAddress || '0x', asset)

  const handleBridgeToEthereum = useCallback(() => {
    const t = i18next.getFixedT(null, 'main')
    if (!amount || !ethAddress || !tariWalletAddress) {
      setBridgeError(t('wrap_failed_message', { tariToken: asset.tariToken }))
      return
    }

    const previousOngoingId = useTariAccountStore.getState().ongoingBridgeTx?.paymentId ?? ''

    const bridge =
      asset.kind === 'ootle'
        ? bridgeOotleToEvm({ amount, evmAddress: ethAddress, amountAfterFee: feesData.amountAfterFee, asset })
        : bridgeToEthereum({
            amount,
            ethAddress: ethAddress,
            amountAfterFee: feesData.amountAfterFee,
          })

    bridge
      .then(async () => {
        setExceededDailyLimit(false)
        try {
          await getUserBackendBridgeTxs()
        } catch (err) {
          console.error('[ TAPPLET-BRIDGE ] Failed to refresh transactions after wrap:', errorSummary(err))
        }
      })
      .catch(async (e) => {
        if (isWrapDailyLimitError(e)) {
          console.warn('[ TAPPLET-BRIDGE ] Bridge operation failed:', errorSummary(e))
          setExceededDailyLimit(true)
          setIsModalOpen(false)
        } else if (isWrapPausedError(e)) {
          setExceededDailyLimit(false)
          setBridgeError(t('bridge_paused'))
        } else {
          console.error('[ TAPPLET-BRIDGE ] Bridge operation failed:', errorSummary(e))
          setExceededDailyLimit(false)
          if (useBridgeStore.getState().bridgeError) return
          const current = useTariAccountStore.getState().ongoingBridgeTx
          const createdNewWrap =
            current?.type === 'wrap' && !!current.paymentId && current.paymentId !== previousOngoingId
          if (!createdNewWrap) {
            setBridgeError(t('wrap_failed_message', { tariToken: asset.tariToken }))
            return
          }
          try {
            const stored = await useTariSigner.getState().signer?.getOngoingBridgeTx()
            if (stored?.paymentId === current.paymentId) {
              setUnconfirmedError(t('wrap_unconfirmed'), current.paymentId)
            } else {
              removeOngoingTransactionExceptBurn()
              setBridgeError(t('wrap_failed_message', { tariToken: asset.tariToken }))
            }
          } catch {
            setUnconfirmedError(t('wrap_unconfirmed'), current.paymentId)
          }
        }
      })
  }, [
    amount,
    asset,
    bridgeOotleToEvm,
    bridgeToEthereum,
    ethAddress,
    feesData.amountAfterFee,
    getUserBackendBridgeTxs,
    tariWalletAddress,
  ])

  const handleBridgeToTari = async () => {
    if (!amount || !ethAddress || !tariWalletAddress) {
      setBridgeError(i18next.getFixedT(null, 'main')('unwrap_not_started'))
      return
    }
    console.debug(`[ TAPPLET-BRIDGE ] Initiating transaction...`)
    setModalStep(3)
    // left over from an earlier unwrap, it would open the pending modal as soon as this burn is recorded
    setUnwrapSuccess(false)
    // true only once the burn is mined
    if (await bridgeToTari(amount, ethAddress, tariWalletAddress)) {
      console.debug(`[ TAPPLET-BRIDGE ] Unwrap transaction success!`)
      setUnwrapFailed(false)
      setModalStep(2)
      setUnwrapSuccess(true)
    } else if (useBridgeStore.getState().exceededDailyLimit) {
      // as for wraps: close the modal and let the daily-limit banner explain
      setIsModalOpen(false)
    } else {
      setUnwrapFailed(true)
    }
  }

  if (step === 0 && isConnected) return null

  const renderModal = () => {
    if (success)
      return (
        <SuccessModal
          closeModalAction={closeModalAction}
          amount={amount}
          tariWalletAddress={tariWalletAddress}
          ethereumAddress={ethereumAddress}
          type={type}
          asset={ongoingAsset}
          ootleChainId={ongoingBridgeTx?.ootleChainId}
        />
      )

    if (failed)
      return (
        <FailedModal
          closeModalAction={closeModalAction}
          paymentId={undefined}
          asset={ongoingAsset}
          ootleChainId={ongoingBridgeTx?.ootleChainId}
        />
      )

    if (!isConnected && step === 0) return <ConnectionModal closeModalAction={closeModalAction} />
    if (step === 1)
      return (
        <ReviewModal
          amount={amount}
          closeModalAction={closeModalAction}
          ethereumAddress={ethereumAddress}
          tariWalletAddress={tariWalletAddress}
          handleBridgeToEthereum={handleBridgeToEthereum}
          handleBridgeToTari={handleBridgeToTari}
          feesData={feesData}
        />
      )
    if (step === 2)
      return (
        <WrapModal
          closeModalAction={closeModalAction}
          tariWalletAddress={tariWalletAddress}
          ethereumAddress={ethereumAddress}
          feesData={feesData}
          type={type}
          asset={ongoingAsset}
          ootleChainId={ongoingBridgeTx?.ootleChainId}
        />
      )
    if (step === 3) return <InfoModal />
    return null
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <section
        ref={modalRef}
        className="w-full max-w-md mx-4 bg-[#E0DFDE] shadow-[0px_4px_74px_0px_rgba(0,0,0,0.15)] backdrop-blur-[54px] rounded-3xl overflow-hidden flex flex-col justify-center items-center"
        onClick={(e) => e.stopPropagation()}
      >
        {renderModal()}
      </section>
    </div>
  )
}
