import { useState, type FormEvent } from 'react'
import { useAuth, type AuthUser } from '../context/AuthContext'

type AuthMode = 'login' | 'signup'

interface FieldErrors {
  name?: string
  email?: string
  password?: string
  form?: string
}

function getApiBaseUrl(): string {
  return (
    (import.meta.env.VITE_API_URL as string | undefined) ??
    'http://localhost:4000'
  ).replace(/\/+$/, '')
}

function mapValidationErrorToField(message: string): FieldErrors {
  const lower = message.toLowerCase()
  if (lower.includes('email')) return { email: message }
  if (lower.includes('password')) return { password: message }
  if (lower.includes('name')) return { name: message }
  return { form: message }
}

interface AuthPanelProps {
  onClose?: () => void
}

export function AuthPanel({ onClose }: AuthPanelProps) {
  const { user, setAuth, logout } = useAuth()
  const [mode, setMode] = useState<AuthMode>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  if (user) {
    return (
      <section
        aria-label="Account"
        className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"
      >
        <div className="text-sm">
          <span className="text-slate-500">Signed in as </span>
          <span className="font-semibold text-slate-900">{user.name}</span>
        </div>
        <button
          type="button"
          onClick={logout}
          className="min-h-[36px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Log out
        </button>
      </section>
    )
  }

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode)
    setErrors({})
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return

    const clientErrors: FieldErrors = {}
    if (mode === 'signup' && !name.trim()) {
      clientErrors.name = 'Name is required'
    }
    if (!email.trim()) {
      clientErrors.email = 'Email is required'
    }
    if (mode === 'signup' && password.length < 8) {
      clientErrors.password = 'Password must be at least 8 characters'
    } else if (mode === 'login' && !password) {
      clientErrors.password = 'Password is required'
    }

    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors)
      return
    }

    setErrors({})
    setIsSubmitting(true)

    try {
      const endpoint =
        mode === 'signup' ? '/api/auth/signup' : '/api/auth/login'
      const body =
        mode === 'signup'
          ? { name: name.trim(), email: email.trim(), password }
          : { email: email.trim(), password }

      const res = await fetch(`${getApiBaseUrl()}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      const data = (await res.json().catch(() => ({}))) as {
        token?: string
        user?: AuthUser
        error?: string
      }

      if (res.status === 400 && data.error) {
        setErrors(mapValidationErrorToField(data.error))
        return
      }

      if (res.status === 409) {
        setErrors({
          email: data.error ?? 'An account with this email already exists',
        })
        return
      }

      if (res.status === 401) {
        // Preserve backend's generic anti-enumeration message verbatim.
        setErrors({ form: data.error ?? 'Invalid email or password' })
        return
      }

      if (!res.ok || !data.token || !data.user) {
        setErrors({ form: data.error ?? 'Authentication failed' })
        return
      }

      setAuth(data.token, data.user)
      setName('')
      setEmail('')
      setPassword('')
    } catch {
      setErrors({ form: 'Network error. Please try again.' })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <section
      id="auth-panel"
      aria-label="Authentication"
      className="w-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          {mode === 'login' ? 'Log In' : 'Sign Up'}
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
            className="text-left text-xs font-medium text-blue-700 hover:underline"
          >
            {mode === 'login'
              ? 'Need an account? Sign up'
              : 'Already have an account? Log in'}
          </button>
          {onClose && (
            <button
              type="button"
              aria-label="Close modal"
              onClick={onClose}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lg font-semibold text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-900"
            >
              ×
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-3">
        {mode === 'signup' && (
          <div>
            <label
              htmlFor="auth-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Name
            </label>
            <input
              id="auth-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            {errors.name && (
              <p role="alert" className="mt-1 text-xs text-red-600">
                {errors.name}
              </p>
            )}
          </div>
        )}

        <div>
          <label
            htmlFor="auth-email"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
          {errors.email && (
            <p role="alert" className="mt-1 text-xs text-red-600">
              {errors.email}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="auth-password"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Password
          </label>
          <input
            id="auth-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
          {errors.password && (
            <p role="alert" className="mt-1 text-xs text-red-600">
              {errors.password}
            </p>
          )}
        </div>

        {errors.form && (
          <p role="alert" className="text-xs font-medium text-red-600">
            {errors.form}
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="min-h-[42px] w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {isSubmitting
            ? 'Please wait...'
            : mode === 'login'
              ? 'Log In'
              : 'Create Account'}
        </button>
      </form>
    </section>
  )
}
