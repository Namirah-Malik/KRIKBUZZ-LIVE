import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLeaderboard } from './useLeaderboard'

describe('useLeaderboard', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('6. fetches once immediately on mount and exposes the leaderboard result', async () => {
    const entries = [{ userId: 'u1', name: 'Alice', totalPoints: 10, rank: 1 }]
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ leaderboard: entries }),
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const { result } = renderHook(() => useLeaderboard('demo'))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      await Promise.resolve()
    })

    expect(result.current.leaderboard).toEqual(entries)
    expect(result.current.isLoading).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('7. isLoading is true before first response arrives and false after', async () => {
    let resolveFetch!: (value: unknown) => void
    const pendingFetch = new Promise((resolve) => {
      resolveFetch = resolve
    })
    globalThis.fetch = vi.fn().mockReturnValue(pendingFetch) as unknown as typeof fetch

    const { result } = renderHook(() => useLeaderboard('demo'))
    expect(result.current.isLoading).toBe(true)

    await act(async () => {
      resolveFetch({
        ok: true,
        json: async () => ({ leaderboard: [] }),
      })
      await Promise.resolve()
    })

    expect(result.current.isLoading).toBe(false)
    expect(result.current.leaderboard).toEqual([])
  })

  it('8. on fetch error, populates error and sets isLoading to false', async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error('Network down')) as unknown as typeof fetch

    const { result } = renderHook(() => useLeaderboard('demo'))

    await act(async () => {
      await Promise.resolve()
    })

    expect(result.current.isLoading).toBe(false)
    expect(result.current.error).toBe('Network down')
  })

  it('9. unmounting clears the polling interval so no further fetch calls occur', async () => {
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ leaderboard: [] }),
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const { unmount } = renderHook(() => useLeaderboard('demo'))
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    unmount()
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1)

    await act(async () => {
      vi.advanceTimersByTime(30000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
