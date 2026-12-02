import { describe, expect, it } from 'vitest'
import { arbitrumSepolia, base, baseSepolia, mainnet, sepolia } from 'viem/chains'
import { getEvmChainsFor, isOnNetworkSide } from './evm-chains'

describe('isOnNetworkSide', () => {
  it('accepts only mainnet chains on Tari mainnet', () => {
    expect(isOnNetworkSide(mainnet.id, 'mainnet')).toBe(true)
    expect(isOnNetworkSide(base.id, 'mainnet')).toBe(true)
    expect(isOnNetworkSide(sepolia.id, 'mainnet')).toBe(false)
    expect(isOnNetworkSide(baseSepolia.id, 'mainnet')).toBe(false)
  })

  it('accepts only test chains on a Tari testnet', () => {
    expect(isOnNetworkSide(sepolia.id, 'esmeralda')).toBe(true)
    expect(isOnNetworkSide(baseSepolia.id, 'nextnet')).toBe(true)
    expect(isOnNetworkSide(mainnet.id, 'esmeralda')).toBe(false)
    expect(isOnNetworkSide(base.id, 'esmeralda')).toBe(false)
  })

  it('refuses everything while the network or the wallet chain is unknown', () => {
    expect(isOnNetworkSide(sepolia.id, '')).toBe(false)
    expect(isOnNetworkSide(mainnet.id, '')).toBe(false)
    expect(isOnNetworkSide(undefined, 'mainnet')).toBe(false)
    expect(isOnNetworkSide(999999, 'esmeralda')).toBe(false)
  })
})

describe('getEvmChainsFor', () => {
  it('splits the known chains along the mainnet/testnet line', () => {
    expect(new Set(getEvmChainsFor('esmeralda').map((c) => c.id))).toEqual(
      new Set([sepolia.id, baseSepolia.id, arbitrumSepolia.id]),
    )
    expect(getEvmChainsFor('mainnet').map((c) => c.id)).not.toContain(sepolia.id)
  })
})
