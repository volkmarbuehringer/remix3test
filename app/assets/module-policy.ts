/** Public mount path for the app's compiled browser source (`remix.json → assets.basePath`). */
export const CLIENT_MODULE_PATH_PREFIX = '/assets/'

/**
 * Whether `run({ loadModule })` may import a serialized client-entry module
 * specifier.
 *
 * The runtime passes module specifiers through unchanged, and frame HTML is
 * trusted only as far as the app can limit what it loads. Restrict client
 * entries to same-origin URLs under the asset server mount so a malformed or
 * injected specifier cannot load arbitrary same-origin paths, cross-origin
 * scripts, or non-HTTP schemes. The asset server's `allowFiles`/`denyFiles`
 * boundary still governs what exists under `/assets/`.
 */
export function isAllowedClientModuleUrl(moduleUrl: string, documentUrl: string): boolean {
  let document: URL
  let resolved: URL
  try {
    document = new URL(documentUrl)
    resolved = new URL(moduleUrl, document)
  } catch {
    return false
  }

  if (resolved.origin !== document.origin) return false
  if (resolved.username !== '' || resolved.password !== '') return false

  // URL resolution normalizes literal `.`/`..` and backslash segments, but
  // `%2e`/`%2f`/`%5c` survive in pathname until a downstream decoder sees them.
  // Reject them in the raw path so an encoded traversal cannot cross the mount.
  let rawPath = moduleUrl.split(/[?#]/, 1)[0] ?? ''
  if (/%2e|%2f|%5c/i.test(rawPath)) return false

  return (
    resolved.pathname.startsWith(CLIENT_MODULE_PATH_PREFIX) &&
    resolved.pathname.length > CLIENT_MODULE_PATH_PREFIX.length
  )
}
