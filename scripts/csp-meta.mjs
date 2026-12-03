// Post-build step: puts a Content-Security-Policy <meta> into every exported page. Universe serves
// the export from http://127.0.0.1:<port>, so there is no server to send the header. Next's inline
// bootstrap scripts change with every build, so their hashes are taken from the output itself.
// frame-ancestors cannot be set by a meta tag; the parent-origin check (SEC-11) is the framing control.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// Part of next; reads the same .env files the build did.
import nextEnv from '@next/env'

const CHARSET_META = '<meta charSet="utf-8"/>'
const WALLETCONNECT_RELAYS = ['wss://relay.walletconnect.org', 'wss://relay.walletconnect.com']

// Inline script bodies, byte for byte as the browser hashes them.
export function inlineScripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    .filter(([, attrs, body]) => body !== '' && !/\ssrc=/.test(attrs))
    .map(([, , body]) => body)
}

// devBuild: a build for a Universe dev build (NEXT_PUBLIC_ALLOW_UNIVERSE_DEV_ORIGIN), which may use an
// http://localhost backend.
export function cspFor(html, devBuild) {
  const hashes = inlineScripts(html).map(
    (body) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`,
  )
  return [
    "default-src 'self'",
    ['script-src', "'self'", ...hashes].join(' '),
    // MUI (emotion), styled-components and the WalletConnect modal inject styles at runtime.
    "style-src 'self' 'unsafe-inline'",
    // The WalletConnect modal loads wallet icons from its API and fonts from Reown.
    "img-src 'self' data: blob: https:",
    "font-src 'self' https://fonts.reown.com",
    // The backend URL and RPC hosts come from Universe at runtime, so any https; the only websocket is
    // WalletConnect's relay (wagmi uses http transports).
    ['connect-src', "'self'", 'https:', ...WALLETCONNECT_RELAYS, ...(devBuild ? ['http://localhost:*'] : [])].join(' '),
    // WalletConnect's Verify attestation iframe and Reown's secure-site iframe.
    'frame-src https://verify.walletconnect.org https://verify.walletconnect.com https://secure.walletconnect.org',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')
}

// The meta goes right after the charset meta, before any script, as it only covers what follows it.
export function addCspMeta(html, devBuild) {
  if (!html.includes(CHARSET_META)) {
    throw new Error(`no ${CHARSET_META} to put the CSP meta after`)
  }
  if (html.includes('http-equiv="Content-Security-Policy"')) {
    throw new Error('page already has a CSP meta')
  }
  const meta = `<meta http-equiv="Content-Security-Policy" content="${cspFor(html, devBuild)}"/>`
  return html.replace(CHARSET_META, CHARSET_META + meta)
}

// Real paths: argv[1] keeps a symlinked path (e.g. /tmp on macOS) that import.meta.url resolves.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  nextEnv.loadEnvConfig(process.cwd())
  const devBuild = process.env.NEXT_PUBLIC_ALLOW_UNIVERSE_DEV_ORIGIN === 'true'
  const pages = readdirSync('out', { recursive: true }).filter((file) => file.endsWith('.html'))
  if (pages.length === 0) {
    throw new Error('no pages in out/')
  }
  for (const page of pages) {
    const path = join('out', page)
    writeFileSync(path, addCspMeta(readFileSync(path, 'utf8'), devBuild))
  }
  console.info(`CSP meta added to ${pages.length} pages`)
}
