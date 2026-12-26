import { routes } from '../routes.ts'

const TOKEN_MARKER = '__remix_token_marker__'

function tokenPathPrefix(href: (token: string) => string): string {
  let value = href(TOKEN_MARKER)
  let markerIndex = value.indexOf(TOKEN_MARKER)
  return markerIndex === -1 ? value : value.slice(0, markerIndex)
}

const TOKEN_PATH_PREFIXES = [
  ...new Set([
    tokenPathPrefix((token) => routes.auth.verify.href({ token })),
    tokenPathPrefix((token) => routes.auth.forgottenReset.index.href({ token })),
    tokenPathPrefix((token) => routes.auth.forgottenReset.action.href({ token })),
  ]),
].toSorted((a, b) => b.length - a.length)

/**
 * Redact credential tokens carried in route paths (email verification and
 * password reset links) before anything writes the path to a log line.
 *
 * The raw tokens live only in the emailed link and the database stores their
 * hash; logging the request pathname would leak a usable link into access and
 * rate-limit logs.
 */
export function redactSensitivePath(pathname: string): string {
  for (let prefix of TOKEN_PATH_PREFIXES) {
    if (pathname.startsWith(prefix)) return `${prefix}:token`
  }
  return pathname
}

/** Redact a URL (for example a CSP report `document-uri`) before logging it. */
export function redactSensitiveUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return redactSensitivePath(value)
  }

  let pathname = redactSensitivePath(url.pathname)
  if (pathname === url.pathname) return value
  return `${url.origin}${pathname}${url.search}${url.hash}`
}
