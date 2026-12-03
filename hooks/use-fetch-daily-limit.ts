import { useCallback } from 'react'
import { OotleTokensUnwrappedService, TokensUnwrappedService } from '@tari-project/wxtm-bridge-backend-api'
import { AssetConfig } from '@/utils/bridge-route'
import { errorSummary } from '@/utils/error-summary'

// The remaining unwrap limit in micro units, undefined when it can't be read.
export function useFetchDailyLimit(asset: AssetConfig) {
  const { kind, chainId } = asset
  return useCallback(async () => {
    try {
      const limitMicro =
        kind === 'ootle'
          ? await OotleTokensUnwrappedService.getOotleRemainingDailyLimit(chainId)
          : await TokensUnwrappedService.getRemainingDailyLimit()
      return BigInt(limitMicro)
    } catch (error) {
      console.error('[ TAPPLET-BRIDGE ] Failed to fetch daily limit:', errorSummary(error))
    }
  }, [kind, chainId])
}
