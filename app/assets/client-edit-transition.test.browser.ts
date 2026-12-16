import { afterEach, describe, it } from 'remix/test'
import * as assert from 'remix/assert'
import type { FrameCommitContext, ResolveFrameOptions } from 'remix/component'

import { frames, routes } from '../routes.ts'
import {
  clientEditTransitionId,
  commitFrameWithTypeTransition,
  createClientEditCommit,
} from './frame-transition.browser.ts'

type ViewTransitionLike = {
  ready: Promise<void>
  finished: Promise<void>
  skipTransition(): void
  types?: Set<string>
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => ViewTransitionLike
}

let restoreViewTransition: (() => void) | null = null
let restoreMatchMedia: (() => void) | null = null

function installTransition() {
  let doc = document as ViewTransitionDocument
  let hadOwn = Object.prototype.hasOwnProperty.call(doc, 'startViewTransition')
  let original = doc.startViewTransition
  let started = 0
  let types = new Set<string>()
  let attrAtStart = false
  let finish!: () => void
  let finished = new Promise<void>((resolve) => {
    finish = resolve
  })

  Object.defineProperty(doc, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: (update: () => void | Promise<void>) => {
      started++
      attrAtStart = document.documentElement.hasAttribute('data-frame-transition')
      queueMicrotask(async () => {
        await update()
        finish()
      })
      return {
        ready: Promise.resolve(),
        finished,
        skipTransition: () => finish(),
        types,
      }
    },
  })
  restoreViewTransition = () => {
    if (hadOwn) {
      Object.defineProperty(doc, 'startViewTransition', {
        configurable: true,
        writable: true,
        value: original,
      })
    } else {
      Reflect.deleteProperty(doc, 'startViewTransition')
    }
  }

  return {
    get started() {
      return started
    },
    get types() {
      return types
    },
    get attrAtStart() {
      return attrAtStart
    },
  }
}

function stubReducedMotion(reduce: boolean): void {
  let original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  restoreMatchMedia = () => {
    window.matchMedia = original
  }
}

function baseUrl(query = ''): string {
  return routes.admin.clients.index.href() + query
}

function options(from: string, navigationType: ResolveFrameOptions['navigationType'] = 'push') {
  return {
    target: frames.adminContent,
    from: { url: from },
    navigationType,
  } as ResolveFrameOptions
}

function commitContext(to: string): FrameCommitContext {
  return { to, response: new Response('<div>content</div>'), signal: new AbortController().signal }
}

afterEach(() => {
  restoreViewTransition?.()
  restoreViewTransition = null
  restoreMatchMedia?.()
  restoreMatchMedia = null
  document.documentElement.removeAttribute('data-frame-transition')
})

describe('client edit row ⇄ panel transition', () => {
  it('selects the row id only when an edit panel opens or closes', () => {
    assert.equal(
      clientEditTransitionId(baseUrl('?offset=0'), baseUrl('?offset=0&editing=5')),
      5,
      'opening a row edit panel morphs that row',
    )
    assert.equal(
      clientEditTransitionId(baseUrl('?editing=5'), baseUrl('?offset=0')),
      5,
      'closing the panel morphs back to the row',
    )
    assert.equal(
      clientEditTransitionId(baseUrl('?editing=5'), baseUrl('?editing=5&offset=15')),
      undefined,
      'keeping the same panel open must not animate',
    )
    assert.equal(
      clientEditTransitionId(baseUrl('?editing=5'), baseUrl('?editing=6')),
      undefined,
      'switching directly between rows has no single pair',
    )
    assert.equal(
      clientEditTransitionId(baseUrl('?editing=5'), baseUrl('?creating=true')),
      undefined,
      'closing into the create panel has no matching row-by-id pair',
    )
    assert.equal(
      clientEditTransitionId(routes.admin.lists.index.href(), baseUrl('?editing=5')),
      undefined,
      'other routes never participate',
    )
  })

  it('returns a commit only for navigation from the client grid', () => {
    assert.equal(createClientEditCommit(undefined), undefined)
    assert.equal(createClientEditCommit({ target: frames.adminContent }), undefined)
    assert.equal(
      createClientEditCommit(options(routes.admin.lists.index.href())),
      undefined,
      'navigations from another page cannot morph a client row',
    )
    assert.equal(
      createClientEditCommit(options(baseUrl(), 'reload')),
      undefined,
      'reloads do not animate',
    )
    assert.ok(createClientEditCommit(options(baseUrl())))
  })

  it('adds the per-row transition type and suppresses the root crossfade', async () => {
    let fake = installTransition()
    let commit = createClientEditCommit(options(baseUrl('?offset=0')))!
    let commits = 0

    await commit(
      async () => {
        commits++
      },
      commitContext(baseUrl('?offset=0&editing=7')),
    )

    assert.equal(commits, 1)
    assert.ok(
      fake.started === 1 || !CSS.supports('selector(:active-view-transition-type(client-edit-7))'),
      'a supported platform starts one transition',
    )
    if (fake.started === 1) {
      assert.ok(fake.types.has('client-edit-7'), 'the row id becomes the transition type')
      assert.equal(fake.attrAtStart, true, 'root snapshots are suppressed for the named pair')
    }
    assert.equal(
      document.documentElement.hasAttribute('data-frame-transition'),
      false,
      'transition state is cleaned up after finishing',
    )
  })

  it('commits once without a transition for unrelated or reload navigations', async () => {
    let fake = installTransition()
    let commit = createClientEditCommit(options(baseUrl()))!
    let commits = 0

    await commit(
      async () => {
        commits++
      },
      commitContext(baseUrl('?offset=15')),
    )

    assert.equal(commits, 1)
    assert.equal(fake.started, 0)
  })

  it('falls back to a plain commit under reduced motion or without the API', async () => {
    let commits = 0
    stubReducedMotion(true)
    installTransition()

    await commitFrameWithTypeTransition(
      async () => {
        commits++
      },
      new AbortController().signal,
      'client-edit-1',
    )
    assert.equal(commits, 1)

    restoreViewTransition?.()
    restoreViewTransition = null
    let doc = document as ViewTransitionDocument
    let hadOwn = Object.prototype.hasOwnProperty.call(doc, 'startViewTransition')
    let original = doc.startViewTransition
    Object.defineProperty(doc, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: undefined,
    })
    restoreViewTransition = () => {
      if (hadOwn) {
        Object.defineProperty(doc, 'startViewTransition', {
          configurable: true,
          writable: true,
          value: original,
        })
      } else {
        Reflect.deleteProperty(doc, 'startViewTransition')
      }
    }

    await commitFrameWithTypeTransition(
      async () => {
        commits++
      },
      new AbortController().signal,
      'client-edit-1',
    )
    assert.equal(commits, 2)
  })
})
