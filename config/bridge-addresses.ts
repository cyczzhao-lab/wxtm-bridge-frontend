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

// EIP-712 domain name/version of each token (wxtm-bridge-contracts: deploy/wxtm/0_wXTM.ts initializes wXTM
// with symbol 'wXTM', version '1'; tasks/wtari.ts checks wTARI's domain is 'wTARI' '1').
export const EIP712_DOMAINS = {
  wxtm: { name: 'wXTM', version: '1' },
  ootle: { name: 'wTARI', version: '1' },
} as const
