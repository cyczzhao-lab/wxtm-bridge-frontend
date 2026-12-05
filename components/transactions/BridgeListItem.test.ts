import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { baseSepolia } from 'viem/chains'
import { UserTransactionDTO } from '@tari-project/wxtm-bridge-backend-api'
import type { CombinedBridgeTransaction } from '@/types/transactions'
import { BridgeHistoryListItem, SkipOnError } from './BridgeListItem'

const VALID_TX_HASH = `0x${'cd'.repeat(32)}`

describe('SkipOnError', () => {
  const failedBoundary = (resetOn: unknown) => {
    const boundary = new SkipOnError({ children: 'row', resetOn })
    boundary.state = SkipOnError.getDerivedStateFromError()
    boundary.setState = vi.fn()
    return boundary
  }

  it('renders nothing once a child failed', () => {
    expect(failedBoundary({}).render()).toBeNull()
  })

  it('tries again when the record changes, not before', () => {
    const before = {}
    const boundary = failedBoundary(before)
    boundary.componentDidUpdate({ resetOn: before })
    expect(boundary.setState).not.toHaveBeenCalled()

    boundary.componentDidUpdate({ resetOn: {} })
    expect(boundary.setState).toHaveBeenCalledWith({ failed: false })
  })

  it('tells its owner when a child failed', () => {
    const onError = vi.fn()
    new SkipOnError({ children: 'modal', onError }).componentDidCatch()
    expect(onError).toHaveBeenCalledTimes(1)
  })
})

describe('BridgeHistoryListItem explorer link safety', () => {
  it('hides explorer link for detailsHidden completed Ootle wraps or rows without a valid tx hash', () => {
    const hiddenOotleWrap: CombinedBridgeTransaction = {
      type: 'wrap',
      paymentId: '1ef58d2c1b5acd02',
      tokenAmount: '0',
      amountAfterFee: '0',
      feeAmount: '0',
      createdAt: '2026-12-04T00:00:00.000Z',
      destinationAddress: '',
      status: UserTransactionDTO.status.SUCCESS,
      ootleChainId: baseSepolia.id,
      detailsHidden: true,
    }
    const htmlHidden = renderToStaticMarkup(
      React.createElement(BridgeHistoryListItem, { item: hiddenOotleWrap, index: 0, isHistoryList: true }),
    )
    expect(htmlHidden).not.toContain('view_on_block_explorer')
    expect(htmlHidden).not.toContain('View on block explorer')

    const hashlessWrap: CombinedBridgeTransaction = {
      ...hiddenOotleWrap,
      detailsHidden: false,
      tokenAmount: '1000000000',
      amountAfterFee: '995000000',
      destinationAddress: '0x1111111111111111111111111111111111111111',
      transactionHash: '',
    }
    const htmlHashless = renderToStaticMarkup(
      React.createElement(BridgeHistoryListItem, { item: hashlessWrap, index: 0, isHistoryList: true }),
    )
    expect(htmlHashless).not.toContain('view_on_block_explorer')
    expect(htmlHashless).not.toContain('View on block explorer')
  })

  it('renders a non-nested explorer anchor when a valid 32-byte transactionHash is present', () => {
    const completedWrap: CombinedBridgeTransaction = {
      type: 'wrap',
      paymentId: '1ef58d2c1b5acd02',
      tokenAmount: '1000000000',
      amountAfterFee: '995000000',
      feeAmount: '5000000',
      createdAt: '2026-12-04T00:00:00.000Z',
      destinationAddress: '0x1111111111111111111111111111111111111111',
      transactionHash: VALID_TX_HASH,
      status: UserTransactionDTO.status.SUCCESS,
      ootleChainId: baseSepolia.id,
    }
    const html = renderToStaticMarkup(
      React.createElement(BridgeHistoryListItem, { item: completedWrap, index: 0, isHistoryList: true }),
    )
    expect(html).toMatch(/view_on_block_explorer|View on block explorer/)
    expect(html).not.toMatch(/<button[^>]*>\s*<a\b/)
  })
})
