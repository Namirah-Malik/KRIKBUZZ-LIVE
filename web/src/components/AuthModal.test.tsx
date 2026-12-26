import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { AuthProvider, type AuthUser } from '../context/AuthContext'
import { AuthModal } from './AuthModal'

function makeJwt(userId: string): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(
    JSON.stringify({ userId, role: 'FAN', exp: Math.floor(Date.now() / 1000) + 3600 })
  )
  return `${header}.${payload}.sig`
}

const sampleUser: AuthUser = {
  id: 'modal-user-1',
  email: 'modal@example.com',
  name: 'Modal Fan',
  role: 'FAN',
}

describe('AuthModal & single-page navigation', () => {
  const originalFetch = globalThis.fetch
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    window.localStorage.clear()
    globalThis.WebSocket = class {
      close() {}
    } as unknown as typeof WebSocket
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('/api/matches/demo/leaderboard')) {
        return { ok: true, status: 200, json: async () => ({ leaderboard: [] }) }
      }
      if (String(url).includes('/api/matches')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            matches: [
              {
                id: 'demo',
                status: 'LIVE',
                teamA: 'India',
                teamB: 'Australia',
                oversLimit: 20,
                currentInnings: 1,
                scoreboard: {
                  totalRuns: 10,
                  wickets: 0,
                  legalBallsBowled: 6,
                  oversDisplay: '1.0',
                  runRate: 10,
                },
              },
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    globalThis.WebSocket = originalWebSocket
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('1. renders all sections simultaneously with anchor links pointing to section ids', async () => {
    render(<App />)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'India vs Australia' })).toBeInTheDocument()
    })

    expect(screen.getByRole('link', { name: 'Match Centre' })).toHaveAttribute('href', '#match-centre')
    expect(screen.getByRole('link', { name: 'Predictions' })).toHaveAttribute('href', '#predictions')
    expect(screen.getByRole('link', { name: 'Fan Room' })).toHaveAttribute('href', '#fan-room')

    expect(document.getElementById('match-centre')).toBeInTheDocument()
    expect(document.getElementById('predictions')).toBeInTheDocument()
    expect(document.getElementById('fan-room')).toBeInTheDocument()
    expect(screen.getByText('Predict Next Over')).toBeInTheDocument()
    expect(screen.getByText('Live Chat')).toBeInTheDocument()
  })

  it('2. opens AuthModal when clicking Sign In in the top nav', () => {
    render(<App />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('3. opens AuthModal when a logged-out fan clicks into the chat input or a prediction bucket', async () => {
    render(<App />)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'India vs Australia' })).toBeInTheDocument()
    })

    // Click into gated chat input
    fireEvent.click(screen.getByLabelText('Sign in to chat'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    // Close modal via × button
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Click a gated prediction bucket button
    fireEvent.click(screen.getByRole('button', { name: '6-10' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('4. closes AuthModal on backdrop click and on × button', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <AuthProvider>
        <AuthModal isOpen={true} onClose={onClose} />
      </AuthProvider>
    )

    fireEvent.click(screen.getByTestId('auth-modal-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(1)

    rerender(
      <AuthProvider>
        <AuthModal isOpen={true} onClose={onClose} />
      </AuthProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('5. closes AuthModal automatically on successful login', async () => {
    const token = makeJwt(sampleUser.id)
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ token, user: sampleUser }),
    }) as unknown as typeof fetch

    const onClose = vi.fn()
    render(
      <AuthProvider>
        <AuthModal isOpen={true} onClose={onClose} />
      </AuthProvider>
    )

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'modal@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })
})
