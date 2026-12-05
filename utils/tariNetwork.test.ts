import { beforeEach, describe, expect, it } from 'vitest'
import { getDeployments } from '@/contracts/deployments'
import useAppStore from '@/store/app'
import { sepolia } from 'viem/chains'
import { buildEtherscanLink } from './tariNetwork'

const VALID_TX_HASH = `0x${'ab'.repeat(32)}`

describe('buildEtherscanLink', () => {
  beforeEach(() => {
    useAppStore.setState({ isMainNet: false })
  })

  it('falls back to the network explorer base URL when explorerUrl is empty string', () => {
    expect(buildEtherscanLink(VALID_TX_HASH, '')).toBe(`https://sepolia.etherscan.io/tx/${VALID_TX_HASH}`)
  })

  it('strips trailing slashes from explorerUrl and rejects non-hex or path-traversal transaction hashes', () => {
    expect(buildEtherscanLink(VALID_TX_HASH, 'https://etherscan.io///')).toBe(`https://etherscan.io/tx/${VALID_TX_HASH}`)
    expect(buildEtherscanLink('../../evil', 'https://sepolia.etherscan.io')).toBe(
      `https://sepolia.etherscan.io/address/${getDeployments(sepolia.id).wXTM}`,
    )
    expect(buildEtherscanLink('0x1234', 'https://sepolia.etherscan.io')).toBe(
      `https://sepolia.etherscan.io/address/${getDeployments(sepolia.id).wXTM}`,
    )
  })
})
