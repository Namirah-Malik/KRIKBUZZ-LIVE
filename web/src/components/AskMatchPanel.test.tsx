import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AskMatchPanel } from './AskMatchPanel'

describe('AskMatchPanel', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('1. submitted question shows the real { answer } response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ answer: 'Rohan Deshmukh is the top scorer with 445 runs.' }),
    }) as unknown as typeof fetch

    render(<AskMatchPanel matchId="demo" token="valid.jwt.token" />)

    fireEvent.change(
      screen.getByPlaceholderText(/Ask about scores, wickets, or players/i),
      { target: { value: 'Who is the top scorer?' } }
    )
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))

    await waitFor(() => {
      expect(
        screen.getByText('Rohan Deshmukh is the top scorer with 445 runs.')
      ).toBeInTheDocument()
    })
  })

  it('2. suggested-question chip click auto-submits that question', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ answer: '142/4 after 16.3 overs.' }),
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    render(<AskMatchPanel matchId="demo" token="valid.jwt.token" />)

    fireEvent.click(screen.getByRole('button', { name: "What's the current score?" }))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.getByText('142/4 after 16.3 overs.')).toBeInTheDocument()
    })
  })

  it('3. logged-out state shows Log in to ask prompt', () => {
    render(<AskMatchPanel matchId="demo" token="" />)
    expect(screen.getByText('Log in to ask')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask' })).not.toBeInTheDocument()
  })

  it('4. slow/pending response shows a loading indicator', async () => {
    globalThis.fetch = vi.fn().mockImplementation(
      () => new Promise(() => {})
    ) as unknown as typeof fetch

    render(<AskMatchPanel matchId="demo" token="valid.jwt.token" />)

    fireEvent.click(screen.getByRole('button', { name: "Who's the top scorer?" }))

    expect(screen.getByText('Checking match stats...')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Asking...' })).toBeDisabled()
  })
})
