import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import type { BallRecord } from '../hooks/useMatchSocket'
import { BallFeed, MAX_VISIBLE_BALLS } from './BallFeed'

function makeBall(seq: number, overrides: Partial<BallRecord> = {}): BallRecord {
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
    ...overrides,
  }
}

describe('BallFeed & product-quality states', () => {
  const originalFetch = globalThis.fetch
  const originalWebSocket = globalThis.WebSocket

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    globalThis.WebSocket = originalWebSocket
    vi.restoreAllMocks()
  })

  it('3. renders a wicket ball with visually distinct treatment and WICKET text', () => {
    render(
      <BallFeed
        balls={[
          makeBall(1, { runsBatter: 4 }),
          makeBall(2, { isWicket: true, wicketType: 'bowled', runsBatter: 0 }),
        ]}
      />
    )

    const items = screen.getAllByTestId('ball-item')
    // Newest first: seq 2 (wicket) is index 0, seq 1 is index 1
    expect(items[0]).toHaveAttribute('data-wicket', 'true')
    expect(items[0].className).toContain('border-red-600')
    expect(items[0]).toHaveTextContent('WICKET (bowled)')
    expect(items[1]).toHaveAttribute('data-wicket', 'false')
  })

  it('4. does not render literal "null" when commentary is null', () => {
    render(<BallFeed balls={[makeBall(1, { commentary: null })]} />)
    expect(screen.queryByText(/null/i)).not.toBeInTheDocument()
  })

  it('5. caps rendered ball DOM nodes at MAX_VISIBLE_BALLS (50) when given 200 balls', () => {
    const manyBalls = Array.from({ length: 200 }, (_, i) => makeBall(i + 1))
    render(<BallFeed balls={manyBalls} />)

    const items = screen.getAllByTestId('ball-item')
    expect(items).toHaveLength(MAX_VISIBLE_BALLS)
  })

  it('6. renders distinguishable loading, empty, and error states', async () => {
    // Mock WebSocket so App doesn't open real sockets in jsdom
    globalThis.WebSocket = class {
      close() {}
    } as unknown as typeof WebSocket

    // Empty state on BallFeed
    const { unmount: unmountEmpty } = render(<BallFeed balls={[]} />)
    expect(screen.getByText("Match hasn't started yet")).toBeInTheDocument()
    unmountEmpty()

    // Loading state in App while /api/matches is pending
    globalThis.fetch = vi.fn().mockImplementation(
      () => new Promise(() => {})
    ) as unknown as typeof fetch

    const { unmount: unmountLoading } = render(<App />)
    expect(screen.getByText('Loading live match...')).toBeInTheDocument()
    unmountLoading()

    // Error state in App with retry button when /api/matches fails
    globalThis.fetch = vi.fn().mockRejectedValue(
      new Error('Network offline')
    ) as unknown as typeof fetch

    render(<App />)
    await waitFor(() => {
      expect(screen.getByText('Unable to load match')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
