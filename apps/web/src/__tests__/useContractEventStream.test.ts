import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useContractEventStream } from '../hooks/useContractEventStream'

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

it('falls back to SSE, scopes duplicate IDs to a ledger, and clears the wallet buffer', () => {
  let socket: Feed
  let source: Feed
  class Feed {
    onerror?: () => void
    onmessage?: (frame: { data: string }) => void
    close = vi.fn()
  }
  vi.stubGlobal('WebSocket', class extends Feed { constructor() { super(); socket = this } })
  vi.stubGlobal('EventSource', class extends Feed { constructor() { super(); source = this } })
  const { result, rerender } = renderHook(({ address }) => useContractEventStream({
    address, wsUrl: 'wss://example.test/events', sseUrl: '/events', rpcUrl: '',
  }), { initialProps: { address: 'buyer' } })
  act(() => socket.onerror?.())
  const deliver = (ledger: number) => source.onmessage?.({ data: JSON.stringify({
    event: { ledger, id: 'one', name: 'systempaused', data: {}, topics: [] },
  }) })
  act(() => { deliver(2); deliver(2); deliver(3) })
  expect(result.current.notifications.map(item => item.ledger)).toEqual([3, 2])
  rerender({ address: 'seller' })
  expect(source!.close).toHaveBeenCalled()
  expect(result.current.notifications).toEqual([])
  expect(result.current.activeToasts).toEqual([])
})
