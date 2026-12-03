# The Tari Bridge

## 🌉 What is the Tari Bridge? 
The Tari Bridge allows you to wrap your XTM from the Tari network into wXTM (Wrapped XTM) on Ethereum. It’s a one-way bridge currently available only inside the Tari Universe desktop app.

## 📖 User Guide & FAQ
If you want to learn more and get to know the Tari Bridge better, please **[visit our FAQ & User Guide website](https://tarilabs.notion.site/Tari-Universe-Bridge-x-User-Guide-FAQs-2014e6c995c38094b4e4e98a1a3e8ec1)**.

## Environment
See `.env.example`. `NEXT_PUBLIC_ALLOW_UNIVERSE_DEV_ORIGIN=true` lets a Tari Universe dev build (`pnpm tauri dev`, origin `http://localhost:1420`) frame the bridge; it is read at build time and must not be set for release builds.

## Content Security Policy

`npm run build` ends with `scripts/csp-meta.mjs`, which adds a CSP `<meta>` to every page in `out/`, with the hashes of that build's inline Next scripts. Universe serves the bundle from `http://127.0.0.1:<port>`, so there is no server to send CSP headers, and a meta tag cannot set `frame-ancestors`; the parent-origin check is the framing control there.

If the bundle is ever hosted on the web, serve it with `Content-Security-Policy: frame-ancestors tauri://localhost https://tauri.localhost` (the Universe origins in `config/index.ts`), or do not host it at all.

## Release archives

A `v<major>.<minor>.<patch>` or `v<major>.<minor>.<patch>-pre.<n>` tag builds `bridge-v<version>.zip` with a `.sha256` next to it and a build provenance attestation (`gh attestation verify bridge-v<version>.zip --repo tari-project/wxtm-bridge-frontend`). Tari Universe checks only the `.sha256`, fetched from the same place as the zip; checking the attestation there is a follow-up.

## Contract addresses and ABIs

`contracts/abis.ts` and `contracts/deployments.json` are vendored from `tari-project/wxtm-bridge-contracts` (the source commit is recorded in both files). They are the trust anchor that backend chain parameters are checked against in `utils/bridge-route.ts`. To update them, compile the contracts repo and run:

```sh
(cd ../wxtm-bridge-contracts && npx hardhat compile)
node scripts/sync-contracts.mjs ../wxtm-bridge-contracts
```

Review the address diff against the contracts deployment record before committing.
