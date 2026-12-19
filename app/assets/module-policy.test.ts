import * as path from 'node:path'

import { loadConfig } from 'remix/cli'
import { describe, it } from 'remix/test'
import * as assert from 'remix/assert'

import { CLIENT_MODULE_PATH_PREFIX, isAllowedClientModuleUrl } from './module-policy.ts'

const DOCUMENT_URL = 'https://remix.run/lists'

describe('client module allowlist', () => {
  it('allows root-relative and same-origin asset URLs, including query strings', () => {
    assert.equal(
      isAllowedClientModuleUrl('/assets/app/actions/lists/public/lists-client.tsx', DOCUMENT_URL),
      true,
    )
    assert.equal(
      isAllowedClientModuleUrl(
        'https://remix.run/assets/app/ui/theme-toggle.tsx?t=123#ThemeToggle',
        DOCUMENT_URL,
      ),
      true,
    )
  })

  it('rejects cross-origin, credentialed, traversal, and non-asset URLs', () => {
    for (let moduleUrl of [
      'https://evil.example/assets/app/entry.js',
      '//evil.example/assets/app/entry.js',
      'https://user:pass@remix.run/assets/app/entry.js',
      '/assets/../app/utils/session-secrets.ts',
      '/assets/%2e%2e/app/utils/session-secrets.ts',
      '/assets/..%2fapp/utils/session-secrets.ts',
      '/app/assets/entry.tsx',
      '/assets/',
      'remix/component',
      'javascript:alert(1)',
      'data:text/javascript,export default 1',
    ]) {
      assert.equal(
        isAllowedClientModuleUrl(moduleUrl, DOCUMENT_URL),
        false,
        `${moduleUrl} must be rejected`,
      )
    }
  })

  it('matches the asset mount configured in remix.json', async () => {
    let config = await loadConfig(path.join(import.meta.dirname, '../..'))
    let basePath = config.assets?.basePath
    assert.ok(basePath, 'remix.json must configure assets.basePath')
    assert.equal(CLIENT_MODULE_PATH_PREFIX, `${basePath.replace(/\/+$/, '')}/`)
  })
})
