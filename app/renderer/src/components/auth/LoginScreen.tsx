import React, { useContext, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthContext } from '../../App'
import type { Account } from '../../types'

// ---------------------------------------------------------------------------
// Google "G" logo SVG
// ---------------------------------------------------------------------------

function GoogleLogo(): React.ReactElement {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// LoginScreen
// ---------------------------------------------------------------------------

export default function LoginScreen(): React.ReactElement {
  const { setAccount } = useContext(AuthContext)
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSignIn(): Promise<void> {
    setLoading(true)
    setError(null)
    try {
      const result = await window.sync.auth.login()
      if (result.success && result.user) {
        setAccount(result.user as Account)
        navigate('/inbox', { replace: true })
      } else {
        setError(result.error ?? 'Sign-in failed. Please try again.')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex h-screen flex-col items-center justify-center bg-gray-950 px-4">
      {/* Logo / wordmark */}
      <div className="mb-10 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-600 shadow-lg shadow-blue-900/50">
          <svg
            className="h-9 w-9 text-white"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M21.75 9v.906a2.25 2.25 0 0 1-1.183 1.981l-6.478 3.488M2.25 9v.906a2.25 2.25 0 0 0 1.183 1.981l6.478 3.488m8.839 2.51-4.66-2.51m0 0-1.023-.55a2.25 2.25 0 0 0-2.134 0l-1.022.55m0 0-4.661 2.51m16.5 1.615a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V8.844a2.25 2.25 0 0 1 1.183-1.981l7.5-4.039a2.25 2.25 0 0 1 2.134 0l7.5 4.039a2.25 2.25 0 0 1 1.183 1.98V19.5Z"
            />
          </svg>
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-white">Sync</h1>
        <p className="mt-2 text-sm text-gray-500">AI-powered Gmail, right on your desktop</p>
      </div>

      {/* Card */}
      <div className="w-full max-w-sm rounded-2xl border border-gray-800 bg-gray-900 p-8 shadow-xl">
        <h2 className="mb-1 text-lg font-semibold text-gray-100">Welcome back</h2>
        <p className="mb-6 text-sm text-gray-500">
          Sign in with your Google account to get started.
        </p>

        {/* Error */}
        {error && (
          <div className="mb-4 rounded-lg border border-red-700/40 bg-red-900/20 px-4 py-3 text-sm text-red-400">
            {error}
          </div>
        )}

        {/* Sign-in button */}
        <button
          onClick={() => { void handleSignIn() }}
          disabled={loading}
          className="flex w-full items-center justify-center gap-3 rounded-xl border border-gray-700 bg-gray-800 px-4 py-3 text-sm font-medium text-gray-200 shadow-sm transition hover:border-gray-600 hover:bg-gray-750 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? (
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-gray-500 border-t-white" />
          ) : (
            <GoogleLogo />
          )}
          {loading ? 'Opening browser…' : 'Sign in with Google'}
        </button>

        <p className="mt-6 text-center text-xs text-gray-700">
          Your data stays on your device. Sync only reads your Gmail
          to organize it — it never stores your emails on any server.
        </p>
      </div>

      {/* Version */}
      <p className="mt-8 text-xs text-gray-800">Sync v0.1.0</p>
    </div>
  )
}
