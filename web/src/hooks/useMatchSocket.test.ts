import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMatchSocket, type BallRecord, type ChatMessageRecord } from './useMatchSocket'

function makeBall(seq: number): BallRecord {
  return {
    seq,
    innings: 1,
    overNumber: Math.floor((seq - 1) / 6),
    ballInOver: ((seq - 1) % 6) + 1,
    batsman: 'Aarav Kulkarni',
    bowler: 'Liam Mercer',
    runsBatter: 1,
    extrasType: 'NONE',
    extrasRuns: 0,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    commentary: null,
  }
}

/**
 * Hand-rolled minimal WebSocket mock that records every constructed URL,
 * lets tests simulate open, message, error, and close events synchronously
 * inside act(), and tracks instances in creation order.
 */
class MockWebSocket {
  static instances: MockWebSocket[] = []

  url: string
  readyState = 0
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null
  closedWith: { code?: number; reason?: string } | null = null

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  close(code?: number, reason?: string) {
    this.readyState = 3
    this.closedWith = { code, reason }
  }

  simulateOpen() {
    this.readyState = 1
    this.onopen?.(new Event('open'))
  }

  simulateBall(ball: BallRecord) {
    const payload = JSON.stringify({ type: 'ball', ...ball })
    this.onmessage?.(new MessageEvent('message', { data: payload }))
  }

  simulateChat(chat: ChatMessageRecord) {
    const payload = JSON.stringify({ type: 'chat', ...chat })
    this.onmessage?.(new MessageEvent('message', { data: payload }))
  }

  simulateCommentary(seq: number, commentary: string) {
    const payload = JSON.stringify({ type: 'commentary', seq, commentary })
    this.onmessage?.(new MessageEvent('message', { data: payload }))
  }

  simulateClose(code = 1006, reason = '') {
    this.readyState = 3
    this.onclose?.({ code, reason } as CloseEvent)
  }
}

