export type BridgeFees = {
  feeAmount: string
  amountAfterFee: string
  // undefined (with '' amounts) while the fee is not known
  feePercentage: number | undefined
  isOverHighBridgeThreshold: boolean
}
