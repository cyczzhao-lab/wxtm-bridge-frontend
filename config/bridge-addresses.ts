import { baseSepolia, mainnet, sepolia } from 'viem/chains'

// Reviewed constants (CODEOWNERS): where wraps send funds and which token domains unwraps sign for.
// The backend's params must match these; changing one needs a tapplet release (docs/cold-wallet-rotation.md).

// Bridge cold-wallet Tari address (base58) per Universe network name. An empty value blocks wXTM wraps
// on that network.
// TODO(owner): fill in each network in use. Verify every value against the live cold wallet (its own
// wallet's address view, not the backend's params) and state in the PR how each one was checked.
export const TARI_COLD_WALLET_ADDRESSES: Record<string, string> = {
  mainnet: '',
  nextnet: '',
  esmeralda: '',
}

// Bridge Ootle cold-account address (bech32m) per Ootle network. An empty value blocks wTARI wraps there.
// TODO(owner): fill in, verified against the live cold account the same way.
export const OOTLE_COLD_ACCOUNT_ADDRESSES: Record<string, string> = {
  mainnet: '',
  esmeralda: '',
}

// EIP-712 domain name/version of each token per chain id. Read on-chain via eip712Domain() on 2026-12-02
// (the live tokens were upgraded since deploy, so the deploy scripts' values are stale). A chain without an
// entry refuses to sign unwraps. Base Sepolia wXTM reports an empty name and version on-chain.
export const EIP712_DOMAINS: Record<'wxtm' | 'ootle', Record<number, { name: string; version: string }>> = {
  wxtm: {
    [mainnet.id]: { name: 'wXTM', version: '2' },
    [sepolia.id]: { name: 'wXTM', version: '7' },
    [baseSepolia.id]: { name: '', version: '' },
  },
  ootle: {
    [baseSepolia.id]: { name: 'wTARI', version: '1' },
  },
}
