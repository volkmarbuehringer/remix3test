import { describe, it, afterEach } from 'remix/test'
import * as assert from 'remix/assert'
import { render } from 'remix/component/test'

import { DarkTheme, Theme } from '../../theme.tsx'
import button, { buttonLink } from './button.ts'
import { theme } from './theme.ts'

// ---------------------------------------------------------------------------
// The shared button mixin must keep the historical upstream default: a native
// <button> host with no explicit `type` renders as type="button", never an
// implicit submit. Without the attribute mixin, untyped styled buttons inside
// forms became submitters — the root cause of the appointments filter
// regression. Anchors styled with buttonLink() are unaffected (the mixin is a
// no-op off <button>).
// ---------------------------------------------------------------------------

describe('button mixin default attributes', () => {
  let cleanup: (() => void) | undefined

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
  })

  it('defaults a native button to type="button", preserves explicit types, and leaves anchors alone', async (t) => {
    cleanup = render(
      <div>
        <button id="default" mix={[button()]}>
          Default
        </button>
        <button id="explicit" type="submit" mix={[button()]}>
          Explicit
        </button>
        <a id="link" href="#" mix={buttonLink()}>
          Link
        </a>
      </div>,
    ).cleanup

    // Let the mixin runtime apply the host attributes before reading them.
    await t.waitFor(
      () => {
        assert.equal(document.querySelector('#default')?.getAttribute('type'), 'button')
      },
      { timeout: 3000 },
    )

    let defaultButton = document.querySelector<HTMLButtonElement>('#default')
    let explicitButton = document.querySelector<HTMLButtonElement>('#explicit')
    let link = document.querySelector<HTMLAnchorElement>('#link')

    assert.ok(defaultButton, 'default button rendered')
    assert.ok(explicitButton, 'explicit button rendered')
    assert.ok(link, 'link rendered')

    assert.equal(
      defaultButton.type,
      'button',
      'an untyped native button must default to type="button", not submit',
    )
    assert.equal(explicitButton.type, 'submit', 'an explicit type must be preserved')
    assert.equal(link.tagName, 'A', 'buttonLink must keep the anchor host')
    assert.equal(link.getAttribute('type'), null, 'the anchor must not receive a type attribute')
  })
})

// ---------------------------------------------------------------------------
// Every tone (and the link-button wrapper) reads the shared action/brand
// tokens. This guards against the shared Button drifting back to an upstream
// palette while custom action controls stay on the theme contract.
// ---------------------------------------------------------------------------

describe('button theme tokens', () => {
  let cleanup: (() => void) | undefined

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
    document.documentElement.removeAttribute('data-theme')
  })

  function resolved(value: string): string {
    let probe = document.createElement('span')
    probe.style.color = value
    document.body.appendChild(probe)
    let color = getComputedStyle(probe).color
    probe.remove()
    return color
  }

  it('styles every tone with the action and status tokens in both themes', async () => {
    cleanup = render(
      <div>
        <Theme />
        <DarkTheme />
        <button id="primary" mix={button({ tone: 'primary' })}>
          Primary
        </button>
        <button id="secondary" mix={button({ tone: 'secondary' })}>
          Secondary
        </button>
        <a id="link" href="#" mix={buttonLink({ tone: 'secondary' })}>
          Link
        </a>
        <button id="ghost" mix={button({ tone: 'ghost' })}>
          Ghost
        </button>
        <button id="danger" mix={button({ tone: 'danger' })}>
          Danger
        </button>
        <button id="outline" mix={button({ tone: 'dangerOutline' })}>
          Outline
        </button>
      </div>,
    ).cleanup

    await new Promise((resolve) => requestAnimationFrame(resolve))

    let primary = document.querySelector<HTMLButtonElement>('#primary')!
    let secondary = document.querySelector<HTMLButtonElement>('#secondary')!
    let link = document.querySelector<HTMLAnchorElement>('#link')!
    let ghost = document.querySelector<HTMLButtonElement>('#ghost')!
    let danger = document.querySelector<HTMLButtonElement>('#danger')!
    let outline = document.querySelector<HTMLButtonElement>('#outline')!

    let check = () => {
      assert.equal(
        getComputedStyle(primary).backgroundColor,
        resolved(theme.colors.action.primary.background),
      )
      assert.equal(
        getComputedStyle(primary).color,
        resolved(theme.colors.action.primary.foreground),
      )
      assert.equal(
        getComputedStyle(secondary).backgroundColor,
        resolved(theme.colors.action.secondary.background),
      )
      assert.equal(
        getComputedStyle(link).backgroundColor,
        resolved(theme.colors.action.secondary.background),
        'buttonLink must use the same action token as the native button',
      )
      assert.equal(getComputedStyle(ghost).backgroundColor, 'rgba(0, 0, 0, 0)')
      assert.equal(
        getComputedStyle(danger).backgroundColor,
        resolved(theme.colors.action.danger.background),
      )
      assert.equal(getComputedStyle(danger).color, resolved(theme.colors.action.danger.foreground))
      assert.equal(getComputedStyle(outline).backgroundColor, 'rgba(0, 0, 0, 0)')
      assert.equal(getComputedStyle(outline).color, resolved(theme.surface.dangerText))
      assert.equal(
        getComputedStyle(outline).borderTopColor,
        resolved(theme.colors.action.danger.border),
      )
    }

    check()

    document.documentElement.setAttribute('data-theme', 'dark')
    await new Promise((resolve) => requestAnimationFrame(resolve))
    check()
  })
})
