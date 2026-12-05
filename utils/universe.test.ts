import { afterEach, describe, expect, it, vi } from 'vitest'
import { canRunTapplet, checkTappletHost, isFromUniverse, openExternalLink, postToUniverse } from './universe'

const ALLOWED = ['tauri://localhost', 'https://tauri.localhost']

describe('checkTappletHost', () => {
  it('trusts a Universe parent', () => {
    expect(checkTappletHost(true, ['tauri://localhost'], ALLOWED)).toBe('trusted')
    expect(checkTappletHost(true, ['https://tauri.localhost', 'https://other.example'], ALLOWED)).toBe('trusted')
  })

  it('rejects an unframed tapplet or another parent origin', () => {
    expect(checkTappletHost(false, ['tauri://localhost'], ALLOWED)).toBe('untrusted')
    expect(checkTappletHost(true, ['https://evil.example'], ALLOWED)).toBe('untrusted')
    expect(checkTappletHost(true, [], ALLOWED)).toBe('untrusted')
  })

  it('cannot verify without ancestorOrigins', () => {
    expect(checkTappletHost(true, undefined, ALLOWED)).toBe('unverified')
  })
})

describe('canRunTapplet', () => {
  it('runs only under a verified Universe parent, or on the dev server', () => {
    expect(canRunTapplet(false, false, ['tauri://localhost'], ALLOWED)).toBe(false)
    expect(canRunTapplet(false, true, undefined, ALLOWED)).toBe(false)
    expect(canRunTapplet(false, true, ['https://evil.example'], ALLOWED)).toBe(false)
    expect(canRunTapplet(false, true, ['tauri://localhost'], ALLOWED)).toBe(true)
    expect(canRunTapplet(true, false, undefined, ALLOWED)).toBe(true)
  })
})

describe('UNIVERSE_ORIGINS', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('allows only the Tauri webview origins by default, even outside production', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('NEXT_PUBLIC_ALLOW_UNIVERSE_DEV_ORIGIN', '')
    vi.resetModules()
    const { config } = await import('@/config')
    expect(config.UNIVERSE_ORIGINS).toEqual(['tauri://localhost', 'https://tauri.localhost'])
  })

  it('adds the Universe dev server only when opted in, also in production builds', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_ALLOW_UNIVERSE_DEV_ORIGIN', 'true')
    vi.resetModules()
    const { config } = await import('@/config')
    expect(config.UNIVERSE_ORIGINS).toEqual([
      'tauri://localhost',
      'https://tauri.localhost',
      'http://tauri.localhost',
      'http://localhost:1420',
    ])
  })
})

describe('openExternalLink and unframed window guards', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts only validated https external URLs without credentials to Universe', () => {
    const postMessage = vi.fn()
    const parent = { postMessage }
    vi.stubGlobal('window', {
      parent,
      location: { ancestorOrigins: ['tauri://localhost'] },
    })
    const makeEvent = () => ({ preventDefault: vi.fn() }) as unknown as React.MouseEvent

    const okEvent = makeEvent()
    openExternalLink('https://etherscan.io/tx/0x1234', okEvent)
    expect(okEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(postMessage).toHaveBeenCalledTimes(1)

    postMessage.mockClear()
    for (const bad of [
      '',
      '/tx/0x1234',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'http://etherscan.io/tx/0x1234',
      'https://user:pass@etherscan.io/tx/0x1234',
    ]) {
      const ev = makeEvent()
      openExternalLink(bad, ev)
      expect(ev.preventDefault).toHaveBeenCalledTimes(1)
    }
    expect(postMessage).not.toHaveBeenCalled()
  })

  it('refuses self-messages and self-posting when unframed (window.parent === window)', () => {
    const postMessage = vi.fn()
    const selfWindow: Record<string, unknown> = {
      postMessage,
      location: { ancestorOrigins: ['tauri://localhost'] },
    }
    selfWindow.parent = selfWindow
    vi.stubGlobal('window', selfWindow)

    expect(
      isFromUniverse(
        { source: selfWindow, origin: 'tauri://localhost', data: { type: 'SET_THEME' } } as unknown as MessageEvent,
        ['SET_THEME'],
      ),
    ).toBe(false)

    postToUniverse({ type: 'GET_INIT_CONFIG' })
    expect(postMessage).not.toHaveBeenCalled()
  })
})
