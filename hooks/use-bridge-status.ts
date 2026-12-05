import { useQuery } from '@tanstack/react-query'
import { WrapTokenService, GetWrapTokenServiceStatusRespDTO } from '@tari-project/wxtm-bridge-backend-api'
import useAppStore from '@/store/app'
import { errorSummary } from '@/utils/error-summary'

const BRIDGE_STATUS_REFETCH_MS = 5 * 60_000
const VALID_STATUSES = new Set<string>(Object.values(GetWrapTokenServiceStatusRespDTO.status))

export const useBridgeStatus = () => {
  const bridgeAPI = useAppStore((s) => s.bridgeAPI)
  const { data: status } = useQuery({
    queryKey: ['bridge-status', bridgeAPI],
    enabled: bridgeAPI !== '',
    refetchInterval: BRIDGE_STATUS_REFETCH_MS,
    retry: false,
    queryFn: async (): Promise<GetWrapTokenServiceStatusRespDTO['status']> => {
      try {
        const r = await WrapTokenService.getServiceStatus()
        if (!r || !VALID_STATUSES.has(r.status)) {
          throw new Error(`Unexpected bridge status: ${String(r?.status)}`)
        }
        console.info('[ TAPPLET-BRIDGE] bridge status=', r.status)
        return r.status
      } catch (e) {
        console.error('[ TAPPLET-BRIDGE] is offline or unreachable', errorSummary(e))
        return GetWrapTokenServiceStatusRespDTO.status.OFFLINE
      }
    },
  })

  return {
    bridgeStatus: status,
    isOffline: Boolean(status && status !== GetWrapTokenServiceStatusRespDTO.status.ONLINE),
  }
}
