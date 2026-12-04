'use client'
import React, { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { FormProvider, useForm, useWatch } from 'react-hook-form'
import { useQuery } from '@tanstack/react-query'
import { useConfig, useConnection } from 'wagmi'
import './i18initializer'

import { BridgeFormValues } from '@/components/bridge-input'
import { Header } from '@/components/header'
import { MainComponent } from '@/components/main'
import { MainModal } from '@/components/modals/main-modal'
import { TransactionDetailsModal } from '@/components/modals/transaction-details-modal'
import { SkipOnError } from '@/components/transactions/BridgeListItem'
import { useBridgeFees } from '@/hooks/use-bridge-fees'
import { useBridgeToEthereum } from '@/hooks/use-bridge-to-ethereum'

import { useBridgeTransaction } from '@/hooks/use-bridge-transaction'
import {
  clearOotleWrapToResume,
  restoreUnconfirmedBurn,
  setDetailedTx,
  setLastOngoingBridgeTx,
  useTariAccountStore,
} from '@/store/account'
import useAppStore from '@/store/app'
import { watchBurn } from '@/hooks/use-bridge-to-tari'
import { UserTransactionDTO } from '@tari-project/wxtm-bridge-backend-api'
import { isFailedTransaction } from '@/utils/transaction'
import { FooterText } from '@/components/main/footer-text'
import { setBridgeError, setUnwrapFailed, setUnwrapTxHash, useBridgeStore } from '@/store/bridge'
import { useFetchDailyLimit } from '@/hooks/use-fetch-daily-limit'
import { setIsModalOpen, setModalStep, useModalStore } from '@/store/modal'
import { useBridgeRoute } from '@/hooks/use-bridge-route'
import { useBridgeOotleToEvm } from '@/hooks/use-bridge-ootle-to-evm'
import { useOotleRegistryRefresh } from '@/hooks/use-ootle-registry-refresh'
import { errorSummary } from '@/utils/error-summary'

const REFETCH_LIMIT_INTERVAL = 30 * 1000 // 30 sec

export default function Home() {
  const modalStep = useModalStore((s) => s.modalStep)
  const isModalOpen = useModalStore((s) => s.isModalOpen)
  const detailedTx = useTariAccountStore((s) => s.detailedTx)
  const tariAccount = useTariAccountStore((s) => s.tariAccount)
  const ootleAccount = useTariAccountStore((s) => s.ootleAccount)
  const ootleWrapToResume = useTariAccountStore((s) => s.ootleWrapToResume)
  const ongoingBridgeTx = useTariAccountStore((s) => s.ongoingBridgeTx)
  const network = useAppStore((s) => s.network)
  const isUnwrappingFailed = useBridgeStore((s) => s.unwrapFailed)
  const unwrapSuccess = useBridgeStore((s) => s.unwrapSuccess)
  const bridgeError = useBridgeStore((s) => s.bridgeError)
  const { route } = useBridgeRoute()
  const { asset, isWrapping } = route
  const tariSideAddress = asset.tariNetwork === 'Ootle' ? ootleAccount?.address : tariAccount?.address

  const fetchDailyLimit = useFetchDailyLimit(asset)
  const { finishOotleWrap } = useBridgeOotleToEvm()
  useOotleRegistryRefresh()
  const { isConnected, address: ethAddress } = useConnection()
  const { getUserBackendBridgeTxs } = useBridgeTransaction()
  const { getBridgeTxParams } = useBridgeToEthereum()
  const methods = useForm<BridgeFormValues>({
    defaultValues: { amount: '' },
    mode: 'onChange',
  })
  const { control, resetField } = methods
  const amount = useWatch({ control, name: 'amount' })

  // micro units; undefined while unknown
  const [remainingDailyLimit, setRemainingDailyLimit] = useState<bigint | undefined>(undefined)

  // Prevent main modal from showing when transaction details modal is active
  const showModalDetailedTx = !!detailedTx
  const showModalOngoingTx = ongoingBridgeTx && ongoingBridgeTx.showModal
  // A rejected unwrap arrives as ERROR and ends the pending state like a timed-out wrap.
  const isFailed = isFailedTransaction(ongoingBridgeTx) || isUnwrappingFailed || bridgeError !== ''
  const isWrapSuccess = ongoingBridgeTx?.status === UserTransactionDTO.status.SUCCESS && bridgeError === ''

  const decimals = isWrapping ? asset.tariDecimals : asset.evmDecimals
  const feeBps = isWrapping ? asset.wrapFeeBps : asset.unwrapFeeBps
  const feesData = useBridgeFees(amount, decimals, feeBps, asset.highThreshold)

  const fetchUserTransactions = useCallback(async () => {
    if (tariAccount) {
      try {
        await getUserBackendBridgeTxs()
      } catch (error) {
        console.error('[ TAPPLET-BRIDGE ] Failed to get user transactions:', errorSummary(error))
      }
    }
  }, [getUserBackendBridgeTxs, tariAccount])

  const onNetworkChange = useEffectEvent(() => setRemainingDailyLimit(undefined))
  const onOotleAccountReady = useEffectEvent(() => fetchUserTransactions())
  const onAppConfigReady = useEffectEvent(() => fetchUserTransactions())

  // Needs the network (for the pinned address) and the backend URL, both set by the app config.
  // Retried with react-query's default backoff until the params load; wraps stay blocked until then.
  useQuery({
    queryKey: ['wrap-token-params', network],
    queryFn: getBridgeTxParams,
    enabled: network !== '',
    retry: true,
  })

  // The first history load, once the app config has set the backend URL and the Tari account is known.
  const tariAddress = tariAccount?.address
  useEffect(() => {
    if (network && tariAddress) onAppConfigReady()
  }, [network, tariAddress])

  useEffect(() => {
    // Poll every 5 min
    const intervalId = setInterval(fetchUserTransactions, 1000 * 60 * 5)
    return () => {
      clearInterval(intervalId)
    }
  }, [fetchUserTransactions])

  useEffect(() => {
    if (isModalOpen && modalStep === 0 && isConnected) {
      setIsModalOpen(false)
      setModalStep(1)
    } else if (
      !showModalDetailedTx &&
      showModalOngoingTx &&
      (unwrapSuccess || ongoingBridgeTx.type === 'wrap' || isFailedTransaction(ongoingBridgeTx))
    ) {
      setModalStep(2)
      setIsModalOpen(true)
    } else if (showModalDetailedTx && isModalOpen) {
      setIsModalOpen(false)
    }
  }, [isConnected, isModalOpen, modalStep, ongoingBridgeTx, showModalDetailedTx, showModalOngoingTx, unwrapSuccess])

  useEffect(() => {
    // the previous route's limit no longer applies
    // shortcut: same react-hooks 7.1 rule as above; reset during render when page.tsx is refactored
    // eslint-disable-next-line react-hooks/set-state-in-effect
    onNetworkChange()
    if (isWrapping) return
    let cancelled = false
    const refresh = async () => {
      const limit = await fetchDailyLimit()
      if (!cancelled) setRemainingDailyLimit(limit)
    }
    refresh()
    const interval = setInterval(refresh, REFETCH_LIMIT_INTERVAL)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [fetchDailyLimit, isWrapping])

  // A burn left unconfirmed before a reload blocks new bridges again, and its receipt is watched on.
  const wagmiConfig = useConfig()
  useEffect(() => {
    if (!ethAddress || !network) return
    const burn = restoreUnconfirmedBurn(ethAddress)
    if (burn?.type === 'unwrap' && burn.unconfirmedBurnChainId !== undefined) {
      const token = burn.ootleChainId !== undefined ? 'wTARI' : 'wXTM'
      watchBurn(wagmiConfig, ethAddress, burn.unconfirmedBurnChainId, burn.transactionHash as `0x${string}`, token)
    }
  }, [ethAddress, network, wagmiConfig])

  // The Ootle account loads after the first fetch; fetch again to include its transactions.
  const ootleAddress = ootleAccount?.address
  useEffect(() => {
    if (ootleAddress) onOotleAccountReady()
  }, [ootleAddress])

  // Finish an Ootle wrap whose deposit was sent before the last reload.
  useEffect(() => {
    if (!ootleWrapToResume || !ootleAccount) return
    clearOotleWrapToResume()
    finishOotleWrap(ootleWrapToResume).catch((error) =>
      console.error('[ TAPPLET-BRIDGE ] Failed to resume the Ootle wrap:', errorSummary(error)),
    )
  }, [finishOotleWrap, ootleAccount, ootleWrapToResume])

  const handleSetOngoingModalOpen = (open: boolean) => {
    setIsModalOpen(open)
    if (ongoingBridgeTx) setLastOngoingBridgeTx({ ...ongoingBridgeTx, showModal: false })
  }
  const handleCloseModal = () => {
    resetField('amount', { defaultValue: '' })
    setUnwrapFailed(false)
    setUnwrapTxHash('')
    setBridgeError('')
    handleSetOngoingModalOpen(false)
    setModalStep(1)
  }

  return (
    <main className="relative min-h-screen w-full flex flex-col pl-(--tu-padding-left) pr-8 items-center justify-center">
      <Header />
      <FormProvider {...methods}>
        <MainComponent remainingDailyLimit={remainingDailyLimit} />
        {isModalOpen && !showModalDetailedTx && (
          <MainModal
            success={isWrapSuccess}
            failed={isFailed}
            step={modalStep}
            amount={amount}
            ethereumAddress={ethAddress}
            tariWalletAddress={tariSideAddress}
            feesData={feesData}
            closeModalAction={handleCloseModal}
            type={ongoingBridgeTx?.type || 'wrap'}
          />
        )}
      </FormProvider>
      {detailedTx && (
        <SkipOnError onError={() => setDetailedTx(null)}>
          <TransactionDetailsModal transaction={detailedTx} closeModalAction={() => setDetailedTx(null)} />
        </SkipOnError>
      )}
      <FooterText />
    </main>
  )
}
