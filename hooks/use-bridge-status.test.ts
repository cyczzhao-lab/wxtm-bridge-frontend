import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetWrapTokenServiceStatusRespDTO } from '@tari-project/wxtm-bridge-backend-api'

const mocks = vi.hoisted(() => ({
  getServiceStatus: vi.fn(),
  queryCache: new Map<string, unknown>(),
  lastQueryOpts: undefined as
    | {
        queryKey: unknown[]
        enabled?: boolean
        refetchInterval?: number
        queryFn: () => Promise<unknown>
      }
    | undefined,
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

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return {
    ...actual,
    useQuery: (opts: NonNullable<typeof mocks.lastQueryOpts>) => {
      mocks.lastQueryOpts = opts
      const key = JSON.stringify(opts.queryKey)
      return { data: opts.enabled === false ? undefined : mocks.queryCache.get(key) }
    },
  }
})

vi.mock('@tari-project/wxtm-bridge-backend-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tari-project/wxtm-bridge-backend-api')>()),
  WrapTokenService: {
    getServiceStatus: mocks.getServiceStatus,
  },
}))

const useAppStore = (await import('@/store/app')).default
const { useBridgeStatus } = await import('./use-bridge-status')

describe('useBridgeStatus', () => {
  beforeEach(() => {
    mocks.getServiceStatus.mockReset()
    mocks.queryCache.clear()
    mocks.lastQueryOpts = undefined
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    useAppStore.setState({ bridgeAPI: '' })
  })

  it('stays disabled while bridgeAPI is empty instead of firing a failing status request', () => {
    const first = useBridgeStatus()
    const second = useBridgeStatus()

    expect(mocks.lastQueryOpts?.enabled).toBe(false)
    expect(mocks.getServiceStatus).not.toHaveBeenCalled()
    expect(first.isOffline).toBeFalsy()
    expect(second.isOffline).toBeFalsy()
  })

  it('deduplicates Header and MainComponent status via shared query key and reports ONLINE', async () => {
    useAppStore.setState({ bridgeAPI: 'https://bridge.example' })
    mocks.getServiceStatus.mockResolvedValue({ status: GetWrapTokenServiceStatusRespDTO.status.ONLINE })

    useBridgeStatus()
    expect(mocks.lastQueryOpts?.enabled).toBe(true)
    const key = JSON.stringify(mocks.lastQueryOpts!.queryKey)
    mocks.queryCache.set(key, await mocks.lastQueryOpts!.queryFn())

    const headerStatus = useBridgeStatus()
    const mainStatus = useBridgeStatus()

    expect(mocks.getServiceStatus).toHaveBeenCalledTimes(1)
    expect(headerStatus).toEqual({
      bridgeStatus: GetWrapTokenServiceStatusRespDTO.status.ONLINE,
      isOffline: false,
    })
    expect(mainStatus).toEqual(headerStatus)
  })

  it('fails closed to OFFLINE on network errors or malformed payloads lacking a valid status enum', async () => {
    useAppStore.setState({ bridgeAPI: 'https://bridge.example' })
    mocks.getServiceStatus.mockResolvedValueOnce({})

    useBridgeStatus()
    const key = JSON.stringify(mocks.lastQueryOpts!.queryKey)
    mocks.queryCache.set(key, await mocks.lastQueryOpts!.queryFn())

    expect(useBridgeStatus()).toEqual({
      bridgeStatus: GetWrapTokenServiceStatusRespDTO.status.OFFLINE,
      isOffline: true,
    })

    mocks.getServiceStatus.mockRejectedValueOnce(new Error('unreachable'))
    mocks.queryCache.set(key, await mocks.lastQueryOpts!.queryFn())
    expect(useBridgeStatus().isOffline).toBe(true)
  })
})
