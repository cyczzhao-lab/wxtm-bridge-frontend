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
    const validFeeBps =
      feeBps !== undefined && Number.isInteger(feeBps) && feeBps >= 0 && feeBps <= 10000 ? feeBps : undefined

    const unknownOrZeroFees = (isOverHighBridgeThreshold = false): BridgeFees =>
      validFeeBps === undefined
        ? {
            feeAmount: '',
            amountAfterFee: '',
            feePercentage: undefined,
            isOverHighBridgeThreshold,
          }
        : {
            feeAmount: '0',
            amountAfterFee: '0',
            feePercentage: validFeeBps / 100,
            isOverHighBridgeThreshold,
          }

    try {
      const sanitizedAmount = tokenAmount ? tokenAmount.trim().replace(/,/g, '') : ''
      if (sanitizedAmount === '') {
        return unknownOrZeroFees(false)
      }
      const amount = utils.parseUnits(sanitizedAmount, tokenDecimals)
      const parsedThreshold = utils.parseUnits(highBridgeThreshold.toString(), tokenDecimals)

      const isOverHighBridgeThreshold = amount.gt(parsedThreshold)
      if (validFeeBps === undefined) {
        return unknownOrZeroFees(isOverHighBridgeThreshold)
      }

      const feeAmountBN = amount.mul(validFeeBps).div(10000)
      const amountAfterFeeBN = amount.sub(feeAmountBN)

      return {
        feeAmount: formatTokenAmount(feeAmountBN.toBigInt(), tokenDecimals),
        amountAfterFee: formatTokenAmount(amountAfterFeeBN.toBigInt(), tokenDecimals),
        feePercentage: validFeeBps / 100,
        isOverHighBridgeThreshold,
      }
    } catch (error) {
      console.error('Could not estimate ETH fees: ', errorSummary(error))

      return unknownOrZeroFees(false)
    }
  }, [tokenAmount, tokenDecimals, feeBps, highBridgeThreshold])
}
