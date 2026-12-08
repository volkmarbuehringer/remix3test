import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { NavSessionActions } from './nav-session-actions.browser.tsx'

let cleanup: (() => void) | null = null

afterEach(() => {
  cleanup?.()
  cleanup = null
})

function mount(props: Partial<{ csrfToken: string; settingsDocument: boolean }> = {}) {
  let result = render(
    <NavSessionActions
      csrfToken="token"
      logoutAction="/auth/logout"
      settingsDocument={false}
      settingsHref="/settings"
      {...props}
    />,
  )
  cleanup = result.cleanup
  return result
}

describe('NavSessionActions', () => {
  it('renders German accessible names and ordinary link/button markup', () => {
    let result = mount()
    let settings = result.container.querySelector(
      'a[aria-label="Einstellungen"]',
    ) as HTMLElement | null
    let logout = result.container.querySelector(
      'button[aria-label="Abmelden"]',
    ) as HTMLElement | null

    assert.ok(settings)
    assert.ok(logout)
    assert.equal(settings.getAttribute('href'), '/settings')
    assert.equal(settings.hasAttribute('title'), false, 'native title would double the tooltip')
    assert.equal(logout.getAttribute('type'), 'submit')
    assert.equal(logout.hasAttribute('title'), false, 'native title would double the tooltip')
    assert.ok(result.container.querySelector('input[name="_csrf"]'), 'logout keeps its CSRF token')
  })

  it('marks cross-section settings links as document navigations', () => {
    let result = mount({ settingsDocument: true })
    let settings = result.container.querySelector(
      'a[aria-label="Einstellungen"]',
    ) as HTMLElement | null

    assert.ok(settings)
    assert.equal(settings.hasAttribute('data-rmx-document'), true)
  })

  it('opens the settings tooltip on keyboard focus and closes it with Escape', async () => {
    let result = mount()
    let settings = result.container.querySelector(
      'a[aria-label="Einstellungen"]',
    ) as HTMLElement | null
    assert.ok(settings)

    await new Promise((resolve) => setTimeout(resolve, 0))
    let popup = [...document.querySelectorAll('[data-app-tooltip]')].find(
      (node) => node.textContent?.trim() === 'Einstellungen',
    ) as HTMLElement | undefined
    assert.ok(popup, 'the settings tooltip should be portaled')

    // The header hides this group below 900px; the browser test viewport is
    // narrow, so make the wrapper visible before focusing its link.
    let wrapper = settings.closest('div') as HTMLElement | null
    assert.ok(wrapper)
    wrapper.style.display = 'flex'

    settings.focus({ focusVisible: true })
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(popup.hasAttribute('data-open'), true, 'keyboard focus opens the tooltip')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(popup.hasAttribute('data-open'), false, 'Escape closes the tooltip')
  })
})
