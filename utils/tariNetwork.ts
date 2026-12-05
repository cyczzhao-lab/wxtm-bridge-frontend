import useAppStore from '@/store/app'
import { getDeployments } from '@/contracts/deployments'
import { mainnet, sepolia } from 'viem/chains'
import { getExplorerUrl } from './bridge-route'

const EVM_TX_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/

// wXTM listings carry no chainId, so the explorer follows the Universe network.
function getWxtmChainId(): number {
  return useAppStore.getState().isMainNet ? mainnet.id : sepolia.id
}

export function isValidEvmTxHash(hash: string | undefined): hash is `0x${string}` {
  return typeof hash === 'string' && EVM_TX_HASH_REGEX.test(hash)
}

export function getEtherscanBaseUrl(): string {
  return getExplorerUrl(getWxtmChainId())
}

export function buildEtherscanLink(transactionHash?: string, explorerUrl?: string): string {
  const base = (explorerUrl || getEtherscanBaseUrl()).replace(/\/+$/, '')
  if (isValidEvmTxHash(transactionHash)) {
    return `${base}/tx/${transactionHash}`
  }

  return `${base}/address/${getDeployments(getWxtmChainId()).wXTM}`
}
