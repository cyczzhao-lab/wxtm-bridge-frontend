# Cold-wallet rotation

The tapplet only wraps to the deposit addresses pinned in `config/bridge-addresses.ts`. The backend's
`/wrap-token/params` (`coldWalletAddress`) and Ootle params (`coldAccountAddress`) must decode to the same
bytes, otherwise wrapping is blocked on that network and Universe is sent an `ERROR` message. A rotation
therefore goes in this order; switching the backend first blocks every wrap until the new tapplet is live.

## Tari (wXTM) cold wallet

1. Create the new cold wallet and read its base58 address from the wallet itself, not from the backend.
2. Release a tapplet with the new address in `TARI_COLD_WALLET_ADDRESSES` for the network. The PR (reviewed by
   the CODEOWNERS of that file) states how the address was verified against the live wallet.
3. Bump the tapplet pin in Tari Universe to that release and ship the Universe update.
4. Switch the backend's cold wallet. Until this step the new tapplet blocks wraps; after it, any old tapplet
   does. Keep the gap short.
5. Keep watching the old cold wallet for late deposits from wraps created before the switch.

## Ootle (wTARI) cold account

Same steps, with the bech32m Ootle account address in `OOTLE_COLD_ACCOUNT_ADDRESSES` for the Ootle network
(`mainnet`, `esmeralda`) and the backend's Ootle `coldAccountAddress`. A mismatch only blocks wTARI wraps;
unwraps keep working.
