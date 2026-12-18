import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { computeAccruedAt, computeRunwayMs, useStreamingChannel } from '../hooks/useStreamingChannel'

afterEach(() => vi.restoreAllMocks())

const state = {
  channelId: 'one', direction: 'outgoing', counterparty: 'merchant',
  lastLedgerTimestamp: 100, ratePerSecond: 9_007_199_254_740_993n,
  claimedAmount: 1n, depositCap: 10n ** 20n, sequenceNumber: 1n, status: 'active',
} as const

it('interpolates whole ledger seconds exactly above Number.MAX_SAFE_INTEGER', () => {
  expect(computeAccruedAt(state, 103999)).toBe(27_021_597_764_222_980n)
})

it('clamps a depleted channel and leaves a zero-rate balance unchanged', () => {
  const empty = { ...state, depositCap: 0n }
  expect(computeAccruedAt(empty, 103000)).toBe(0n)
  expect(computeRunwayMs(empty, 0n)).toBe(0)
  const idle = { ...state, ratePerSecond: 0n }
  expect(computeAccruedAt(idle, 103000)).toBe(1n)
  expect(computeRunwayMs(idle, 1n)).toBe(Infinity)
})

it('pauses display interpolation when hidden and catches up on resume', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100000)
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const fetchChannelState = vi.fn().mockResolvedValue(state)
  const { result } = renderHook(() => useStreamingChannel('one', { fetchChannelState }))
  await waitFor(() => expect(result.current.snapshot?.accrued).toBe(1n))
  visibility.mockReturnValue('hidden')
  act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  clock.mockReturnValue(103000)
  expect(result.current.isPaused).toBe(true)
  expect(result.current.snapshot?.accrued).toBe(1n)
  visibility.mockReturnValue('visible')
  act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  expect(result.current.isPaused).toBe(false)
  expect(result.current.snapshot?.accrued).toBe(27_021_597_764_222_980n)
})
