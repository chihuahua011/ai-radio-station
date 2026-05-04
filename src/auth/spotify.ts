import { createHash, randomBytes } from 'crypto'
import { homedir } from 'os'
import { join } from 'path'
import { mkdir, readFile, writeFile } from 'fs/promises'
import open from 'open'

const TOKENS_DIR = join(homedir(), '.ai-radio')
const TOKENS_PATH = join(TOKENS_DIR, 'spotify-tokens.json')
const REDIRECT_PORT = 8888
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`

const SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-read-private',
  'playlist-read-collaborative',
  'streaming',
].join(' ')

interface StoredTokens {
  access_token: string
  refresh_token: string
  expires_at: number
  token_type: string
  scope: string
}

function generatePKCE(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

async function saveTokens(tokens: StoredTokens): Promise<void> {
  await mkdir(TOKENS_DIR, { recursive: true })
  await writeFile(TOKENS_PATH, JSON.stringify(tokens, null, 2), { encoding: 'utf-8', mode: 0o600 })
}

async function loadTokens(): Promise<StoredTokens> {
  const raw = await readFile(TOKENS_PATH, 'utf-8')
  return JSON.parse(raw) as StoredTokens
}

async function exchangeCode(
  code: string,
  verifier: string,
  clientId: string
): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: verifier,
  })

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Spotify token exchange failed: ${res.status} ${text}`)
  }

  const data = await res.json() as {
    access_token: string
    refresh_token: string
    expires_in: number
    token_type: string
    scope: string
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    token_type: data.token_type,
    scope: data.scope,
  }
}

async function refreshTokens(refreshToken: string, clientId: string): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
  })

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Spotify token refresh failed: ${res.status} ${text}`)
  }

  const data = await res.json() as {
    access_token: string
    refresh_token?: string
    expires_in: number
    token_type: string
    scope: string
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? refreshToken,
    expires_at: Date.now() + data.expires_in * 1000,
    token_type: data.token_type,
    scope: data.scope,
  }
}

export async function runOAuthFlow(clientId: string): Promise<void> {
  const { verifier, challenge } = generatePKCE()
  const state = randomBytes(16).toString('base64url')

  const authUrl = new URL('https://accounts.spotify.com/authorize')
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('scope', SCOPES)
  authUrl.searchParams.set('redirect_uri', REDIRECT_URI)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  authUrl.searchParams.set('code_challenge', challenge)
  authUrl.searchParams.set('state', state)

  let resolveCode!: (code: string) => void
  let rejectCode!: (err: Error) => void
  const codePromise = new Promise<string>((res, rej) => {
    resolveCode = res
    rejectCode = rej
  })

  let server: ReturnType<typeof Bun.serve> | null = null

  try {
    server = Bun.serve({
      port: REDIRECT_PORT,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/callback') {
          const code = url.searchParams.get('code')
          const error = url.searchParams.get('error')
          const returnedState = url.searchParams.get('state')
          if (error) {
            rejectCode(new Error(`Spotify auth denied: ${error}`))
            return new Response('<h1>Auth failed</h1><p>You can close this tab.</p>', {
              headers: { 'Content-Type': 'text/html' },
            })
          }
          if (returnedState !== state) {
            rejectCode(new Error('OAuth state mismatch — possible CSRF attack'))
            return new Response('<h1>Auth failed</h1><p>State mismatch. You can close this tab.</p>', {
              headers: { 'Content-Type': 'text/html' },
            })
          }
          if (code) {
            resolveCode(code)
            return new Response(
              '<h1>Authentication successful!</h1><p>You can close this tab and return to the terminal.</p>',
              { headers: { 'Content-Type': 'text/html' } }
            )
          }
        }
        return new Response('Not found', { status: 404 })
      },
    })
  } catch {
    throw new Error(`Failed to start local auth server on port ${REDIRECT_PORT}. Is the port already in use?`)
  }

  console.log('Opening Spotify login in your browser...')
  await open(authUrl.toString())

  const timeout = setTimeout(() => {
    rejectCode(new Error('Authentication timed out after 2 minutes'))
  }, 120_000)

  let code: string
  try {
    code = await codePromise
  } finally {
    clearTimeout(timeout)
    server.stop(true)
  }

  const tokens = await exchangeCode(code, verifier, clientId)
  await saveTokens(tokens)
}

export async function getValidToken(clientId: string): Promise<string> {
  let tokens: StoredTokens
  try {
    tokens = await loadTokens()
  } catch {
    throw new Error(
      `Not authenticated. Run: bun run src/index.ts --auth`
    )
  }

  if (tokens.expires_at - Date.now() < 60_000) {
    try {
      tokens = await refreshTokens(tokens.refresh_token, clientId)
      await saveTokens(tokens)
    } catch (err) {
      throw new Error(
        `Failed to refresh Spotify token: ${(err as Error).message}. Run: bun run src/index.ts --auth`
      )
    }
  }

  return tokens.access_token
}

export async function tokensExist(): Promise<boolean> {
  return Bun.file(TOKENS_PATH).exists()
}
