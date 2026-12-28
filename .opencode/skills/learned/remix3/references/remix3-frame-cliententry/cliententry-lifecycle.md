# clientEntry Lifecycle

## What This Covers

The mount, hydration, re-render, and disposal traps of a `clientEntry`. Read this when the task involves:

- A component that updates repeatedly in one turn (`handle.update()` cascade warning/error), or deciding between per-row entries and delegation
- Interaction that silently stops working after sort/paginate/filter in a frame
- Loading data when the enclosing frame navigates to a different URL
- Registering global `document`/`window` listeners from an entry
- SSR-safety, mixin placement, and asset-server import constraints for a new entry
- Server-rendering a `clientEntry` whose data used to come from an embedded JSON script (serializable props, props refresh on frame navigation, hydration-only values, SSR test recipe)

For the frame/forms contract, see `frame-navigation.md`. For CSS/DOM patterns, see `cliententry-dom-and-styling.md`.

## clientEntry Cascade Limit

**Context:** A frame with many `clientEntry` components, or one component that calls `handle.update()` repeatedly from an event handler.

The runtime's cascade guard is **per component**, not per frame: `trackCascadingUpdate()` counts each component's updates within one event-loop turn (`vdom.ts:731-759`; total warning at `:743`, per-component throw check at `:748`). It logs a warning when the **total** reaches 50 and throws `handle.update() infinite loop detected in <name> after N cascading updates` only when **one component** exceeds 50 (both thresholds are the single `CASCADING_UPDATE_LIMIT` constant at `vdom.ts:669`). Many distinct entries that hydrate once each are not this bug. Avoiding per-row `clientEntry`s is still reasonable for no-JS, payload, and delegation reasons — not because 50 hydrations crash the frame.

> **Phase guard:** `handle.update()` during setup warns and skips; during render it throws `Cannot call handle.update() while <name> is running its <phase> function` (`vdom.ts:181-208`; setup warning at `:186-189`, render/before-first-commit throw at `:192-199`). Call it from an event handler or `handle.queueTask()`; event handlers themselves are supported. Avoid a render per `dragover`/scroll/resize for performance, not because the runtime rejects it.

**Server-rendered forms / delegation** remain the right shape for row actions (no-JS, smaller payload, one client entry). Server-rendered forms inside a Frame need `<CsrfTokenInput />`, `<input type="hidden" name="_method" value="DELETE" />` for method override, hidden inputs for offset/sort/order/filter state, `data-rmx-target="<frame-name>"` for frame-aware submission without full page navigation, and a redirect to the grid fragment URL (e.g., `/client/grid`) not the full page URL (`/client`).

Use when a frame logs the cascade warning/error, a single component updates repeatedly in one turn, or you are deciding between per-row `clientEntry`s and delegated/server-rendered row actions.

## mounted Guard After Frame Reload

**Context:** All admin context menus stopped working after sort/paginate/filter in a Remix 3 Frame-based admin panel. The root cause was a `let mounted = false` guard in each `clientEntry` closure that prevented re-attaching event listeners after Frame DOM replacement.

A `clientEntry` uses `let mounted = false` to prevent duplicate event listener registration:

```typescript
export const MyInteractive = clientEntry(
  import.meta.url + '#MyInteractive',
  function MyInteractive(handle: Handle) {
    let mounted = false

    return () => {
      let el = document.getElementById('my-element')
      if (!mounted && el) {
        mounted = true
        el.addEventListener('click', handler, { signal: handle.signal })
      }
      return <div />
    }
  },
)
```

After Frame-targeted navigation (sort, paginate, filter), the interactive behavior silently stops working because:

1. The Frame's DOM content is replaced with new HTML from the server
2. The `clientEntry` factory closure is **preserved** across Frame updates — only the render function re-runs
3. `mounted` is still `true` from the initial hydration, so the listener attachment is skipped
4. The new DOM nodes have no event listeners → component silently broken

**Solution:** replace the `mounted` guard with one of three patterns depending on the component architecture.

#### Pattern A: `ref()` with per-insertion AbortSignal

For components that render a DOM element (e.g., a hidden trigger div) inside the `clientEntry`'s JSX return value. The `ref()` mixin fires on every DOM insertion and provides an `AbortSignal` for cleanup:

```typescript
export const MyInteractive = clientEntry(
  import.meta.url + '#MyInteractive',
  function MyInteractive(handle: Handle) {
    return () => (
      <div
        mix={ref((el, signal) => {
          let table = document.getElementById('my-table')
          if (!table) return

          function onContextMenu(event: Event) {
            // ... handler logic ...
          }

          table.addEventListener('contextmenu', onContextMenu, { capture: true })
          signal.addEventListener('abort', () => {
            table.removeEventListener('contextmenu', onContextMenu)
          })
        })}
      />
    )
  },
)
```

