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
})
