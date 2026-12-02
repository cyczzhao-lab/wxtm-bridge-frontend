import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { addCspMeta, cspFor } from './csp-meta.mjs'

const sha256 = (body: string) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`

const INLINE = '(self.__next_f=self.__next_f||[]).push([0])'
const PAGE =
  '<!DOCTYPE html><html><head><meta charSet="utf-8"/><script src="/_next/a.js" async=""></script>' +
  `<script id="_R_">${INLINE}</script></head><body><script>self.__next_f.push([1,"é"])</script></body></html>`

const directive = (csp: string, name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `))

describe('cspFor', () => {
  it("allows exactly the page's inline scripts by hash", () => {
    expect(directive(cspFor(PAGE, false), 'script-src')).toBe(
      `script-src 'self' ${sha256(INLINE)} ${sha256('self.__next_f.push([1,"é"])')}`,
    )
  })

  it('allows an http://localhost backend only in a Universe dev build', () => {
    expect(directive(cspFor(PAGE, false), 'connect-src')).toBe(
      "connect-src 'self' https: wss://relay.walletconnect.org wss://relay.walletconnect.com",
    )
    expect(directive(cspFor(PAGE, true), 'connect-src')).toBe(
      "connect-src 'self' https: wss://relay.walletconnect.org wss://relay.walletconnect.com http://localhost:*",
    )
  })

  it('locks down objects and base', () => {
    const csp = cspFor(PAGE, false)
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toMatch(/wss:(\s|;|$)/)
  })
})

describe('addCspMeta', () => {
  it('puts the meta before the first script', () => {
    const html = addCspMeta(PAGE, false)
    expect(html.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(html.indexOf('<script'))
    expect(html).toContain(`content="${cspFor(PAGE, false)}"`)
  })

  it('refuses a page it cannot place the meta in, or one that already has one', () => {
    expect(() => addCspMeta('<html><head></head></html>', false)).toThrow('charSet')
    expect(() => addCspMeta(addCspMeta(PAGE, false), false)).toThrow('already has a CSP meta')
  })
})