`ref()` fires on every DOM insertion (initial hydration AND Frame replacement). The ref's `signal` fires when the element is removed (Frame navigation cleans up old listeners eagerly).

#### Pattern B: Table-identity tracking with AbortController

For components that query a **server-rendered** DOM element (not rendered by the clientEntry's return value). Track the DOM node identity and use a per-attachment `AbortController`:

```typescript
export const MyInteractive = clientEntry(
  import.meta.url + '#MyInteractive',
  function MyInteractive(handle: Handle) {
    let currentTable: HTMLElement | null = null
    let attachController: AbortController | null = null

    handle.signal.addEventListener('abort', () => {
      attachController?.abort()
    })

    return () => {
      let table = typeof document !== 'undefined'
        ? document.getElementById('my-table')
        : null
      if (table && table !== currentTable) {
        attachController?.abort()
        attachController = new AbortController()
        currentTable = table

        table.addEventListener('click', onClick, { signal: attachController.signal })
      }

      return <div />
    }
  },
)
```

On each render, compare the current DOM node against the cached reference. If different (Frame replaced the DOM), abort the old controller (removes old listeners) and attach fresh ones.

#### Pattern C: Remove `mounted` guard from existing `ref()` callbacks

For `ref()` callbacks that already exist but are guarded by `mounted`. The `ref()` only fires on actual DOM insertion (not on `handle.update()`), so removing the guard is safe:

```typescript
// Before (broken):
let mounted = false
ref((el) => {
  triggerRef = el
  if (mounted) return
  mounted = true
  table.addEventListener('contextmenu', onContextMenu)
  handle.signal.addEventListener('abort', () => {
    table.removeEventListener('contextmenu', onContextMenu)
  })
})

// After (fixed):
ref((el) => {
  triggerRef = el
  table.addEventListener('contextmenu', onContextMenu)
  handle.signal.addEventListener('abort', () => {
    table.removeEventListener('contextmenu', onContextMenu)
  })
})
```

The `mounted` guard is unnecessary for `ref()` callbacks because `ref()` fires only on DOM insertion (not on `handle.update()`), on Frame navigation the old element is removed and a new one is inserted → `ref()` fires again, and `handle.signal` cleanup ensures no listener leaks when the component is disposed.

Use when a `clientEntry` with listeners or DOM interactions silently stops working after Frame-targeted navigation, you see `let mounted = false` (or `let initialized = false`) guarding `addEventListener`/`document.getElementById`, or in admin grid context menus / inline edit controls inside a `<Frame>`.

## Post-Navigation Data Loading in clientEntry

**Context:** A `clientEntry` editor needs to load a different resource when the user clicks a sidebar link targeting the frame — the URL changes but the `clientEntry` closure is preserved.

A `clientEntry` reads its initial data from `location.search` (or a DOM attribute) on first hydration. When the enclosing `<Frame>` navigates to a different URL, the entry needs to detect the change and reload data. The **render function IS re-called** after frame navigation (the factory closure persists, only the render function re-runs), but calling `handle.update()` inside the render function has **timing issues**, and reading `location.search` is unreliable because address-bar updates may not be synchronized with the frame's actual URL. Symptoms: "click loads the list the first time, but subsequent clicks on different sidebar entries don't load anything" or "the form is blocking reloading after the first navigation".

Use `handle.frame.addEventListener('reloadComplete', ...)` to detect when the frame finished navigating, and read `handle.frame.src` (not `location.search`) as the source of truth for the frame's current URL:

```typescript
export const MyEditor = clientEntry(
  import.meta.url + '#MyEditor',
  function MyEditor(handle: Handle) {
    let loadedItemId: number | null = null
    let expectedItemId: string | null = null
    let loading = false
    let loadError = ''

    function loadFromServer(id: string) {
      loading = true
      handle.update()
      fetch(`/api/data/${id}`)
        .then((r) => r.json())
        .then((data) => { /* update state */ })
        .catch(() => { loadError = 'Failed to load' })
        .finally(() => { loading = false; handle.update() })
    }

    function reloadFromFrame() {
      if (handle.signal.aborted) return
      let url = new URL(handle.frame.src, location.origin)
      let id = url.searchParams.get('id')
      if (id === expectedItemId) return  // dedup — same item
      expectedItemId = id
      loadError = ''  // clear stale error on navigation
      if (id) {
        loadFromServer(id)
      } else {
        loadedItemId = null
        handle.update()
      }
    }

    // Listen for frame navigation
    handle.frame.addEventListener(
      'reloadComplete',
      reloadFromFrame,
      { signal: handle.signal },
    )

    return () => {
      // Initial mount: read from frame.src
      if (typeof document !== 'undefined' && !expectedItemId) {
        let url = new URL(handle.frame.src, location.origin)
        let id = url.searchParams.get('id')
        if (id) {
          expectedItemId = id
          loadFromServer(id)
        }
      }

      if (loading) return <div>Loading…</div>
      if (loadError) return <div>{loadError}</div>
      return <div>{/* render editor with data */}</div>
    }
  },
)
```

The `reloadComplete` event fires after the frame's active reload settles (`node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/frame.ts` at preview release `v0.0.20261215-main-8c0f8106`: `completeLoad` is defined at `:890`; `finishReload` dispatches `reloadComplete` at `:975`; the inherited-reload variant is `completeInheritedReload` at `:964`, and `settleReloadFinished` is the module-level at `:1632`). Since #12183 (pin `848e2fbe`) `reloadStart` is a `FrameReloadStartEvent` carrying the request details and a `finished` promise. Each direct `frame.reload()` announces its own `reloadStart`; a superseded reload finishes aborted and gets **no** `reloadComplete`, while the active reload completes. Ancestor-inherited reloads continue that active event pair. Direct loading transitions live in `startLoad` (`:797`) / `completeLoad` (`:890`) / `finishReload` (`:969`); initial lazy-frame viewport loads do **not** dispatch this pair. At this point `handle.frame.src` contains the just-rendered URL.

### Keeping focus in a field that lives inside the reloaded frame

A GET form inside the frame can submit after a debounce (live search). Two separate problems decide whether the user can keep typing:

- **The runtime's post-navigation focus reset moves focus to `document.body`.** Mark the submitted form `data-rmx-reset-focus="manual"` — `resolveFormNavigation` maps it to the Navigation API's `focusReset: 'manual'` (`node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/navigation.ts`, `normalizeResetBehavior` at `:159`, confirmed at the installed pin 2026-12-21 / `9ab112e2`), so the runtime stops stealing focus after the transition.
- **A failed navigation keeps focus; successful ones still reset it.** Since #12208 (pin `500bb65e`, `keepFocusAfterFailure` in the same `navigation.ts`), a navigation whose handler throws restores focus to the element that was focused when it started, before the abort settles — the old page stays rendered, so the visitor keeps their place. `data-rmx-reset-focus="manual"` opts out of both the reset and the restore.
- **The attribute alone is not enough when the field itself is re-rendered.** A frame navigation replaces the fragment's DOM (including the `<input>`), so focus still drops even with `focusReset: 'manual'`; verified on `/admin/uploads`, where the attribute alone left `document.activeElement === body`. Re-focus in `reloadComplete` (the new input exists there), and only when *this* entry initiated the navigation, so an unrelated reload cannot pull focus back. Keep the restore flag in the factory closure and clear it once used.

First application: `app/ui/filter-autosubmit.browser.tsx` (shared by `/admin/uploads`, `/admin/messages`, `/admin/lists`, `/admin/offering-configs`, and `/admin/resources` via its `formSelector` prop) + `form[data-uploads-filter]` / `form[data-messages-filter]` / `form[data-lists-filter]` / `form[data-offering-configs-filter]` / `form[data-resources-filter]` in their controllers; e2e `uploads-ux.test.e2e.ts` and `messages-ux.test.e2e.ts` assert the field keeps focus after the filter navigation. Since the 2026-12-26 §07 audit it also reads the destination `handle.frame.src` on `reloadComplete` to adopt/clear the server filter (reused inputs keep their old live value across frame swaps); `report1-filter-autosubmit.browser.tsx` does the same from the form's `data-report1-state`, and `page-size-select-sync.browser.tsx` re-applies `data-current-page-size` after a frame PRG reset.

### Gate live search off while a dirty-guarded inline panel shares the frame

`FilterAutoSubmit` submits with `form.requestSubmit()` — a **programmatic** submit
that dispatches `submit`, not `click`. `DirtyFormGuard` only intercepts `click`
(capture) and `beforeunload`, and `beforeunload` never fires for a frame
navigation. So a grid that renders BOTH a debounced live search AND an inline
edit/create panel in the same frame silently discards half-typed panel edits on
every debounce tick: the reload replaces the whole fragment (grid + panel) and
the guard never sees a click to confirm.

Fix: render the live-search entry only while no panel is open, so the explicit
Suchen button (a real click the guard intercepts) is the only search path during
editing:

```tsx
{!hasFormPanel ? <FilterAutoSubmit formSelector="form[data-resources-filter]" /> : null}
```

First application: `app/ui/admin-resources-page.tsx` (`hasFormPanel = !!(editRow ||
creating)`). The lists/messages/uploads grids still render `FilterAutoSubmit`
unconditionally; `/admin/lists` has inline panels + `DirtyFormGuard` and is the
known latent instance. No dedicated regression yet — a future guard should type
into the filter with a dirty panel open and assert the edits survive (or the
confirm fires). Related: the panel forms themselves must stay `novalidate` so the
server's inline errors own validation (see `frame-navigation.md`).

### `reloadStart` — synchronous pre-reload hook

`reloadComplete` is the *post*-render hook; `reloadStart` is its synchronous counterpart, dispatched at the **top of a direct reload before any content is fetched or rendered** (`.../src/runtime/frame.ts` at preview release `v0.0.20261221-main-9ab112e2`: `startLoad` at `:797` dispatches the direct event through `notifyReloadStart` at `:877` (definition `:766`); inherited reloads start with `startInheritedReload` at `:911`, dispatch at `:944`, and complete through `completeInheritedReload` at `:964` — re-pinned 2026-12-15 in the §06 audit). Use it for work that must still see the outgoing frame state:

- **Flush pending edits before the frame swaps content.** `beforeunload` never fires for a frame navigation, so an edit still inside a debounce window would be lost; a `reloadStart` listener can still attribute it to the outgoing resource from the preserved factory state.
- **Show real loading feedback for the swap.** Set a `loading` flag in the closure and clear it in the `reloadComplete` handler. A superseded reload finishes aborted without `reloadComplete` (#12183), so a simple boolean self-heals when the newest `reloadStart` sets it again and the active reload completes; use `event.finished` when you need per-request completion.

Both events fire on the entry's `handle.frame`, and the factory closure survives the reload, so the flag round-trips:

```typescript
// inside the clientEntry factory
let loading = false

function onReloadStart() {
  flushPendingEdits()        // keepalive write of any debounced edit
  loading = true
  void handle.update()
}

function onReloadComplete() {
  hydrateFromFrameDocument() // read the new server state — see the section above
  loading = false
  void handle.update()
}

if (typeof document !== 'undefined') {
  handle.frame.addEventListener('reloadStart', onReloadStart, { signal: handle.signal })
  handle.frame.addEventListener('reloadComplete', onReloadComplete, { signal: handle.signal })
}
```

A loading flag like this is easy to leave **dead**: if a `loading`/`loadingList` branch exists but the flag is only initialized and cleared (never set `true`), the branch never renders. Grep the setter before trusting the branch. First application: `app/actions/lists/public/lists-client.tsx` (`beginFrameReload` sets it; `reloadFromFrame` clears it), tested by `app/actions/lists/public/lists-loading.test.browser.tsx`.

### Frame-Only Navigation (replace `window.location.href`)

When you need to programmatically navigate the frame (e.g., after saving data), call `handle.frame.reload({ src: href })` instead of `window.location.href` (remix #11938). It sets and retains the frame source atomically.

```typescript
function navigateFrame(href: string) {
  handle.frame.reload({ src: href }).catch(() => {}) // returns Promise — suppress unhandled rejection
}
```

`reload()` also accepts `{ method, encType, body }` for imperative frame submissions without a history change: GET encodes the `FormData` into the source query, POST defaults to URL encoding, and `multipart/form-data`/`text/plain` are selectable via `encType`.

The `.catch(() => {})` is required because `handle.frame.reload()` returns a `Promise<AbortSignal>` and may reject on network errors.

### Avoiding Race Conditions (AbortController)

If the user clicks sidebar entries rapidly, multiple `reloadComplete` events can fire while previous fetches are still in flight. Cancel the previous fetch:

```typescript
let loadController: AbortController | null = null

function reloadFromFrame() {
  if (handle.signal.aborted) return
  let url = new URL(handle.frame.src, location.origin)
  let id = url.searchParams.get('id')
  if (id === expectedItemId) return
  expectedItemId = id
  loadController?.abort() // cancel previous in-flight fetch
  loadController = new AbortController()
  if (id) {
    loadFromServer(id, loadController.signal)
  }
}

async function loadFromServer(id: string, signal?: AbortSignal) {
  try {
    let response = await fetch(`/api/data/${id}`, signal ? { signal } : undefined)
    if (signal?.aborted) return
    // ... process data ...
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return
    loadError = 'Failed to load'
  }
  if (signal?.aborted) return
  loading = false
  handle.update()
}
```

Use when a `clientEntry` inside a `<Frame>` must reload data on frame URL changes, the editor works on first load but stops responding to sidebar/frame clicks, you see `let initialized = false` guarding reads from `location.search`/DOM attributes, or rapid sidebar clicks show stale data. Complementary to the mounted-guard patterns above — use both when the component has listeners AND needs to reload data.

## Server-Rendering a clientEntry That Read a DOM JSON Script

**Context:** A page is client-only because its `clientEntry` reads an embedded
`<script id="…-data" type="application/json">` during render and returns a
placeholder when `typeof document === 'undefined'` (the appointment grid did this
until 2026-10-31). The server already has the data; passing it as a serializable
prop lets the server render the real layout.

1. **One copy of the data.** Build one serializable object in the page, pass it
   as a prop, and delete the page-level JSON script. The client entry serializes
   the props once into the runtime's `rmx-data` script
   (`@remix-run/component/src/server/stream.ts` `buildEntrySegment` /
   `buildRmxDataScript`; `escapeScriptJson` replaces every `<` with `\u003c`, so
   user titles cannot break out). Keeping the old script duplicates the payload.
2. **Read props in render, not the DOM.** Remove the
   `typeof document === 'undefined'` placeholder branch. Keep a `readData()` DOM
   fallback only if browser tests mount the entry without props.
3. **A preserved client entry receives new props on frame navigation** — this is
   what makes prop-carried data safe. On reconcile, `renderClientEntryBoundary`
   builds `jsx(node.type, node.props, node.key)` and calls
   `clientEntries.render(...)` (`runtime/vdom.ts:2627-2656`, element at `:2652`),
   which forwards to the existing boundary owner's `root.render(element)`
   (`runtime/frame-runtime.ts:260`, inside `clientEntries.render` at `:246-271`;
   since #12429 the client-entry boundary runtime is an optional subsystem on
   the frame runtime, at source `9ab112e2`). The factory closure
   survives; the render re-runs with the new props. Do not add a
   `reloadComplete` DOM re-read for data that now travels in props.
4. **Hydration-only values stay out of the first client render.** A server/client
   `new Date()` (today/timezone) disagrees across environments. Pass the server
   value in the data (e.g. `todayMs` = UTC day) for SSR + hydration; correct it in
   `handle.queueTask` after the first commit and call `handle.update()` only when
   the local value differs. The hydration render stays identical and the browser's
   local day still wins afterwards.
5. **SSR tests must strip the data scripts.** Remove every
   `<script type="application/json">…</script>` before asserting a title/header,
   or the assertion can pass on the serialized props instead of the layout. Put
   the inlining marker on **both** render branches — a marker that exists only in
   the normal branch (e.g. a day header) fails on an empty week and makes the test
   lie about inlining.
6. Server tests that need the data can parse it from `rmx-data` by recursively
   finding the entry whose `exportName` matches the component, instead of
   assuming a page-level script.
7. Prove the refresh in an e2e: click a frame link that changes the data, assert a
   server-rendered value the entry owns changes by the expected delta, and assert
   the document `load` count stays at 1.

**Pitfall:** an optional prop with a DOM fallback is a server crash waiting for the
next call site that forgets it (`readData()` on the server touches `document`).
Require the prop on the page path, or make the fallback throw a named error.
The security-sensitive variant is silent rather than a crash: a `_csrf` meta
fallback emits `value=""` during SSR and 403s a native submit before hydration
(see `security-gotchas/security-middleware.md`).

**First application:** `app/ui/appointment-page.tsx` (`gridData` prop),
`app/ui/appointment-grid.browser.tsx` (props render, `data-appointment-grid` on
both branches, `data-day-date`), `app/ui/appointment-grid.test.ts` (SSR +
`rmx-data` parser), `app/ui/appointment-grid-gestures.test.browser.tsx` (prop-only
render), `app/actions/appointment/appointment-grid-week-nav.test.e2e.ts`
(props refresh after frame navigation).

## Registering Global Document Listeners from a clientEntry

**Context:** A `clientEntry` needs a global `document`/`window` listener (e.g., a delegated `dragstart` handler for sidebar rows that live outside the entry's own JSX). This records the *timing* trap.

> Line references below revalidated 2026-11-25 against preview release `v0.0.20261125-main-24311e52` / source `24311e52` (#12429/#12435 merged `reconcile.ts` and the handle helpers into `runtime/vdom.ts`, moved vnode/host primitives to `runtime/vnode.ts`, and made the mixin runtime closure-backed; earlier `9e4da4d3`/`5af14d52`); the installed `@remix-run/component` source (`node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/`) is in sync for these files.

### `ref()` does fire on hydration — the real trap is deferred hydration

A `document.addEventListener` inside a `ref()` on a stable root can *appear* never to register, but the cause is not SSR-vs-hydration insertion. Verified against the pinned vendor tree:

- `ref()` is driven by the mixin `insert` event (`@remix-run/component/src/runtime/mixins/ref-mixin.ts:14-17`).
- During hydration the reconciler adopts a matching SSR element and binds the mixin runtime with `reclaimed = false` (`aux.mix?.bind(committed, context, reclaimed, bindParent)` at `@remix-run/component/src/runtime/vdom.ts:2442`, with `reclaimed` computed at `:2212-2218`; `MixinRuntime.bind` at `runtime/mixins/mixin.ts:1168-1194` queues the bind and `flushCommitOp` dispatches `insert` at `:1226-1244`), so `insert` is dispatched on the client and `ref()` fires at hydration.
- The `reclaimed` variant, which dispatches `reclaimed` instead of `insert`, is selected when the mixin driver reclaims a persisted node (`vdom.ts:2212-2218` calls `driver.reclaim(...)`; `MixinDriver.reclaim` at `runtime/mixins/mixin.ts:694-699`) — not for plain hydration.

What actually breaks is **timing**. Client entries hydrate lazily (deferred import map, notably slow in Firefox — see `remix3-client-entries` (`references/remix3-client-entries/interactivity-runtime.md`)), so no listener exists until the entry's factory body and first render have run. A `setTimeout(0)` scheduled earlier in the page lifecycle, or a synthetic event dispatched as soon as the SSR-rendered markup appears, fires before that. The same applies to a *manual* check: dispatching events immediately after load proves nothing.

### Solution

Register one-time global setup in `handle.queueTask()`, which is a no-op during SSR and runs after the client commit:

```typescript
handle.queueTask(() => {
  document.addEventListener('dragstart', onDocumentDragStart, { signal: handle.signal })
  document.addEventListener('dragend', onDocumentDragEnd, { signal: handle.signal })
})
```

A queued task runs after the next commit; `handle.signal` cleans the listeners up on disposal. If the listener owns a specific element, `ref()` on the stable root is equally valid. Do not use `typeof document` to guard listener registration — reserve it for render-time DOM reads with a server fallback.

### Testing a clientEntry drag gesture (e2e)

**SSR markup looks the same before and after hydration, so waiting for a control the entry renders proves nothing.** A `clientEntry` is server-rendered too, so its toolbar/controls are already in the initial HTML; hydration happens later, when the deferred module loads. Asserting on that markup, or dispatching events as soon as it appears, silently tests nothing.

Observe a side effect of the handler instead. For a confirm-gated gesture, override `window.confirm` so it records that it was called, then drive the gesture until the count increases:

```typescript
await page.evaluate(() => {
  let root = document.documentElement
  root.dataset.confirmCalls = '0'
  window.confirm = () => {
    root.dataset.confirmCalls = String(Number(root.dataset.confirmCalls ?? '0') + 1)
    return false // decline: applies nothing, so retries are harmless
  }
})

let calls = 0
for (let attempt = 0; attempt < 60 && calls === 0; attempt++) {
  await dragList(page, sourceId, targetId) // one synthetic dragstart/dragover/drop
  await page.waitForTimeout(250)
  calls = Number(await page.evaluate(() => document.documentElement.dataset.confirmCalls))
}
assert.ok(calls > 0, 'the drag must be handled once the client entry hydrates')
```

Two rules keep this honest:

- **Stop dispatching as soon as the handler runs** when the gesture applies something. Retrying *after* a merge/mutation was issued can apply it twice; retrying only *before* the handler has run cannot.
- **Assert on a side effect, not on absence.** "Nothing changed" also passes when the drag was never handled — the prompt count is what distinguishes a declined gesture from an unhandled one.

Also guard `e.dataTransfer` before touching it in drag handlers — Firefox ignores the `dataTransfer` init-dict in `new DragEvent('dragstart', { dataTransfer })`, so it is `null` in synthetic events:

```typescript
if (e.dataTransfer) {
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData('text/x-list-id', String(sourceId))
}
```

**Scope of that caveat (re-checked on Firefox 155, 2026-09-10):** it is a `dragstart` limitation, not a general one. `dragover` and `drop` events built with `new DragEvent(type, { dataTransfer })` **do** carry `dataTransfer.types`, so a test can assert on the payload kind there — the uploads drop-guard tests read `types.includes('Files')` from a synthetic `dragover`/`drop` pair and pass in the Firefox project (`app/actions/admin/uploads/uploads-dropzone.test.e2e.ts`). Keep the defensive `if (e.dataTransfer)` guard in handlers regardless, and do not assume a `dataTransfer` set in a synthetic `dragstart` survives to the later events of the same gesture.

### Testing a re-attaching entry: wait for the hydration marker, not the markup

An entry whose `init()` re-runs on every frame `reloadComplete` (uploads bulk delete/download, dropzone) aborts the previous listener set, attaches the new one, and then re-applies its selection store to the visible inputs. A Playwright `check()`/`click()` that lands in that window is dropped by the missing listener **and** reverted by the re-sync, so it surfaces as `locator.check: Clicking the checkbox did not change its state` — intermittently, and even when the file runs alone.

Those entries stamp `form.dataset.<name>Ready = 'true'` at the end of `init()` (`admin-uploads-bulk-delete.tsx`, `admin-uploads-bulk-download.tsx`, `admin-uploads-dropzone.tsx`). Wait for that marker before interacting, and wait for it **again** after any frame reload that replaces the form — the replaced element starts without the attribute. `uploads-bulk-delete.test.e2e.ts` and its `-bulk-download` sibling show both patterns.

**A marker the entry itself hides needs `state: 'attached'`.** The bulk toolbar is server-rendered (bulk delete still works without JS) and the entry hides its whole `[data-bulk-group]` wrapper in `update()` while the selection is empty. Because the marker lives on a form *inside* that wrapper, `locator.waitFor()`'s default `state: 'visible'` now times out with `locator resolved to hidden <form … data-bulk-delete-ready="true">` even though hydration has already finished — the attribute is present, the element is deliberately not visible. Pass `{ state: 'attached' }` for the marker wait and keep any visibility wait for the toggle itself:

```ts
let bulkReady = page.locator('[data-bulk-delete-form][data-bulk-delete-ready]')
await bulkReady.waitFor({ state: 'attached', timeout: 15_000 })  // hydration marker

let bulkGroup = page.locator('[data-bulk-group]')
await bulkGroup.waitFor({ state: 'hidden', timeout: 5_000 })     // toolbar starts collapsed
…check a row…
await bulkGroup.waitFor({ state: 'visible', timeout: 5_000 })    // revealed on selection
```

This applies whenever a hide-after-hydration change touches an element that carries (or contains) a readiness marker: relax only the marker waits to `attached`, and use `hidden`/`visible` only for the toggle assertion itself (`uploads-bulk-delete.test.e2e.ts`, `uploads-bulk-download.test.e2e.ts`).

## HMR Entry Identity (timestamped hrefs)

**Dev-only.** Under HMR a frame response can carry a client-entry href newer than the live one (`getScriptEntry`/`getHref` retain the HMR timestamp, remix #11980). The runtime compares client-entry identity with exactly **one** 13-digit `t=` query segment ignored — `HMR_TIMESTAMP_QUERY_SEGMENT_PATTERN = /^t=\d{13}$/` at `@remix-run/component` `src/runtime/diff-dom.ts:19` (compiled to `dist/runtime/diff-dom.js`), applied by `getClientEntryComparisonUrl` at `:25-31` and stripped at `:28` — so the existing entry keeps its state instead of remounting. Two `t` segments means nothing is ignored and the entries are treated as different. Production hrefs are fingerprinted, not timestamped, so this never fires in a build.

## clientEntry Authoring Constraints (SSR-safe DOM, mixin placement, asset-server imports)

**Context:** Distinct failures when authoring a new remix/component `clientEntry`: `ReferenceError: document is not defined` during server render, TS/JSX parse errors from misplaced mixins, `AssetServerCompilationError: IMPORT_NOT_ALLOWED`, and a hydrated entry that replaces the whole document with the error card.

1. **SSR `document is not defined`** — calling `document.*` in the clientEntry function body (outside a `ref` callback / event handler) executes during server-side render, where `document` doesn't exist. The request still returns 200 but the server logs a stack trace pointing at the component body.
2. **`ref` and `on` are mixins, not JSX attributes** — they must live inside `mix={[...]}`, not as standalone `ref={...}` / `on('click', ...)` attributes. Standalone usage throws TS1003/TS1382 parser errors.
3. **`.filter(Boolean)` breaks `on` type inference** — a mix array containing a `false` literal (from `cond && css({...})`) widens the element type to include `boolean`, so `on('keydown', ...)` falls back to `EventType<Element>` and rejects `keydown`/`click`. Use a spread conditional instead.
4. **Asset server import boundary** — client entries are compiled by the asset server whose `allowFiles` (in `remix.json`; spread into `createAssetServer` in `app/assets.ts`) permits `app/**/public/**`, `app/ui/**`, `app/assets/**`, `app/routes.ts`, and an explicit allowlist of browser-shared `app/utils/*` modules (18 files as of 2026-12-28; not `app/utils/**` — guide 09 treats the list as a security boundary; `app/asset-boundary.test.ts` derives and pins it). A pure helper imported from outside those (e.g. a module under a non-public `app/actions/…` path) fails with `IMPORT_NOT_ALLOWED`; move it to `app/utils/` (as `lists-keyboard.ts` was), add it to the point-fix `allowFiles` entry, and re-export it from the actions module.
5. **Serialized props: `css()` mixins yes, behavior mixins no** — a `clientEntry`'s props cross the client boundary by JSON serialization (`createHydrationPropsReplacer`/`transformProps`). Since #12125 `css()` mixins in props (including arrays like `mix={[css(base), css(active)]}`) keep their styles and hydrate; `on()`, `ref()`, and custom `createMixin()` mixins cannot cross and report an explicit error telling you to render those elements inside the entry. An entry's **own** render output is always safe: `css()` on the element the entry returns is composed during SSR and re-created with a live `type` on the client.

6. **`indeterminate` is a DOM property, not an HTML attribute** — `<input type="checkbox" indeterminate={cond}>` is patched as a property by the component runtime, so SSR emits no `indeterminate` attribute at all. Server tests cannot assert it from HTML; assert `input.indeterminate` in a browser test (the select-all checkbox in `lists-view.tsx` is covered this way). The visible checked state still comes from `checked`; keep both in sync when the selection is partial.

**Solution:**

1. Do all DOM work inside `ref()` callbacks (client-only), or guard top-level reads with `if (typeof document === 'undefined') return`.
2. Put `ref`/`on` mixins inside `mix={[...]}`.
3. For conditional mix entries next to `on`/`ref`, use the spread form: `...(cond ? [css({...})] : [])` — never `cond && css(...)` + `.filter(Boolean)`.
4. Put shared pure logic used by client entries in `app/utils/` (with the `.test.ts` colocated), and import it via `../../utils/...`.
5. `css()` mixins may live on elements passed as `clientEntry` props (`children`, `fallback`, …) since #12125; keep `on()`/`ref()`/custom mixins off those props and render those elements inside the entry's own render function. Grep the entry's props for `mix=` before shipping.

Use for any new `clientEntry` in a Remix 3 app, `ReferenceError: document is not defined` logged during a `.browser.tsx` request, `AssetServerCompilationError: IMPORT_NOT_ALLOWED` on a client-entry import, TS parse errors on `ref={...}`/`on(...)` used as standalone attributes, or a hydration-time error card reporting that only `css()` mixins can be serialized in client-entry props.

## Prefer `handle.queueTask()` over `requestAnimationFrame` for post-update DOM ops

**Source:** `remix3-queuetask-over-raf`, captured 2026-08-04. A frame clientEntry (`app/ui/appointment-grid.browser.tsx`) used `requestAnimationFrame` to focus an input after `handle.update()`; `queueTask` is the vendor-blessed, abortable replacement.

### Rule

When a DOM operation must run **after the DOM reflects a `handle.update()`** — focusing a freshly
revealed input, `scrollIntoView`, scrolling an ancestor, or `getBoundingClientRect` measurement —
use `handle.queueTask(() => { ... })` **not** `requestAnimationFrame`.

```typescript
// ❌ Don't: rAF timing is a guess; it is NOT aborted on re-render and can steal focus
handle.update()
requestAnimationFrame(() => draftInput?.focus())

// ✅ Do: queueTask runs after the DOM changed from this update and is aborted on the next render
handle.update()
handle.queueTask(() => {
  draftInput?.focus()
})
```

### Why `queueTask`, not `requestAnimationFrame`

- `queueTask` is documented by the vendor as running "a task during the commit after the next
  update", for when "DOM measurement or another update must happen as part of that flush" (see
  Authority below). `rAF` is a paint-timing primitive that says nothing about whether the Frame's
  DOM mutation has flushed.
- `queueTask` is **abortable on re-render**: rapid `draft → cancel` in `appointment-grid` previously
  let the `rAF` callback fire and steal focus onto a now-removed input. With `queueTask` the task is
  cancelled when the component re-renders.

### `ref` callback stays valid for self-focus-on-mount

If the element focuses *itself* the moment it mounts, a `ref` callback is the cleaner idiom and needs
no `queueTask`:

```typescript
<input mix={[ ref((el) => { if (el) { el.focus(); el.select() } }) ]} />
```

This is NOT the same as the rAF anti-pattern and should not be "fixed" into `queueTask`.

### Where `queueTask` does NOT apply (avoid scope creep)

`queueTask` attaches to a Frame **render**. It cannot be used where there is no `handle.update()`:

- **Imperative DOM insertion** — `document.createElement('input')` + `cell.appendChild(input)` then
  `input.focus()` (e.g. `client-grid-inline-edit`, `list-name-edit`). The element is inserted
  synchronously; focus right after `appendChild` is correct. `queueTask` has no render to attach to.
- **Imperative class toggles** — `drawer.classList.toggle(...)` then `closeBtn.focus()`
  (`nav-toggle`). No Frame render; synchronous focus is correct.

### Authority

Guide 05 §"DOM work with ref and queueTask" and the `Handle` type own the `queueTask` contract. The app rule is the phase guard: `handle.update()` is valid from an event handler or `handle.queueTask()`, never from setup or render.

### App sites

`app/ui/appointment-grid.browser.tsx` uses `queueTask` for `startDraft`/`startEdit` focus. The `renameInputs.get(appt.id)` lookup inside `startEdit` stays valid because ref callbacks run during commit, before `queueTask`.
