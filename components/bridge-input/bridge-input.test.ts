import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mainnet } from 'viem/chains'
import type { BridgeRoute } from '@/utils/bridge-route'
import type { WagmiAddress } from '@/contracts/deployments'

const effects: (() => void)[] = []
let currentFieldValue = ''
const mockTrigger = vi.fn()
const mockOnChange = vi.fn((val: string) => {
  currentFieldValue = val
})
let capturedRules: {
  pattern: { value: RegExp; message: string }
  validate: (value: string | undefined) => true | string
}
let renderedElement: React.ReactElement<{
  onChange: (e: { target: { value: string } }) => void
  slotProps: { input: { inputProps: { style: { fontSize: string } } } }
}>

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: <T>(initial: T) => [initial, vi.fn()],
    useMemo: <T>(compute: () => T) => compute(),
    useEffect: (fn: () => void) => {
      effects.push(fn)
    },
  }
})

vi.mock('react-hook-form', () => ({
  useFormContext: () => ({
    control: {},
    getValues: (name?: string) => (name === 'amount' ? currentFieldValue : { amount: currentFieldValue }),
    trigger: mockTrigger,
    formState: { errors: {} },
  }),
  Controller: ({
    rules,
    render,
  }: {
    rules: typeof capturedRules
    render: (arg: { field: { name: string; value: string; onChange: typeof mockOnChange } }) => React.ReactElement
  }) => {
    capturedRules = rules
    renderedElement = render({
      field: { name: 'amount', value: currentFieldValue, onChange: mockOnChange },
    }) as typeof renderedElement
    return renderedElement
  },
}))

const { BridgeInput } = await import('./bridge-input')

function makeRoute(isWrapping: boolean): BridgeRoute {
  return {
    isWrapping,
    asset: {
      kind: 'wxtm',
      tariNetwork: 'Tari',
      tariToken: 'XTM',
      evmToken: 'wXTM',
      chainId: mainnet.id,
      chainName: 'Ethereum',
      status: 'active',
      tariDecimals: 6,
      evmDecimals: 18,
      minAmount: 1000,
      maxAmount: 1000000000,
      highThreshold: 100000,
      tokenAddress: '0x0000000000000000000000000000000000000001' as WagmiAddress,
      bridgeAddress: '0x0000000000000000000000000000000000000002' as WagmiAddress,
      explorerUrl: 'https://etherscan.io',
      wrapFeeBps: 50,
      unwrapFeeBps: 50,
    },
  }
}

function renderInput(props: { route: BridgeRoute; availableBalance: bigint; remainingDailyLimit?: bigint }) {
  effects.length = 0
  const node = BridgeInput(props) as unknown as {
    type: (p: Record<string, unknown>) => unknown
    props: Record<string, unknown>
  }
  if (typeof node?.type === 'function') {
    node.type(node.props)
  }
  for (const run of effects) run()
}

beforeEach(() => {
  effects.length = 0
  currentFieldValue = ''
  mockTrigger.mockClear()
  mockOnChange.mockClear()
})

describe('BridgeInput validation and input handling', () => {
  it('re-triggers amount validation when route, balance, or daily limit updates while amount is non-empty', () => {
    renderInput({ route: makeRoute(true), availableBalance: BigInt(5_000_000_000) })
    expect(mockTrigger).not.toHaveBeenCalled()

    currentFieldValue = '2000'
    renderInput({
      route: makeRoute(false),
      availableBalance: BigInt(500_000_000),
      remainingDailyLimit: BigInt(1_000_000_000),
    })
    expect(mockTrigger).toHaveBeenCalledWith('amount')
  })

  it('enforces remainingDailyLimit on unwraps only, never on wraps', () => {
    renderInput({
      route: makeRoute(false),
      availableBalance: BigInt(10_000_000_000),
      remainingDailyLimit: BigInt(1_500_000_000),
    })
    expect(capturedRules.validate('2000')).toBe('Daily limit exceeded. Remaining: 1500 XTM')

    renderInput({
      route: makeRoute(true),
      availableBalance: BigInt(10_000_000_000),
      remainingDailyLimit: BigInt(1_500_000_000),
    })
    expect(capturedRules.validate('2000')).toBe(true)
  })

  it('normalizes leading-dot input and computes font size from current field value after programmatic updates', () => {
    renderInput({ route: makeRoute(true), availableBalance: BigInt(10_000_000_000) })
    renderedElement.props.onChange({ target: { value: '.5' } })
    expect(mockOnChange).toHaveBeenCalledWith('0.5')
    expect(capturedRules.pattern.value.test(currentFieldValue)).toBe(true)

    // Programmatic MAX update sets field.value without firing handleChange
    currentFieldValue = '10000000.123456'
    renderInput({ route: makeRoute(true), availableBalance: BigInt(10_000_000_000_000) })
    expect(renderedElement.props.slotProps.input.inputProps.style.fontSize).toBe('14px')
  })
})
