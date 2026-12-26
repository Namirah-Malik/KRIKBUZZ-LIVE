import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { AuthProvider, type AuthUser } from '../context/AuthContext'
import { AuthPanel } from './AuthPanel'

function makeJwt(userId: string): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(
    JSON.stringify({ userId, role: 'FAN', exp: Math.floor(Date.now() / 1000) + 3600 })
  )
  return `${header}.${payload}.sig`
}

const sampleUser: AuthUser = {
  id: 'user-123',
  email: 'fan@example.com',
  name: 'Cricket Fan',
  role: 'FAN',
}

describe('AuthPanel & Auth persistence', () => {
  const originalFetch = globalThis.fetch
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    globalThis.WebSocket = originalWebSocket
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('1. successful signup stores token and transitions to logged-in view', async () => {
    const token = makeJwt(sampleUser.id)
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ token, user: sampleUser }),
    }) as unknown as typeof fetch

    render(
      <AuthProvider>
        <AuthPanel />
      </AuthProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /Need an account\? Sign up/i }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cricket Fan' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'fan@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))

    await waitFor(() => {
      expect(screen.getByText('Signed in as')).toBeInTheDocument()
      expect(screen.getByText('Cricket Fan')).toBeInTheDocument()
    })
    expect(window.localStorage.getItem('krikbuzz_auth')).toContain(token)
  })

  it('2. signup with duplicate email shows specific email already exists message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: 'An account with this email already exists' }),
    }) as unknown as typeof fetch

    render(
      <AuthProvider>
        <AuthPanel />
      </AuthProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /Need an account\? Sign up/i }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cricket Fan' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'fan@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))

    await waitFor(() => {
      expect(
        screen.getByText('An account with this email already exists')
      ).toBeInTheDocument()
    })
  })

  it('3. signup with invalid email or short password shows specific validation message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'Invalid email format' }),
    }) as unknown as typeof fetch

    render(
      <AuthProvider>
        <AuthPanel />
      </AuthProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /Need an account\? Sign up/i }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cricket Fan' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bad-email' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))

    expect(
      screen.getByText('Password must be at least 8 characters')
    ).toBeInTheDocument()

    // Fix password length so backend 400 email validation surfaces inline
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longenough123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))

    await waitFor(() => {
      expect(screen.getByText('Invalid email format')).toBeInTheDocument()
    })
  })

  it('4. successful login stores token and transitions to logged-in view', async () => {
    const token = makeJwt(sampleUser.id)
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ token, user: sampleUser }),
    }) as unknown as typeof fetch

    render(
      <AuthProvider>
        <AuthPanel />
      </AuthProvider>
    )

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'fan@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))

    await waitFor(() => {
      expect(screen.getByText('Cricket Fan')).toBeInTheDocument()
    })
    expect(window.localStorage.getItem('krikbuzz_auth')).toContain(token)
  })

  it('5. login with wrong credentials shows identical generic Invalid email or password message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Invalid email or password' }),
    }) as unknown as typeof fetch

    render(
      <AuthProvider>
        <AuthPanel />
      </AuthProvider>
    )

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'wrong@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrongpass' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }))

    await waitFor(() => {
      expect(screen.getByText('Invalid email or password')).toBeInTheDocument()
    })
  })

  it('6. logging out clears auth state and returns to logged-out view', async () => {
    const token = makeJwt(sampleUser.id)
    window.localStorage.setItem(
      'krikbuzz_auth',
      JSON.stringify({ token, user: sampleUser })
    )

    render(
      <AuthProvider>
        <AuthPanel />
      </AuthProvider>
    )

    expect(screen.getByText('Cricket Fan')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect(screen.getByRole('button', { name: 'Log In' })).toBeInTheDocument()
    expect(window.localStorage.getItem('krikbuzz_auth')).toBeNull()
  })

  it('7. previously stored valid token in localStorage restores logged-in state on load', () => {
    const token = makeJwt(sampleUser.id)
    window.localStorage.setItem(
      'krikbuzz_auth',
      JSON.stringify({ token, user: sampleUser })
    )

    render(
      <AuthProvider>
        <AuthPanel />
      </AuthProvider>
    )

    expect(screen.getByText('Signed in as')).toBeInTheDocument()
    expect(screen.getByText('Cricket Fan')).toBeInTheDocument()
  })

  it('8. confirms NO paste-token UI exists anywhere in rendered App', () => {
    globalThis.WebSocket = class {
      close() {}
    } as unknown as typeof WebSocket
    globalThis.fetch = vi.fn().mockImplementation(
      () => new Promise(() => {})
    ) as unknown as typeof fetch

    const { container } = render(<App />)
    expect(container.textContent).not.toMatch(/paste token/i)
    expect(screen.queryByPlaceholderText(/paste.*token/i)).not.toBeInTheDocument()
  })
})
