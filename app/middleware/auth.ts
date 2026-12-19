import { createCredentialsAuthProvider } from 'remix/auth'
import {
  auth,
  requireAuth as requireAuthenticatedUser,
  createSessionAuthScheme,
} from 'remix/middleware/auth'
import { html } from 'remix/html-template'
import { SuperHeaders } from 'remix/headers'
import { z } from 'zod/v4'
import { databaseContext } from './database.ts'
import { routes } from '../routes.ts'

import { users } from '../data/schema.ts'
import type { User } from '../data/schema.ts'
import { verifyPassword, spendPasswordCheckTime } from '../utils/password-hash.ts'
import { upgradePasswordHash } from '../utils/password-upgrade.ts'
import { parseId } from '../utils/ids.ts'
import { getSafeReturnTo } from '../utils/redirect.ts'

interface AppAuthSession {
  userId: number
  tv: number
}

export function loadAuth() {
  return auth({
    schemes: [
      createSessionAuthScheme<User, AppAuthSession>({
        read(session) {
          return parseAppAuthSession(session.get('auth'))
        },
        async verify(value, context) {
          let db = context.get(databaseContext)
          if (db == null) {
            throw new Error('Expected database middleware before session auth scheme')
          }
          let user = await db.find(users, value.userId)
          if (!user) return null
          if (user.disabled_at != null) return null

          if (user.token_version !== value.tv) return null

          if (user.role !== 'admin' && user.email_verified !== 1) {
            return null
          }

          return user
        },
        invalidate(session) {
          session.unset('auth')
        },
      }),
    ],
  })
}

export const passwordProvider = createCredentialsAuthProvider({
  parse(context) {
    let formData = context.get(FormData)
    if (formData == null) {
      throw new Error('Expected formData() middleware before password auth provider')
    }

    return {
      email: normalizeEmail(formData.get('email')?.toString() ?? ''),
      password: formData.get('password')?.toString() ?? '',
    }
  },
  async verify({ email, password }, context) {
    let db = context.get(databaseContext)
    if (db == null) {
      throw new Error('Expected database middleware before password auth provider')
    }
    let user = await db.findOne(users, { where: { email } })

    if (!user) {
      // Spend one verification's worth of PBKDF2 so response time does not
      // reveal whether the account exists (parity with the API login path,
      // which already calls spendPasswordCheckTime for unknown emails).
      await spendPasswordCheckTime(password)
      return null
    }

    if (!(await verifyPassword(password, user.password_hash))) {
      return null
    }

    if (user.disabled_at != null) return null

    if (user.role !== 'admin' && user.email_verified !== 1) {
      return null
    }

    // Silent upgrade on sign-in when the stored hash predates the current work
    // factor. Best-effort: the login has already succeeded.
    await upgradePasswordHash(db, user, password)

    return user
  },
})

export function requireAuth(options?: { redirectTo?: string }) {
  let redirectTo = options?.redirectTo ?? routes.auth.login.index.href()

  return requireAuthenticatedUser<User>({
    onFailure(context) {
      // A named <Frame> request carries both X-Remix-Frame and X-Remix-Target;
      // top-level navigations send X-Remix-Frame without a target and redirect.
      let isSubFrameRequest =
        context.request.headers.get('X-Remix-Frame') === 'true' &&
        context.request.headers.get('X-Remix-Target') != null

      if (isSubFrameRequest) {
        let headers = new SuperHeaders()
        headers.contentType = { mediaType: 'text/html', charset: 'utf-8' }
        return new Response(
          String(
            html`<div>
              <h1>Not authorized</h1>
              <p>Refresh the page to sign in again.</p>
            </div>`,
          ),
          { status: 401, headers },
        )
      }

      // Only a GET can be resumed after login. A mutation URL has no safe GET
      // fallback (many action paths are POST-only), so redirecting back to it
      // after login would land on a 404/405 instead of the protected page.
      let returnTo: string | undefined
      if (context.request.method.toUpperCase() === 'GET') {
        returnTo =
          getSafeReturnTo(context.url.searchParams.get('returnTo')) ??
          context.url.pathname + context.url.search
      }
      let location = returnTo
        ? `${redirectTo}?returnTo=${encodeURIComponent(returnTo)}`
        : redirectTo
      let redirectHeaders = new SuperHeaders()
      redirectHeaders.location = location
      return new Response(null, {
        status: 302,
        headers: redirectHeaders,
      })
    },
  })
}

const appAuthSessionSchema = z.object({
  userId: z.unknown(),
  tv: z.number().int(),
})

function parseAppAuthSession(value: unknown): AppAuthSession | null {
  let parsed = appAuthSessionSchema.safeParse(value)
  if (!parsed.success) return null

  let userId = parseId(parsed.data.userId)
  if (userId == null) return null

  return { userId, tv: parsed.data.tv }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}
