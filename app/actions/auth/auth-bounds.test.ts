import { describe, it, before } from 'remix/test'
import * as assert from 'remix/assert'

import { router } from '../../test-router.ts'
import { createCsrfSession } from '../../../test/utils.ts'
import { routes } from '../../routes.ts'
import { initializeAppDatabase } from '../../db.ts'
import { pool } from '../../../test/pool.ts'

const BASE = 'https://remix.run'

describe('Auth input length bounds', () => {
  before(async () => {
    await initializeAppDatabase()
  })

  async function postLogin(email: string, password: string): Promise<Response> {
    let { cookie, csrfToken } = await createCsrfSession(`${BASE}${routes.auth.login.index.href()}`)
    return await router.fetch(`${BASE}${routes.auth.login.index.href()}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new URLSearchParams({ email, password, _csrf: csrfToken }),
      redirect: 'manual',
    })
  }

  it('rejects an oversized login email without echoing or storing it', async () => {
    let hugeEmail = `${'a'.repeat(300)}@example.com`
    let response = await postLogin(hugeEmail, 'password')
    assert.equal(response.status, 400)

    let html = await response.text()
    assert.ok(!html.includes('a'.repeat(100)), 'oversized email must not be echoed')

    let stored = await pool.query(
      'SELECT COUNT(*) AS c FROM security_events WHERE length(email) > 254',
    )
    assert.equal(Number(stored.rows[0].c), 0, 'oversized email must not reach the audit sink')
  })

  it('rejects an oversized login password', async () => {
    let response = await postLogin('admin@newapp.com', 'p'.repeat(300))
    assert.equal(response.status, 400)
  })

  it('rejects oversized registration fields and bounds echoed values', async () => {
    let { cookie, csrfToken } = await createCsrfSession(
      `${BASE}${routes.auth.register.index.href()}`,
    )
    let response = await router.fetch(`${BASE}${routes.auth.register.index.href()}`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new URLSearchParams({
        name: 'N'.repeat(200),
        email: `${'r'.repeat(300)}@example.com`,
        password: 'securePassword123!',
        confirmPassword: 'securePassword123!',
        _csrf: csrfToken,
      }),
      redirect: 'manual',
    })
    assert.equal(response.status, 400)
    let html = await response.text()
    assert.ok(!html.includes('N'.repeat(200)), 'oversized name must not be echoed')
    assert.ok(!html.includes('r'.repeat(200)), 'oversized email must not be echoed')
  })
})
