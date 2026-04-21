import { shell, BrowserWindow, safeStorage } from 'electron'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { URL } from 'url'
import Store from 'electron-store'
import crypto from 'crypto'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TokenSet {
  access_token: string
  refresh_token: string
  expiry_date: number
  token_type: string
  scope: string
  id_token?: string
}

export interface UserInfo {
  email: string
  name: string
  picture?: string
}

export interface AuthStatus {
  isLoggedIn: boolean
  user?: UserInfo
}

// ---------------------------------------------------------------------------
// Store (encrypted via safeStorage, falls back to plaintext in non-interactive envs)
// ---------------------------------------------------------------------------

interface StoreSchema {
  tokens: string | null  // base64-encoded encrypted blob, or JSON string if safeStorage unavailable
  user: UserInfo | null
}

const store = new Store<StoreSchema>({
  name: 'auth',
  defaults: {
    tokens: null,
    user: null,
  },
})

function saveTokens(tokens: TokenSet): void {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(JSON.stringify(tokens)).toString('base64')
      store.set('tokens', encrypted)
    } else {
      console.warn('[auth] safeStorage unavailable — storing tokens unencrypted')
      store.set('tokens', JSON.stringify(tokens))
    }
  } catch (err) {
    console.warn('[auth] safeStorage encrypt failed, falling back to plaintext:', err)
    store.set('tokens', JSON.stringify(tokens))
  }
}

function loadTokens(): TokenSet | null {
  try {
    const raw = store.get('tokens')
    if (!raw) return null
    if (safeStorage.isEncryptionAvailable()) {
      const decrypted = safeStorage.decryptString(Buffer.from(raw, 'base64'))
      return JSON.parse(decrypted) as TokenSet
    } else {
      return JSON.parse(raw) as TokenSet
    }
  } catch (err) {
    console.warn('[auth] Failed to load tokens:', err)
    return null
  }
}

// ---------------------------------------------------------------------------
// OAuth constants
// ---------------------------------------------------------------------------

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'openid',
]

const CALLBACK_PORT = 42813
const REDIRECT_URI = `http://localhost:${CALLBACK_PORT}/oauth/callback`

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getClientId(): string {
  const id = process.env['GOOGLE_CLIENT_ID']
  if (!id) throw new Error('GOOGLE_CLIENT_ID env var not set')
  return id
}

function getClientSecret(): string {
  const secret = process.env['GOOGLE_CLIENT_SECRET']
  if (!secret) throw new Error('GOOGLE_CLIENT_SECRET env var not set')
  return secret
}

function buildAuthUrl(state: string, codeVerifier: string): string {
  // PKCE: code_challenge = BASE64URL(SHA256(code_verifier))
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url')

  const params = new URLSearchParams({
    client_id: getClientId(),
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    access_type: 'offline',
    prompt: 'consent',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  })

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

async function exchangeCode(code: string, codeVerifier: string): Promise<TokenSet> {
  const body = new URLSearchParams({
    code,
    client_id: getClientId(),
    client_secret: getClientSecret(),
    redirect_uri: REDIRECT_URI,
    grant_type: 'authorization_code',
    code_verifier: codeVerifier,
  })

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(`Token exchange failed: ${err}`)
  }

  const data = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
    token_type: string
    scope: string
    id_token?: string
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? '',
    expiry_date: Date.now() + data.expires_in * 1000,
    token_type: data.token_type,
    scope: data.scope,
    id_token: data.id_token,
  }
}

async function fetchUserInfo(accessToken: string): Promise<UserInfo> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })

  if (!res.ok) throw new Error('Failed to fetch user info')

  const data = (await res.json()) as {
    email: string
    name: string
    picture?: string
  }

  return { email: data.email, name: data.name, picture: data.picture }
}

async function refreshAccessToken(refreshToken: string): Promise<TokenSet> {
  const body = new URLSearchParams({
    client_id: getClientId(),
    client_secret: getClientSecret(),
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  })

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(`Token refresh failed: ${err}`)
  }

  const data = (await res.json()) as {
    access_token: string
    expires_in: number
    token_type: string
    scope: string
  }

  const existing = loadTokens()

  return {
    access_token: data.access_token,
    refresh_token: existing?.refresh_token ?? refreshToken,
    expiry_date: Date.now() + data.expires_in * 1000,
    token_type: data.token_type,
    scope: data.scope,
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Start the OAuth flow: open the browser, spin up a local callback server,
 * exchange the code for tokens, store them, and return UserInfo.
 */
export async function login(_win: BrowserWindow): Promise<UserInfo> {
  const state = crypto.randomBytes(16).toString('hex')
  const codeVerifier = crypto.randomBytes(32).toString('base64url')
  const authUrl = buildAuthUrl(state, codeVerifier)

  return new Promise<UserInfo>((resolve, reject) => {
    let resolved = false

    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      try {
        const url = new URL(req.url ?? '/', `http://localhost:${CALLBACK_PORT}`)

        if (!url.pathname.startsWith('/oauth/callback')) {
          res.writeHead(404)
          res.end('Not found')
          return
        }

        const returnedState = url.searchParams.get('state')
        const code = url.searchParams.get('code')
        const error = url.searchParams.get('error')

        if (error) {
          res.writeHead(200, { 'Content-Type': 'text/html' })
          res.end('<html><body><h2>Authentication failed. You can close this tab.</h2></body></html>')
          server.close()
          if (!resolved) {
            resolved = true
            reject(new Error(`OAuth error: ${error}`))
          }
          return
        }

        if (returnedState !== state || !code) {
          res.writeHead(400)
          res.end('Bad request')
          return
        }

        const tokens = await exchangeCode(code, codeVerifier)
        const user = await fetchUserInfo(tokens.access_token)

        saveTokens(tokens)
        store.set('user', user)

        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(
          '<html><body style="font-family:sans-serif;text-align:center;padding-top:80px">' +
            '<h2>Signed in successfully!</h2>' +
            '<p>You can close this tab and return to Sync.</p>' +
            '</body></html>'
        )
        server.close()

        if (!resolved) {
          resolved = true
          resolve(user)
        }
      } catch (err) {
        res.writeHead(500)
        res.end('Internal error')
        server.close()
        if (!resolved) {
          resolved = true
          reject(err)
        }
      }
    })

    server.listen(CALLBACK_PORT, '127.0.0.1', () => {
      shell.openExternal(authUrl).catch(reject)
    })

    server.on('error', (err) => {
      if (!resolved) {
        resolved = true
        reject(err)
      }
    })

    // Timeout after 5 minutes
    setTimeout(() => {
      if (!resolved) {
        resolved = true
        server.close()
        reject(new Error('OAuth timeout'))
      }
    }, 5 * 60 * 1000)
  })
}

export function logout(): void {
  store.delete('tokens')
  store.set('user', null)
}

export function getAuthStatus(): AuthStatus {
  const user = store.get('user')
  const tokens = loadTokens()
  return {
    isLoggedIn: !!(user && tokens),
    user: user ?? undefined,
  }
}

/**
 * Returns a valid (possibly refreshed) access token, or null if not logged in.
 */
export async function getValidAccessToken(): Promise<string | null> {
  let tokens = loadTokens()
  if (!tokens) return null

  const BUFFER_MS = 5 * 60 * 1000 // refresh 5 min before expiry
  if (Date.now() + BUFFER_MS >= tokens.expiry_date) {
    if (!tokens.refresh_token) {
      logout()
      return null
    }
    try {
      tokens = await refreshAccessToken(tokens.refresh_token)
      saveTokens(tokens)
    } catch {
      logout()
      return null
    }
  }

  return tokens.access_token
}
