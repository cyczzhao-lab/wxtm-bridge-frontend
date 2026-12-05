import { describe, expect, it } from 'vitest'
import { isSameTariAddress, isTariAddress } from './tari-address'

// Mainnet dual address from tari's TariAddress serde test (base_layer/common_types/src/tari_address/mod.rs).
const BASEPOINT = 'e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76'
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function encodeBase58(bytes: number[]): string {
  let value = bytes.reduce((acc, byte) => acc * 256n + BigInt(byte), 0n)
  let text = ''
  for (; value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)] + text
  let zeros = 0
  while (bytes[zeros] === 0) zeros++
  return '1'.repeat(zeros) + text
}

// A mainnet single address over the Ristretto base point, built like TariAddress::to_base58.
function singleAddress(features: number): string {
  const body = [0x00, features, ...Buffer.from(BASEPOINT, 'hex')]
  let checksum = 0
  for (const byte of body) {
    checksum ^= byte
    const overflow = checksum & 0x80
    checksum = (checksum << 1) & 0xff
    if (overflow) checksum ^= 0b11011
  }
  const bytes = [...body, checksum]
  return encodeBase58(bytes.slice(0, 1)) + encodeBase58(bytes.slice(1, 2)) + encodeBase58(bytes.slice(2))
}

const MAINNET_DUAL = '126J92Yow5y9UoRFd1DNujPmVFq9C1ZeiYWT95UKxz5Y1rzbfjtHg4SCZS1dk83ivzt3m2XRQHTaYUk9SwmyeCvy5BJ'

