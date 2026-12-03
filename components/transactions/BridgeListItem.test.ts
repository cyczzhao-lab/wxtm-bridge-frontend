import { describe, expect, it, vi } from 'vitest'
import { SkipOnError } from './BridgeListItem'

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
