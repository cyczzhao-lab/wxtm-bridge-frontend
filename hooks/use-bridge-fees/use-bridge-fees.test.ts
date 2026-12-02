import { describe, expect, it, vi } from 'vitest'

// the hook's body only, outside React
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useMemo: <T>(compute: () => T) => compute(),
}))

const { useBridgeFees } = await import('./use-bridge-fees')
const { useBridgeStore } = await import('@/store/bridge')
const { getWxtmAsset } = await import('@/utils/bridge-route')

describe('useBridgeFees before the wrap params load (SEC-27)', () => {
  it('produces no fee or fee-derived amount for the wXTM wrap', () => {
    const { wrapTokenFeePercentageBps, unwrapTokenFeePercentageBps } = useBridgeStore.getState()
    const asset = getWxtmAsset(undefined, true, wrapTokenFeePercentageBps, unwrapTokenFeePercentageBps)
    expect(asset.wrapFeeBps).toBeUndefined()
    expect(useBridgeFees('200000', 6, asset.wrapFeeBps, 100000)).toEqual({
      feeAmount: '',
      amountAfterFee: '',
      feePercentage: undefined,
      isOverHighBridgeThreshold: true,
    })
  })

  it('computes them once the fee is known', () => {
    expect(useBridgeFees('1000', 6, 30, 100000)).toMatchObject({ feeAmount: '3.0', amountAfterFee: '997.0' })
  })
})
