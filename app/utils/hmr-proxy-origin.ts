/**
 * Rebuilds an HMR-proxied Bun request URL from the trusted forwarding headers
 * set by `createFetchProxy()` (`X-Forwarded-Proto` / `X-Forwarded-Host`).
 *
 * `Bun.serve()` has no `trustProxy` option, so without this the child sees the
 * loopback app port as the request origin and same-origin CSRF/redirect checks
 * reject browser requests coming through the proxy port. Only enable this for
 * the loopback HMR proxy, which overwrites both headers.
 */
export function rewriteTrustedProxyOrigin(request: Request, trustProxy: boolean): Request {
  if (!trustProxy) return request

  let proto = firstHeaderValue(request.headers.get('X-Forwarded-Proto'))
  let host = firstHeaderValue(request.headers.get('X-Forwarded-Host'))
  if (proto !== 'http' && proto !== 'https') proto = undefined
  if (!proto && !host) return request

  let url = new URL(request.url)
  if (proto) url.protocol = `${proto}:`
  if (host) {
    try {
      url.host = new URL(`${url.protocol}//${host}`).host
    } catch {
      return request
    }
  }
  if (url.href === request.url) return request

  return new Request(url, request)
}

function firstHeaderValue(value: string | null): string | undefined {
  let first = value?.split(',')[0]?.trim()
  return first ? first : undefined
}
