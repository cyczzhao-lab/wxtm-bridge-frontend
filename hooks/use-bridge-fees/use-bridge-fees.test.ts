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
    expect(useBridgeFees('1000', 6, 30, 100000)).toMatchObject({ feeAmount: '3', amountAfterFee: '997' })
  })

  it('keeps feePercentage undefined when feeBps is unknown even on empty or unparseable input', () => {
    expect(useBridgeFees('', 6, undefined, 100000)).toEqual({
      feeAmount: '',
      amountAfterFee: '',
      feePercentage: undefined,
      isOverHighBridgeThreshold: false,
    })
    expect(useBridgeFees('1.1234567', 6, undefined, 100000)).toEqual({
      feeAmount: '',
      amountAfterFee: '',
      feePercentage: undefined,
      isOverHighBridgeThreshold: false,
    })
  })

  it.each([-1, 10001, 12.5, Number.NaN])('treats out-of-bounds or non-integer feeBps %s as unknown', (badBps) => {
    expect(useBridgeFees('200000', 6, badBps, 100000)).toEqual({
      feeAmount: '',
      amountAfterFee: '',
      feePercentage: undefined,
      isOverHighBridgeThreshold: true,
    })
  })

  it('parses comma-grouped and whitespace-padded amounts without suppressing high-threshold warnings', () => {
    expect(useBridgeFees('200,000', 6, 30, 100000)).toEqual({
      feeAmount: '600',
      amountAfterFee: '199400',
      feePercentage: 0.3,
      isOverHighBridgeThreshold: true,
    })
    expect(useBridgeFees(' 1000.5 ', 18, 100, 100000)).toEqual({
      feeAmount: '10.005',
      amountAfterFee: '990.495',
      feePercentage: 1,
      isOverHighBridgeThreshold: false,
    })
  })
})
