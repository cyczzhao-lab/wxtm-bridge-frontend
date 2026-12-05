import { create } from 'zustand'
import useTariSigner from './signer'
import { EthereumNodesService, OpenAPI, PublicEthereumNodeRespDTO } from '@tari-project/wxtm-bridge-backend-api'
import i18next, { changeLanguage } from 'i18next'
import { parseTheme, Theme } from '@/types/app'
import { config } from '@/config'
import { errorSummary } from '@/utils/error-summary'

const ETHEREUM_NODES_FETCH_TIMEOUT_MS = 5000
const TARI_NETWORKS = new Set(['mainnet', 'stagenet', 'nextnet', 'localnet', 'igor', 'esmeralda'])

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

function normalizeBackendApiUrl(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return undefined
  }
  const allowedScheme =
    url.protocol === 'https:' ||
    (config.UNIVERSE_DEV_BUILD && url.protocol === 'http:' && url.hostname === 'localhost') ||
    (process.env.NODE_ENV === 'development' && url.protocol === 'http:' && isLoopbackHost(url.hostname))
  if (!allowedScheme) {
    return undefined
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

interface State {
  language: string
  walletConnectProjectId: string
  bridgeAPI: string
  theme: Theme
  hideWalletBalance: boolean
  isMainNet: boolean
  // Universe network name from getNetwork(), e.g. 'mainnet' or 'esmeralda'
  network: string
  ethereumNodes: PublicEthereumNodeRespDTO[]
}

type AppStoreState = State

const initialState: State = {
  language: 'en',
  walletConnectProjectId: '',
  bridgeAPI: '',
  theme: 'light',
  hideWalletBalance: false,
  // Stays false unless Universe confirms mainnet.
  isMainNet: false,
  network: '',
  ethereumNodes: [],
}

// Fetch the backend-served public RPC nodes. Times out and falls back to an
// empty list so a slow/unreachable backend never blocks app startup; viem's
// default transports are used for any chain without configured nodes.
const fetchEthereumNodes = async (): Promise<PublicEthereumNodeRespDTO[]> => {
  const request = EthereumNodesService.getPublicNodes()
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      if (typeof request.cancel === 'function') {
        request.cancel()
      }
      reject(new Error('Timed out fetching public ethereum nodes'))
    }, ETHEREUM_NODES_FETCH_TIMEOUT_MS)
  })

  try {
    const nodes = await Promise.race([request, timeout])
    console.info(`[ TAPPLET-BRIDGE ] loaded public ethereum nodes for ${nodes.length} chains`)
    return nodes
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] failed to fetch public ethereum nodes ', errorSummary(error))
    return []
  } finally {
    clearTimeout(timeoutId)
  }
}

const useAppStore = create<AppStoreState>()(() => ({
  ...initialState,
}))

export const setAppConfig = async () => {
  const signer = useTariSigner.getState().signer

  try {
    if (!signer) {
      console.error('[ TAPPLET-BRIDGE ] signer undefined')
      return
    }

    // The dev server has no Universe to ask.
    const rawNetwork =
      process.env.NODE_ENV === 'development' ? (process.env.NEXT_PUBLIC_TARI_NETWORK ?? '') : await signer.getNetwork()
    const network = rawNetwork.trim().toLowerCase()
    if ((process.env.NODE_ENV !== 'development' || network !== '') && !TARI_NETWORKS.has(network)) {
      throw new Error(`Unknown Tari network: ${rawNetwork}`)
    }
    const isMainNet = network === 'mainnet'

    const envs =
      process.env.NODE_ENV === 'development'
        ? [process.env.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID, process.env.NEXT_PUBLIC_BACKEND_API_URL]
        : await signer.getBridgeEnvs()

    const walletConnectProjectId = envs?.[0] ?? ''
    const bridgeAPI = normalizeBackendApiUrl(envs?.[1] ?? '')
    if (!bridgeAPI) {
      throw new Error('Invalid bridge backend API URL')
    }

    // set OpenAPI configuration before fetching the public ethereum nodes
    OpenAPI.BASE = bridgeAPI

    // Fetch nodes before exposing walletConnectProjectId: setting it triggers the
    // wagmi config build in Providers, which reads ethereumNodes from this store.
    const ethereumNodes = await fetchEthereumNodes()
    useAppStore.setState({ walletConnectProjectId, bridgeAPI, isMainNet, network, ethereumNodes })

    // Imported here: i18initializer reads this store when it loads, so a static import would be circular.
    const { resolveI18nLanguage } = await import('@/app/i18initializer')
    const appLanguage = resolveI18nLanguage(await signer.getAppLanguage())
    if (appLanguage) await setLanguage(appLanguage)

    return walletConnectProjectId
  } catch (error) {
    console.error('[ TAPPLET-BRIDGE ] error setting the Bridge app config ', errorSummary(error))
  }
}

export const setLanguage = async (languageCode: string) => {
  try {
    if (i18next.language !== languageCode) {
      useAppStore.setState({
        language: languageCode,
      })
      console.info(`Changing current language ${i18next.language} to ${languageCode}`)
      await changeLanguage(languageCode)
    }
  } catch (e) {
    console.error('Could not set language:', errorSummary(e))
  }
}

export const setTheme = (theme: string) => {
  const parsedTheme = parseTheme(theme)
  console.info(`Changing theme to ${parsedTheme}`)
  useAppStore.setState({
    theme: parsedTheme,
  })
}

export default useAppStore
