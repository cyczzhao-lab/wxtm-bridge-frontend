import {
  UserTransactionDTO,
  UserUnwrappedTransactionDTO,
} from '@tari-project/wxtm-bridge-backend-api'
import { Keyed } from '@/types/transactions'

export interface AccountData {
  account_id: number
  address: string
}

export interface WalletBalance {
  available_balance: number
  timelocked_balance: number
  pending_incoming_balance: number
  pending_outgoing_balance: number
}

export interface PendingBridgeTx {
  paymentId: string
}

// Discriminated by `type`, never by which amount fields happen to be present.
export type OngoingUserTransaction = (
  | (Omit<Keyed<UserTransactionDTO>, 'feeAmount'> & { type: 'wrap' })
  | (Omit<Keyed<UserUnwrappedTransactionDTO>, 'feeAmount'> & { type: 'unwrap' })
) & {
  showModal?: boolean
  // set only for Ootle (TARI <-> wTARI) transactions
  ootleChainId?: number
  // set on a burn submitted here until its receipt confirms it: the chain it was sent on
  unconfirmedBurnChainId?: number
  // that burn's nonce, once an RPC has seen it: how a replacement is noticed after a reload
  unconfirmedBurnNonce?: number
}
