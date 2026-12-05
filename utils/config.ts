import useAppStore from '@/store/app'
import { createConfig, createStorage, cookieStorage, fallback, http, Transport } from 'wagmi'
import { walletConnect } from 'wagmi/connectors'
import type { Chain } from 'viem'
import { getEvmChainsFor } from './evm-chains'
import { config } from '@/config'

// Backend-supplied RPC URLs: https only; dev builds may also use loopback http (e.g. a local node).
export function isAllowedRpcUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.username !== '' || url.password !== '') return false
    if (url.protocol === 'https:') return true
    if (url.protocol !== 'http:') return false
    if (process.env.NODE_ENV === 'development') {
      return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
    }
    return config.UNIVERSE_DEV_BUILD && url.hostname === 'localhost'
  } catch {
    return false
  }
}

export function getConfig(id?: string) {
  const { walletConnectProjectId, ethereumNodes, network } = useAppStore.getState()
  const projectId = id || walletConnectProjectId

  const urlsByChain = new Map<number, string[]>()
  for (const node of ethereumNodes) {
    const chainId = Number(node.chainId)
    if (!Number.isInteger(chainId) || !Array.isArray(node.urls)) continue
    const existing = urlsByChain.get(chainId) ?? []
    for (const url of node.urls) {
      if (isAllowedRpcUrl(url) && !existing.includes(url)) {
        existing.push(url)
      }
    }
    if (existing.length > 0) {
      urlsByChain.set(chainId, existing)
    }
  }

  // Prefer the backend-served public RPC nodes; fall back to viem's defaults
  // when the backend has no nodes for a chain (or the list could not be fetched).
  const transportFor = (chainId: number) => {
    const urls = urlsByChain.get(chainId)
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