describe('isTariAddress', () => {
  it('accepts a base58 Tari address', () => {
    expect(isTariAddress(MAINNET_DUAL)).toBe(true)
  })

  it('rejects a changed character, a truncated address and non-strings', () => {
    expect(isTariAddress(MAINNET_DUAL.slice(0, -1) + (MAINNET_DUAL.endsWith('J') ? 'K' : 'J'))).toBe(false)
    expect(isTariAddress(MAINNET_DUAL.slice(0, -2))).toBe(false)
    expect(isTariAddress(MAINNET_DUAL.replace('Y', '0'))).toBe(false)
    expect(isTariAddress('')).toBe(false)
    expect(isTariAddress(undefined)).toBe(false)
    expect(isTariAddress({})).toBe(false)
  })

  it('rejects a single address with the payment-id feature', () => {
    expect(isTariAddress(singleAddress(0b001))).toBe(true)
    expect(isTariAddress(singleAddress(0b101))).toBe(false)
  })

  it('rejects an over-long string without decoding it', () => {
    const start = performance.now()
    expect(isTariAddress('2'.repeat(200_000))).toBe(false)
    expect(performance.now() - start).toBeLessThan(100)
  })

  it('rejects single and dual addresses whose public keys are the Ristretto identity point', () => {
    const checksummed = (body: number[]) => {
      let checksum = 0
      for (const byte of body) {
        checksum ^= byte
        const overflow = checksum & 0x80
        checksum = (checksum << 1) & 0xff
        if (overflow) checksum ^= 0b11011
      }
      const bytes = [...body, checksum]
      return encodeBase58(bytes.slice(0, 1)) + encodeBase58(bytes.slice(1, 2)) + encodeBase58(bytes.slice(2))
    }
    const zeroKey = new Array<number>(32).fill(0)
    const validKey = [...Buffer.from(BASEPOINT, 'hex')]

    // Single address with identity spend key
    expect(isTariAddress(checksummed([0x00, 0b001, ...zeroKey]))).toBe(false)
    // Dual address with identity view and spend keys (TariAddress::default())
    expect(isTariAddress(checksummed([0x00, 0b011, ...zeroKey, ...zeroKey]))).toBe(false)
    // Dual address where only view key or only spend key is identity
    expect(isTariAddress(checksummed([0x00, 0b011, ...zeroKey, ...validKey]))).toBe(false)
    expect(isTariAddress(checksummed([0x00, 0b011, ...validKey, ...zeroKey]))).toBe(false)
  })

  it('rejects addresses without interactive or one-sided payment features, and 67-byte dual addresses with payment-id flag', () => {
    const validKey = [...Buffer.from(BASEPOINT, 'hex')]
    const dualAddress = (features: number, paymentId: number[] = []) => {
      const body = [0x00, features, ...validKey, ...validKey, ...paymentId]
      let checksum = 0
      for (const byte of body) {
        checksum ^= byte
        const overflow = checksum & 0x80
        checksum = (checksum << 1) & 0xff
        if (overflow) checksum ^= 0b11011
      }
      const bytes = [...body, checksum]
      return encodeBase58(bytes.slice(0, 1)) + encodeBase58(bytes.slice(1, 2)) + encodeBase58(bytes.slice(2))
    }

    // features = 0 (neither ONE_SIDED nor INTERACTIVE)
    expect(isTariAddress(singleAddress(0b000))).toBe(false)
    expect(isTariAddress(dualAddress(0b000))).toBe(false)
    // features = PAYMENT_ID only (0b100), even with a non-empty payment id
    expect(isTariAddress(dualAddress(0b100, [1, 2, 3]))).toBe(false)
    // 67-byte dual address (empty payment id) with PAYMENT_ID flag set
    expect(isTariAddress(dualAddress(0b101))).toBe(false)
    // 70-byte dual address (non-empty payment id) with ONE_SIDED | PAYMENT_ID is valid
    expect(isTariAddress(dualAddress(0b101, [1, 2, 3]))).toBe(true)
  })

  it('enforces network parity when an expected network name is supplied', () => {
    const esmeraldaSingle = (() => {
      const body = [0x26, 0b001, ...Buffer.from(BASEPOINT, 'hex')]
      let checksum = 0
      for (const byte of body) {
        checksum ^= byte
        const overflow = checksum & 0x80
        checksum = (checksum << 1) & 0xff
        if (overflow) checksum ^= 0b11011
      }
      const bytes = [...body, checksum]
      return encodeBase58(bytes.slice(0, 1)) + encodeBase58(bytes.slice(1, 2)) + encodeBase58(bytes.slice(2))
    })()

    expect(isTariAddress(MAINNET_DUAL, 'mainnet')).toBe(true)
    expect(isTariAddress(MAINNET_DUAL, 'MainNet')).toBe(true)
    expect(isTariAddress(MAINNET_DUAL, 'esmeralda')).toBe(false)
    expect(isTariAddress(MAINNET_DUAL, '')).toBe(false)
    expect(isTariAddress(MAINNET_DUAL, '__proto__')).toBe(false)
    expect(isTariAddress(esmeraldaSingle, 'esmeralda')).toBe(true)
    expect(isTariAddress(esmeraldaSingle, 'mainnet')).toBe(false)

    expect(isSameTariAddress(MAINNET_DUAL, MAINNET_DUAL, 'mainnet')).toBe(true)
    expect(isSameTariAddress(MAINNET_DUAL, MAINNET_DUAL, 'esmeralda')).toBe(false)
  })
})

describe('isSameTariAddress', () => {
  it('matches only the same decoded address', () => {
    expect(isSameTariAddress(MAINNET_DUAL, MAINNET_DUAL)).toBe(true)
    expect(isSameTariAddress(singleAddress(0b001), singleAddress(0b001))).toBe(true)
    expect(isSameTariAddress(singleAddress(0b001), singleAddress(0b010))).toBe(false)
    expect(isSameTariAddress(singleAddress(0b001), MAINNET_DUAL)).toBe(false)
  })

  it('never matches an invalid address, even itself', () => {
    expect(isSameTariAddress('', '')).toBe(false)
    expect(isSameTariAddress('not-an-address', 'not-an-address')).toBe(false)
  })
})
