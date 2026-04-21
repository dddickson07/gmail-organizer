import React, { useEffect, useState } from 'react'
import {
  HashRouter as Router,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useParams,
} from 'react-router-dom'
import LoginScreen from './components/auth/LoginScreen'
import AppShell from './components/layout/AppShell'
import InboxView from './components/inbox/InboxView'
import { ComposeView } from './components/compose/ComposeView'
import { SettingsView } from './components/settings/SettingsView'
import type { Account } from './types'
import type { AppSettings, Memory } from './components/settings/SettingsView'
import type { SendPayload } from './components/compose/ComposeView'

// ---------------------------------------------------------------------------
// Auth context
// ---------------------------------------------------------------------------

export interface AuthContextValue {
  account: Account | null
  setAccount: (account: Account | null) => void
}

export const AuthContext = React.createContext<AuthContextValue>({
  account: null,
  setAccount: () => undefined,
})

// ---------------------------------------------------------------------------
// Route guard
// ---------------------------------------------------------------------------

function RequireAuth({ children }: { children: React.ReactNode }): React.ReactElement {
  const { account } = React.useContext(AuthContext)
  if (!account) return <Navigate to="/login" replace />
  return <>{children}</>
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export default function App(): React.ReactElement {
  const [account, setAccount] = useState<Account | null>(null)
  const [checking, setChecking] = useState(true)

  // Check persisted auth state on mount
  useEffect(() => {
    window.sync.auth
      .status()
      .then((status) => {
        if (status.isLoggedIn && status.user) {
          setAccount(status.user as Account)
        }
      })
      .catch(console.error)
      .finally(() => setChecking(false))
  }, [])

  if (checking) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-900">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-600 border-t-blue-500" />
      </div>
    )
  }

  return (
    <AuthContext.Provider value={{ account, setAccount }}>
      <Router>
        <Routes>
          {/* Public */}
          <Route path="/login" element={<LoginScreen />} />

          {/* Protected — wrapped in AppShell */}
          <Route
            element={
              <RequireAuth>
                <AppShell />
              </RequireAuth>
            }
          >
            <Route path="/inbox" element={<InboxView />} />
            <Route path="/compose/:threadId?" element={<ComposeRoute />} />
            <Route path="/settings" element={<SettingsRoute account={account} setAccount={setAccount} />} />
            {/* Default redirect */}
            <Route index element={<Navigate to="/inbox" replace />} />
            <Route path="*" element={<Navigate to="/inbox" replace />} />
          </Route>
        </Routes>
      </Router>
    </AuthContext.Provider>
  )
}

// ---------------------------------------------------------------------------
// Compose route wrapper — supplies required props with sensible defaults
// ---------------------------------------------------------------------------

function ComposeRoute(): React.ReactElement {
  const { threadId } = useParams<{ threadId?: string }>()
  const navigate = useNavigate()

  const handleSend = async (payload: SendPayload): Promise<void> => {
    console.log('[ComposeRoute] onSend', payload)
    // Create and immediately send a draft via IPC
    try {
      const to = payload.to[0] ?? ''
      const draft = await window.sync.gmail.createDraft(to, payload.subject, payload.body) as { id: string }
      await window.sync.gmail.sendDraft(draft.id)
    } catch (err) {
      console.error('[ComposeRoute] send failed', err)
    }
  }

  const handleClose = (): void => {
    navigate(-1)
  }

  return (
    <div className="flex h-full items-center justify-center bg-gray-900 p-8">
      <ComposeView
        threadId={threadId}
        onSend={handleSend}
        onClose={handleClose}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Settings route wrapper — supplies required props with sensible defaults
// ---------------------------------------------------------------------------

interface SettingsRouteProps {
  account: Account | null
  setAccount: (account: Account | null) => void
}

const DEFAULT_SETTINGS: AppSettings = {
  anthropicApiKey: '',
  geminiApiKey: '',
  writingTone: 'casual',
  writingLength: 'medium',
  recruitingSheetId: '',
  recruitingSheetName: '',
}

function SettingsRoute({ account, setAccount }: SettingsRouteProps): React.ReactElement {
  const [memories, setMemories] = useState<Memory[]>([])

  const handleSave = async (updated: AppSettings): Promise<void> => {
    console.log('[SettingsRoute] onSave', updated)
    // Persist to electron-store via a future IPC channel; no-op for now
  }

  const handleDeleteMemory = async (id: string): Promise<void> => {
    console.log('[SettingsRoute] onDeleteMemory', id)
    setMemories((prev) => prev.filter((m) => m.id !== id))
  }

  const handleLogout = async (): Promise<void> => {
    await window.sync.auth.logout()
    setAccount(null)
  }

  return (
    <SettingsView
      settings={DEFAULT_SETTINGS}
      memories={memories}
      accountEmail={account?.email ?? ''}
      onSave={handleSave}
      onDeleteMemory={handleDeleteMemory}
      onLogout={handleLogout}
    />
  )
}
