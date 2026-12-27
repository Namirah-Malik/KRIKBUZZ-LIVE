import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InningsSummaryCard } from './InningsSummaryCard'

describe('InningsSummaryCard', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('renders nothing during innings 1 without fetching', () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const { container } = render(
      <InningsSummaryCard matchId="demo" currentInnings={1} />
    )
    expect(container.firstChild).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('renders the wrap-up card when a completed innings summary is returned', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        innings: 63,
        summary: 'Innings 63: India scored 145/4 in 20.0 overs.',
      }),
    }) as unknown as typeof fetch

    render(<InningsSummaryCard matchId="demo" currentInnings={64} />)

    await waitFor(() => {
      expect(screen.getByText('Innings 63 wrap-up')).toBeInTheDocument()
    })
    expect(
      screen.getByText('Innings 63: India scored 145/4 in 20.0 overs.')
    ).toBeInTheDocument()
  })

  it('gracefully renders nothing on initial load when summary returns 404', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Innings summary not found' }),
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const { container } = render(
      <InningsSummaryCard matchId="demo" currentInnings={64} />
    )

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/matches/demo/innings/63/summary')
    )
    expect(container.firstChild).toBeNull()
  })

  it('fetches and displays the new summary when currentInnings advances live', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          innings: 63,
          summary: 'Innings 63: India scored 145/4 in 20.0 overs.',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          innings: 64,
          summary: 'Innings 64: Australia scored 150/6 in 20.0 overs.',
        }),
      })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const { rerender } = render(
      <InningsSummaryCard matchId="demo" currentInnings={64} />
    )

    await waitFor(() => {
      expect(screen.getByText('Innings 63 wrap-up')).toBeInTheDocument()
    })

    rerender(<InningsSummaryCard matchId="demo" currentInnings={65} />)

    await waitFor(() => {
      expect(screen.getByText('Innings 64 wrap-up')).toBeInTheDocument()
    })
    expect(
      screen.getByText('Innings 64: Australia scored 150/6 in 20.0 overs.')
    ).toBeInTheDocument()
  })
})