describe('useMatchSocket', () => {
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    vi.useFakeTimers()
    MockWebSocket.instances = []
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
  })

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('1. connects with since=0 on mount and exposes 3 received balls in order', () => {
    const { result } = renderHook(() => useMatchSocket('demo'))

    expect(MockWebSocket.instances).toHaveLength(1)
    expect(MockWebSocket.instances[0].url).toContain('/ws?matchId=demo&since=0')
    expect(result.current.connectionStatus).toBe('connecting')

    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateBall(makeBall(1))
      MockWebSocket.instances[0].simulateBall(makeBall(2))
      MockWebSocket.instances[0].simulateBall(makeBall(3))
    })

    expect(result.current.connectionStatus).toBe('open')
    expect(result.current.balls.map((b) => b.seq)).toEqual([1, 2, 3])
  })

  it('2. ignores duplicate seq messages and logs a console.warn', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { result } = renderHook(() => useMatchSocket('demo'))

    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateBall(makeBall(1))
      MockWebSocket.instances[0].simulateBall(makeBall(2))
      MockWebSocket.instances[0].simulateBall(makeBall(2))
    })

    expect(result.current.balls.map((b) => b.seq)).toEqual([1, 2])
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it('3. sorts out-of-order ball messages ascending by seq', () => {
    const { result } = renderHook(() => useMatchSocket('demo'))

    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateBall(makeBall(5))
      MockWebSocket.instances[0].simulateBall(makeBall(2))
      MockWebSocket.instances[0].simulateBall(makeBall(4))
    })

    expect(result.current.balls.map((b) => b.seq)).toEqual([2, 4, 5])
  })

  it('4. on unexpected close, transitions to reconnecting and reconnects with since=<highest seq>', () => {
    const { result } = renderHook(() => useMatchSocket('demo'))

    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateBall(makeBall(1))
      MockWebSocket.instances[0].simulateBall(makeBall(4))
      MockWebSocket.instances[0].simulateClose(1006, 'Connection dropped')
    })

    expect(result.current.connectionStatus).toBe('reconnecting')
    expect(MockWebSocket.instances).toHaveLength(1)

    act(() => {
      vi.advanceTimersByTime(1000)
    })

    expect(MockWebSocket.instances).toHaveLength(2)
    expect(MockWebSocket.instances[1].url).toContain('/ws?matchId=demo&since=4')
  })

  it('5. uses exponential backoff on consecutive disconnects and resets to 1s after successful recovery', () => {
    const { result } = renderHook(() => useMatchSocket('demo'))

    // First disconnect -> 1000ms backoff
    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateClose(1006)
    })
    expect(result.current.connectionStatus).toBe('reconnecting')

    act(() => {
      vi.advanceTimersByTime(999)
    })
    expect(MockWebSocket.instances).toHaveLength(1)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(MockWebSocket.instances).toHaveLength(2)

    // Second consecutive disconnect (without opening) -> 2000ms backoff
    act(() => {
      MockWebSocket.instances[1].simulateClose(1006)
    })

    act(() => {
      vi.advanceTimersByTime(1999)
    })
    expect(MockWebSocket.instances).toHaveLength(2)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(MockWebSocket.instances).toHaveLength(3)

    // Successful reconnect resets backoff back to 1000ms
    act(() => {
      MockWebSocket.instances[2].simulateOpen()
    })
    expect(result.current.connectionStatus).toBe('open')

    // Third disconnect -> back to 1000ms
    act(() => {
      MockWebSocket.instances[2].simulateClose(1006)
    })

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(MockWebSocket.instances).toHaveLength(4)
  })

  it('6. sets connectionStatus to closed with lastError and stops retrying on client-rejection close code', () => {
    const { result } = renderHook(() => useMatchSocket('bad-match'))

    act(() => {
      MockWebSocket.instances[0].simulateClose(4001, 'Invalid since query parameter')
    })

    expect(result.current.connectionStatus).toBe('closed')
    expect(result.current.lastError).toBe('Invalid since query parameter')

    act(() => {
      vi.advanceTimersByTime(30000)
    })
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('7. cancels pending reconnect timer and does not reconnect after unmount', () => {
    const { unmount } = renderHook(() => useMatchSocket('demo'))

    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateClose(1006)
    })
    expect(MockWebSocket.instances).toHaveLength(1)

    unmount()

    act(() => {
      vi.advanceTimersByTime(30000)
    })
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('8. handles interleaved chat and ball messages independently on the same socket', () => {
    const { result } = renderHook(() => useMatchSocket('demo'))

    const chat1: ChatMessageRecord = {
      id: 'c1',
      matchId: 'demo',
      userId: 'u1',
      userName: 'Fan One',
      text: 'Nice shot!',
      createdAt: '2026-12-25T06:00:00.000Z',
    }
    const chat2: ChatMessageRecord = {
      id: 'c2',
      matchId: 'demo',
      userId: 'u2',
      userName: 'Fan Two',
      text: 'What a six!',
      createdAt: '2026-12-25T06:00:02.000Z',
    }

    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateBall(makeBall(1))
      MockWebSocket.instances[0].simulateChat(chat1)
      MockWebSocket.instances[0].simulateBall(makeBall(2))
      MockWebSocket.instances[0].simulateChat(chat2)
    })

    expect(result.current.balls.map((b) => b.seq)).toEqual([1, 2])
    expect(result.current.chatMessages).toEqual([chat1, chat2])
  })

  it('9. updates matching ball commentary in place when commentary patch message arrives', () => {
    const { result } = renderHook(() => useMatchSocket('demo'))

    act(() => {
      MockWebSocket.instances[0].simulateOpen()
      MockWebSocket.instances[0].simulateBall(makeBall(1))
      MockWebSocket.instances[0].simulateBall(makeBall(2))
    })

    expect(result.current.balls).toHaveLength(2)
    expect(result.current.balls[0].commentary).toBeNull()

    act(() => {
      MockWebSocket.instances[0].simulateCommentary(1, 'Tidy single to deep square.')
    })

    expect(result.current.balls).toHaveLength(2)
    expect(result.current.balls[0].commentary).toBe('Tidy single to deep square.')
    expect(result.current.balls[1].commentary).toBeNull()
  })
})
