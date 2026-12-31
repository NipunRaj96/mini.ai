/**
 * Token-backed auth state: a thin React context around api.ts's login/signup/
 * logout/me calls and token storage. No routing here — that's the route guard's job
 * component; this just answers "who is signed in" and exposes the actions.
 */
import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from 'react'
import { isOutage } from './outage'
import { AuthError, apiFetch, clearTokens, getRefreshToken, refreshAccessToken, setTokens, type TokenPair } from './api'

export interface User {
  id: string
  email: string
  created_at: string
}

export interface AuthContextValue {
  user: User | null
  isAuthenticated: boolean
  isLoading: boolean
  login: (email: string, password: string) => Promise<void>
  signup: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

async function establishSession(tokens: TokenPair): Promise<User> {
  setTokens(tokens)
  return apiFetch<User>('/api/v1/auth/me')
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    // The access token lives only in memory, so a hard refresh loses it.
    // If a refresh token survived in localStorage, use it to restore the
    // session instead of forcing a re-login on every page load.
    if (!getRefreshToken()) {
      setIsLoading(false)
      return
    }
    let cancelled = false
    // Shared, deduplicated refresh: a second caller (React's dev double-mount, another
    // request that hit a 401) reuses this one instead of spending the token twice.
    // A failure that isn't "session over" is retried, so a server that's waking up or
    // a brief network drop doesn't sign the user out.
    const restore = async () => {
      for (const wait of [0, 1000, 2500, 5000]) {
        if (wait) await new Promise((r) => setTimeout(r, wait))
        if (cancelled) return
        try {
          await refreshAccessToken()
          const me = await apiFetch<User>('/api/v1/auth/me')
          if (!cancelled) setUser(me)
          return
        } catch (err) {
          // Session over, or the whole service is out: retrying won't change that.
          if (err instanceof AuthError || isOutage()) return
        }
      }
    }
    void restore().finally(() => !cancelled && setIsLoading(false))
    return () => {
      cancelled = true
    }
  }, [])

  async function login(email: string, password: string) {
    const tokens = await apiFetch<TokenPair>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    setUser(await establishSession(tokens))
  }

  async function signup(email: string, password: string) {
    const tokens = await apiFetch<TokenPair>('/api/v1/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    setUser(await establishSession(tokens))
  }

  async function logout() {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' })
    } finally {
      clearTokens()
      setUser(null)
    }
  }

  const value: AuthContextValue = {
    user,
    isAuthenticated: user != null,
    isLoading,
    login,
    signup,
    logout,
  }

  return createElement(AuthContext.Provider, { value }, children)
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
