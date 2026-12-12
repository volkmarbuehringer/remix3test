import { createHmac, randomUUID } from 'node:crypto'
import { createSession } from 'remix/session'
import { SetCookie } from 'remix/headers'
import { serializeSessionCookie, sessionStorage } from '../app/middleware/session.ts'
import { db } from '../app/db.ts'
import { router } from '../app/test-router.ts'

/**
 * Build the webhook ingestion signature headers independently of the app's
 * signing helper: HMAC-SHA256 over `${timestamp}.${rawBody}`, millisecond
 * timestamp (Date.now()), and a unique delivery id. Tests use this so a bug in
 * the app's own signer cannot mask itself by signing and verifying with the
 * same code.
 */
export function signedWebhookHeaders(
  rawBody: string,
  secret: string,
  overrides?: { timestamp?: string; deliveryId?: string; signature?: string },
): Record<string, string> {
  let timestamp = overrides?.timestamp ?? String(Date.now())
  let signature =
    overrides?.signature ??
    `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`
  return {
    'X-Webhook-Timestamp': timestamp,
    'X-Webhook-Signature': signature,
    'X-Webhook-Delivery-Id': overrides?.deliveryId ?? `test-delivery-${randomUUID()}`,
  }
}

/**
 * Generate a CSRF token matching the format used by remix/csrf-middleware.
 * 64-char hex string from 32 random bytes.
 */
export function generateCsrfToken(): string {
  let bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  let token = ''
  for (let byte of bytes) {
    token += byte.toString(16).padStart(2, '0')
  }
  return token
}

/**
 * Perform a GET request to the given URL and extract the session cookie
 * and CSRF token from the response. Useful for tests that need to make
 * subsequent POST requests with CSRF protection.
 *
 * @returns The session cookie string (e.g. `session=xxx`) and the CSRF token value.
 */
export async function createCsrfSession(
  url: string,
): Promise<{ cookie: string; csrfToken: string }> {
  let response = await router.fetch(url)
  let cookie = extractCookie(response)
  let html = await response.text()
  // Extract CSRF token from <input type="hidden" name="_csrf" value="...">
  let match = html.match(/<input[^>]*name="_csrf"[^>]*value="([^"]+)"/)
  if (!match) {
    throw new Error(
      'Could not extract CSRF token from response. Ensure csrf() middleware is active and the page renders a form with _csrf input.',
    )
  }
  return { cookie, csrfToken: match[1]! }
}

/**
 * Create an authenticated session cookie that also includes a CSRF token.
 * This allows tests to make authenticated POST requests without needing
 * to perform a separate GET + token extraction step.
 *
 * @returns The session cookie string and the CSRF token value.
 */
export async function createAuthCookieWithCsrf(): Promise<{
  cookie: string
  csrfToken: string
} | null> {
  try {
    let result = await db.exec(
      'SELECT id, token_version FROM users WHERE role = $1 ORDER BY id LIMIT 1',
      ['admin'],
    )
    let rows = (result.rows ?? []) as { id: number; token_version: number }[]
    if (rows.length === 0) return null

    let userId = rows[0]!.id as number
    let tv = rows[0]!.token_version ?? 1
    let csrfToken = generateCsrfToken()

    let session = createSession<{ auth: { userId: number; tv: number }; _csrf: string }>()
    session.set('auth', { userId, tv })
    session.set('_csrf', csrfToken)

    let sid = await sessionStorage.save(session)
    if (!sid) return null

    let setCookieValue = await serializeSessionCookie(sid)
    let match = setCookieValue.match(/session=([^;]+)/)
    if (!match) return null

    return { cookie: `session=${match[1]}`, csrfToken }
  } catch {
    return null
  }
}

export async function createAuthCookieWithCsrfForUser(
  email: string,
): Promise<{ cookie: string; csrfToken: string } | null> {
  try {
    let result = await db.exec('SELECT id, role, token_version FROM users WHERE email = $1', [
      email,
    ])
    let rows = (result.rows ?? []) as { id: number; role: string; token_version: number }[]
    if (rows.length === 0) return null

    let user = rows[0]!
    let csrfToken = generateCsrfToken()

    let session = createSession<{ auth: { userId: number; tv: number }; _csrf: string }>()
    session.set('auth', { userId: user.id, tv: user.token_version ?? 1 })
    session.set('_csrf', csrfToken)

    let sid = await sessionStorage.save(session)
    if (!sid) return null

    let setCookieValue = await serializeSessionCookie(sid)
    let match = setCookieValue.match(/session=([^;]+)/)
    if (!match) return null

    return { cookie: `session=${match[1]}`, csrfToken }
  } catch {
    return null
  }
}

/**
 * Create a test user for testing.
 * Returns the user ID or null if creation fails.
 */
export async function createTestUser(email?: string): Promise<number | null> {
  try {
    let testEmail = email ?? `test-${Date.now()}@example.com`
    let result = await db.exec(
      'INSERT INTO users (email, password_hash, name, role, email_verified, token_version, created_at) VALUES ($1, $2, $3, $4, 1, 1, $5) RETURNING id',
      [testEmail, 'hashed-password-for-testing', 'Test User', 'customer', Date.now()],
    )
    let rows = (result.rows ?? []) as { id: number }[]
    return (rows[0]?.id as number) ?? null
  } catch {
    return null
  }
}

/**
 * Extract the session cookie name=value from a Set-Cookie header.
 */
export function extractCookie(response: Response): string {
  let parsed = SetCookie.from(response.headers.get('Set-Cookie'))
  if (!parsed.name) return ''
  return `${parsed.name}=${parsed.value ?? ''}`
}

/**
 * Detect whether an e2e Playwright page is running in Firefox. Used to scope
 * e2e assertions that are known to be broken by a remix-ui Firefox bug but
 * still keep the page-load smoke coverage in Firefox (Chromium runs the full
 * flow). Accepts the page returned by `t.serve()`.
 */
export function isFirefox(page: {
  context: () => { browser: () => { browserType: () => { name: () => string } } | null }
}): boolean {
  return page.context().browser()?.browserType().name() === 'firefox'
}

/**
 * Strip the per-render volatile bits from a full-page HTML response so two
 * renders can be compared for equivalence.
 *
 * Used by the frame action-path resolver tests: a `*Resolve` GET must render
 * exactly what the index renders for the same query, and only the CSP nonce,
 * the per-session CSRF token, the hydration boundary markers, and the script
 * payloads (client-entry ids, import map) differ between two renders — plus
 * `returnTo`, which is derived from the request URL and legitimately points at
 * the action path a resolver stands in for.
 */
export function normalizeGridHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/nonce="[^"]*"/g, 'nonce=""')
    .replace(/(name="csrf-token" content=")[^"]*(")/g, '$1csrf$2')
    .replace(/(name="_csrf" value=")[^"]*(")/g, '$1csrf$2')
    .replace(/(name="returnTo" value=")[^"]*(")/g, '$1returnTo$2')
}
