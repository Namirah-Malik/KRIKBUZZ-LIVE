import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react'
import { decodeUserIdFromToken } from '../lib/jwtDecode'

export interface AuthUser {
  id: string
  email: string
  name: string
  role: 'FAN' | 'ADMIN'
}

interface AuthState {
  token: string | null
  user: AuthUser | null
}

interface AuthContextValue extends AuthState {
  setAuth: (token: string, user: AuthUser) => void
  logout: () => void
}

const STORAGE_KEY = 'krikbuzz_auth'

function isTokenUsable(token: string): boolean {
  if (!decodeUserIdFromToken(token)) return false
  try {
    const parts = token.trim().split('.')
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(
      base64.length + ((4 - (base64.length % 4)) % 4),
      '='
    )
    const payload = JSON.parse(atob(padded)) as { exp?: unknown }
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
      return false
    }
    return true
  } catch {
    return false
  }
}

function readStoredAuth(): AuthState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { token: null, user: null }
    const parsed = JSON.parse(raw) as Partial<AuthState>
    if (
      typeof parsed.token === 'string' &&
      isTokenUsable(parsed.token) &&
      parsed.user &&
      typeof parsed.user.id === 'string' &&
      typeof parsed.user.name === 'string'
    ) {
      return { token: parsed.token, user: parsed.user }
    }
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage parse errors
  }
  return { token: null, user: null }
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuthState] = useState<AuthState>(() => readStoredAuth())

  const setAuth = useCallback((token: string, user: AuthUser) => {
    setAuthState({ token, user })
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, user }))
    } catch {
      // Ignore storage write errors
    }
  }, [])

  const logout = useCallback(() => {
    setAuthState({ token: null, user: null })
    try {
      window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Ignore storage remove errors
    }
  }, [])

  return (
    <AuthContext.Provider value={{ ...auth, setAuth, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider')
  }
  return ctx
}
