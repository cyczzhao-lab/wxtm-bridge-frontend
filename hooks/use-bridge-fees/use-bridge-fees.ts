import { useMemo } from 'react'
import { utils } from 'ethers'

import { BridgeFees } from './use-bridge-fees.types'
import { formatTokenAmount } from '@/utils/parse-wxtm-token-amount'
import { errorSummary } from '@/utils/error-summary'

export const useBridgeFees = (
  tokenAmount: string,
  tokenDecimals: number,
  feeBps: number | undefined,
  highBridgeThreshold: number,
): BridgeFees => {
  return useMemo(() => {
    try {
      if (!tokenAmount || tokenAmount.trim() === '') {
        return {
          feeAmount: '0',
          amountAfterFee: '0',
          feePercentage: 0,
          isOverHighBridgeThreshold: false,
        }
      }
      const amount = utils.parseUnits(tokenAmount, tokenDecimals)
      const parsedThreshold = utils.parseUnits(highBridgeThreshold.toString(), tokenDecimals)

      const isOverHighBridgeThreshold = amount.gt(parsedThreshold)
      if (feeBps === undefined) {
        return { feeAmount: '', amountAfterFee: '', feePercentage: undefined, isOverHighBridgeThreshold }
      }

      const feeAmountBN = amount.mul(feeBps).div(10000)
      const amountAfterFeeBN = amount.sub(feeAmountBN)

      return {
        feeAmount: formatTokenAmount(feeAmountBN.toBigInt(), tokenDecimals),
        amountAfterFee: formatTokenAmount(amountAfterFeeBN.toBigInt(), tokenDecimals),
        feePercentage: feeBps / 100,
        isOverHighBridgeThreshold,
      }
    } catch (error) {
      console.error('Could not estimate ETH fees: ', errorSummary(error))

      return {
        feeAmount: '0',
        amountAfterFee: '0',
        feePercentage: 0,
        isOverHighBridgeThreshold: false,
      }
    }
  }, [tokenAmount, tokenDecimals, feeBps, highBridgeThreshold])
}
