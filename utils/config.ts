import useAppStore from '@/store/app'
import { createConfig, createStorage, cookieStorage, fallback, http, Transport } from 'wagmi'
import { walletConnect } from 'wagmi/connectors'
import type { Chain } from 'viem'
import { getEvmChainsFor } from './evm-chains'
import { config } from '@/config'

// Backend-supplied RPC URLs: https only; dev builds may also use http (e.g. a local node).
export function isAllowedRpcUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    const isDevBuild = process.env.NODE_ENV === 'development' || config.UNIVERSE_DEV_BUILD
    return protocol === 'https:' || (isDevBuild && protocol === 'http:')
  } catch {
    return false
  }
}

export function getConfig(id?: string) {
  const { walletConnectProjectId, ethereumNodes, network } = useAppStore.getState()
  const projectId = id || walletConnectProjectId

  const urlsByChain = new Map(ethereumNodes.map((node) => [Number(node.chainId), node.urls]))

  // Prefer the backend-served public RPC nodes; fall back to viem's defaults
  // when the backend has no nodes for a chain (or the list could not be fetched).
  const transportFor = (chainId: number) => {
    const urls = urlsByChain.get(chainId)?.filter(isAllowedRpcUrl)
    return urls?.length ? fallback(urls.map((url) => http(url))) : http()
  }

  // A wallet on the other side of the mainnet/testnet line reads as an unconfigured chain.
  const chains = getEvmChainsFor(network) as [Chain, ...Chain[]]
  const transports: Record<number, Transport> = {}
  for (const chain of chains) {
    transports[chain.id] = transportFor(chain.id)
  }

  return createConfig({
    chains,
    transports,
    connectors: [
      walletConnect({
        projectId: projectId,
      }),
    ],
    storage: createStorage({
      storage: cookieStorage,
    }),
    ssr: true,
  })
}
