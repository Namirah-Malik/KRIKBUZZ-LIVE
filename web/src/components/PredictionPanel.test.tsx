import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BallRecord } from '../hooks/useMatchSocket'
import { PredictionPanel } from './PredictionPanel'

function makeBall(overNumber: number, seq = 1): BallRecord {
  return {
    seq,
    innings: 1,
    overNumber,
    ballInOver: 1,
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

describe('PredictionPanel', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('1. submitting a valid prediction shows confirmation message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        id: 'pred-1',
        matchId: 'demo',
        userId: 'u1',
        innings: 1,
        overNumber: 1,
        bucket: '6-10',
        createdAt: new Date().toISOString(),
      }),
    }) as unknown as typeof fetch

    render(
      <PredictionPanel
        matchId="demo"
        currentInnings={1}
        balls={[makeBall(0, 1)]}
        token="valid.jwt.token"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Lock Prediction (6-10)' }))

    await waitFor(() => {
      expect(
        screen.getByText('Prediction locked in for over 1')
      ).toBeInTheDocument()
    })
  })

  it('2. 409 already predicted shows that specific message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'You have already predicted for this over',
      }),
    }) as unknown as typeof fetch

    render(
      <PredictionPanel
        matchId="demo"
        currentInnings={1}
        balls={[makeBall(0, 1)]}
        token="valid.jwt.token"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Lock Prediction (6-10)' }))

    await waitFor(() => {
      expect(
        screen.getByText('You have already predicted for this over')
      ).toBeInTheDocument()
    })
  })

  it('3. 409 over already started shows that specific, distinct message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'This over has already started; predictions are locked.',
      }),
    }) as unknown as typeof fetch

    render(
      <PredictionPanel
        matchId="demo"
        currentInnings={1}
        balls={[makeBall(0, 1)]}
        token="valid.jwt.token"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Lock Prediction (6-10)' }))

    await waitFor(() => {
      expect(
        screen.getByText('This over has already started; predictions are locked.')
      ).toBeInTheDocument()
    })
  })

  it('4. disables/hides form when ball feed indicates target over has already started', () => {
    render(
      <PredictionPanel
        matchId="demo"
        currentInnings={1}
        balls={[makeBall(0, 1), makeBall(1, 2)]}
        token="valid.jwt.token"
        targetOverOverride={1}
      />
    )

    expect(
      screen.getByText('Predictions locked for this over')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Lock Prediction/i })
    ).not.toBeInTheDocument()
  })

  it('5. while logged out, shows Log in to predict prompt instead of submit button without calling fetch', () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch

    render(
      <PredictionPanel
        matchId="demo"
        currentInnings={1}
        balls={[]}
        token=""
      />
    )

    expect(screen.getByText('Log in to predict')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Lock Prediction/i })
    ).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('6. logging out after submitting a prediction hides confirmation and history, showing only Log in to predict', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        id: 'pred-logout-1',
        matchId: 'demo',
        userId: 'u1',
        innings: 1,
        overNumber: 1,
        bucket: '6-10',
        createdAt: new Date().toISOString(),
      }),
    }) as unknown as typeof fetch

    const { rerender } = render(
      <PredictionPanel
        matchId="demo"
        currentInnings={1}
        balls={[makeBall(0, 1)]}
        token="valid.jwt.token"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Lock Prediction (6-10)' }))

    await waitFor(() => {
      expect(
        screen.getByText('Prediction locked in for over 1')
      ).toBeInTheDocument()
    })
    expect(screen.getByText('Your Predictions')).toBeInTheDocument()

    // Simulate logging out
    rerender(
      <PredictionPanel
        matchId="demo"
        currentInnings={1}
        balls={[makeBall(0, 1)]}
        token=""
      />
    )

    expect(screen.getByText('Log in to predict')).toBeInTheDocument()
    expect(
      screen.queryByText('Prediction locked in for over 1')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Your Predictions')).not.toBeInTheDocument()
  })
})
