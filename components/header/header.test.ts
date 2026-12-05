import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mainnet, polygon, sepolia } from 'viem/chains'

const mocks = vi.hoisted(() => ({
  connection: {
    address: '0x1111111111111111111111111111111111111111' as `0x${string}` | undefined,
    isConnected: true,
    chain: undefined as { id: number } | undefined,
    chainId: 0 as number | undefined,
  },
  configuredChainId: 0,
  disconnectMutate: vi.fn(),
  showModalSetter: vi.fn(),
  showNetworkModal: false,
}))

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => React.createElement('img', { alt: String(props.alt ?? '') }),
}))

vi.mock('zustand', async () => {
  const { createStore } = await import('zustand/vanilla')
  type StateCreator<T> = import('zustand/vanilla').StateCreator<T>
  return {
    create:
      () =>
      <T>(init: StateCreator<T>) => {
        const api = createStore<T>()(init)
        const hook = (selector: (s: T) => unknown = (s) => s) => selector(api.getState())
        return Object.assign(hook, api)
      },
  }
})

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useMemo: <T>(compute: () => T) => compute(),
    useState: <T>(initial: T) => {
      if (typeof initial === 'boolean') {
        return [mocks.showNetworkModal as unknown as T, mocks.showModalSetter]
      }
      return [initial, vi.fn()]
    },
  }
})

vi.mock('wagmi', () => ({
  useConnection: () => mocks.connection,
  useChainId: () => mocks.configuredChainId,
  useDisconnect: () => ({ mutate: mocks.disconnectMutate }),
}))

vi.mock('@/hooks/use-bridge-status', () => ({
  useBridgeStatus: () => ({ bridgeStatus: 'ONLINE', isOffline: false }),
}))

vi.mock('@/components/modals/network-switch-modal', () => ({
  NetworkSwitchModal: () => React.createElement('div', { 'data-testid': 'network-switch-modal' }),
}))

const useAppStore = (await import('@/store/app')).default
const { Header } = await import('./header')

type ElementNode = {
  type?: unknown
  props?: {
    onClick?: (e: { stopPropagation: () => void }) => void
    children?: unknown
  }
}

function collectClickHandlers(node: unknown, out: ((e: { stopPropagation: () => void }) => void)[] = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) collectClickHandlers(child, out)
    return out
  }
  const el = node as ElementNode
  if (typeof el.props?.onClick === 'function') out.push(el.props.onClick)
  if (el.props?.children) collectClickHandlers(el.props.children, out)
  return out
}

describe('Header network badge and disconnect isolation', () => {
  beforeEach(() => {
    mocks.disconnectMutate.mockReset()
    mocks.showModalSetter.mockReset()
    mocks.showNetworkModal = false
    useAppStore.setState({ network: 'esmeralda' })
  })

  it('displays the connected wallet chain rather than wagmi default configured chain when unsupported', () => {
    // Testnet build where wagmi configured chainId is Sepolia, while wallet is connected to Ethereum Mainnet
    mocks.configuredChainId = sepolia.id
    mocks.connection = {
      address: '0x1111111111111111111111111111111111111111',
      isConnected: true,
      chain: undefined,
      chainId: mainnet.id,
    }

    const htmlMainnet = renderToStaticMarkup(React.createElement(Header))
    expect(htmlMainnet).toContain('ETHEREUM (Click to switch)')
    expect(htmlMainnet).not.toContain('SEPOLIA')

    // Unrecognized EVM chain (e.g. Polygon 137) shows its chain ID instead of blank or SEPOLIA
    mocks.connection = {
      ...mocks.connection,
      chainId: polygon.id,
    }
    const htmlPolygon = renderToStaticMarkup(React.createElement(Header))
    expect(htmlPolygon).toContain(`CHAIN ${polygon.id} (Click to switch)`)
    expect(htmlPolygon).not.toContain('SEPOLIA')
  })

  it('stops click propagation on logout so disconnecting on an unsupported network never opens NetworkSwitchModal', () => {
    mocks.connection = {
      address: '0x1111111111111111111111111111111111111111',
      isConnected: true,
      chain: undefined,
      chainId: mainnet.id,
    }

    const tree = Header()
    const handlers = collectClickHandlers(tree)
    // Last click handler inside the connected pill is the logout button
    const logoutHandler = handlers[handlers.length - 1]
    const stopPropagation = vi.fn()
    logoutHandler({ stopPropagation })

    expect(stopPropagation).toHaveBeenCalledTimes(1)
    expect(mocks.disconnectMutate).toHaveBeenCalledTimes(1)
    expect(mocks.showModalSetter).not.toHaveBeenCalledWith(true)
  })
})
