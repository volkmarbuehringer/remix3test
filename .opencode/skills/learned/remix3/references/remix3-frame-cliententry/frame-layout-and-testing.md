# Frame Layout, Targets, Flash, and Testing

**Consolidated:** 2026-12-17 from `frame-layout-and-testing.md`, `session-flash-frames.md`.

## What This Covers

Frame layout wiring and how to verify frame-rendered output. Read this when the task involves:

- Embedding a nested `<Frame>` panel inside a sidebar-layout page
- Registering frame targets as content-only vs full-shell
- A `<Frame>` reload ignoring a server-rendered `<input defaultValue>`
- Asserting on a frame-rendered fragment in a server test without a browser
- Timing an e2e click so it lands after the named frame is registered

For the navigation/forms contract, see `frame-navigation.md`. For the entry lifecycle, see `cliententry-lifecycle.md`.

**Re-validated:** 2026-12-15 at pin `v0.0.20261215-main-8c0f8106` (chapter 06 byte-identical md5 `c52b8f8b82413e447a0bee62c65286cf` across all retained installs; app drift: `AppointmentTitleAutocomplete` uncontrolled `defaultValue` fixed below). **2026-12-26 §07 re-audit:** `07-streaming-ui-with-frames.md` md5 `4ff1d4a55730911f8d250b104fe33e31` at `9ab112e2`; fixed stale reused `<input>`/`<select>` values on clear-link/reset frame navigation (`FilterAutoSubmit` uses `handle.frame.src`, report1 `data-report1-state`, `PageSizeSelectSync` resets select+cleared custom input) and restored `data-rmx-target` on report1/grid/dashboard/cancel/upload/page-size/breadcrumb controls.

## Frame Target Registration & Content-Only Panels

**Context:** Moving admin agent routes under `/admin` with a sidebar, embedding a nested "panel" frame that loads other admin pages. Two symptoms appeared in sequence: a duplicate MainNav navbar in the panel, then a duplicate sidebar.

A `<Frame name="X" src="/path">` fetches its content with `X-Remix-Target: X`. The sidebar layout (`createSidebarLayout`/`ShellOrFragment`) only renders a **fragment** when the incoming `X-Remix-Target` is in its registered set (`frameTarget` + `acceptFrameTargets`), or in `contentOnlyTargets` (which renders bare page content).

Three failure modes:

1. **Unregistered target → duplicate navbar**: Load `/admin/users` into a frame named `agent-events-panel`. The request carries `X-Remix-Target: agent-events-panel`, which isn't accepted → `isFrameRequest()` is false → `ShellOrFragment` renders `<Layout><Frame name={frameTarget} src={url}/></Layout>` (the frame target defaults to the top frame), so the full page (`Layout` with public `MainNav`) renders INSIDE the panel → a second navbar, because the URL re-enters the `admin-content` frame.
2. **Registered target → duplicate sidebar**: If you "fix" mode 1 by adding the panel name to `acceptFrameTargets`, the admin fragment includes the sidebar shell → the panel now shows a second sidebar (the host page already renders via `renderAdminPage` with the sidebar on the left).
3. **Frame-name collision**: `getNamedFrame(name)` resolves within the current document's runtime and falls back to the top frame. If a page living inside the `admin-content` frame embeds another frame ALSO named `admin-content`, sidebar `NavLink`s (target `admin-content`) resolve to the inner panel instead of the page frame.

### Solution

#### Centralize frame names

Keep every frame name in one `frames` const so the `<Frame name>`, `data-active-frame`, SSE navigate targets, and the layout's target lists cannot drift:

```tsx
// app/routes.ts
export const frames = {
  adminContent: 'admin-content',
  listsContent: 'lists-content',
  appointmentContent: 'appointment-content',
  appointTypes: 'appoint-types',
  agentEventsPanel: 'agent-events-panel',
  supportAgentPanel: 'support-agent-panel',
} as const
```

#### Register panel targets as content-only

`createSidebarLayout` gained a `contentOnlyTargets` set. When `X-Remix-Target` matches one, `ShellOrFragment` returns just the page content (`children`) — no sidebar shell, no `Layout` shell:

```tsx
export type SidebarLayoutConfig<ID extends string> = {
  frameTarget: string
  acceptFrameTargets?: string[]
  contentOnlyTargets?: string[]   // render only children for these targets
  // ...
}

// ShellOrFragment
let target = getContext().request.headers.get('X-Remix-Target')
if (target != null && contentOnlyTargetSet.has(target)) {
  return children
}
```

Register the panel names as content-only (NOT as full-shell accepted targets):

```tsx
createSidebarLayout<AdminNavItem>({
  frameTarget: frames.adminContent,
  acceptFrameTargets: [frames.listsContent],
  contentOnlyTargets: [frames.agentEventsPanel, frames.supportAgentPanel],
  // ...
})
```

#### Every layout that can host a panel needs the target in its own set

The admin sidebar layout's `contentOnlyTargets` is not global. The Verwaltung
renderer (`renderVerwaltungPage`, `app/ui/verwaltung-layout.tsx`) has its own
`FRAME_TARGETS` set and must list every content-only panel that can navigate to
`/verwaltung/*` — `adminContent`, `listsContent`, `agentEventsPanel`, **and
`supportAgentPanel`**. The support agent's `routeNavigate` tool always targets
`support-agent-panel`, and its system prompt recommends `/verwaltung/appointments`,
`/verwaltung/resources`, and `/verwaltung/offerings`. Before the 2026-12-11 §06
re-audit, `supportAgentPanel` was missing there, so those routes returned a full
`<html>` document (`126 KB` for offerings) into the panel — the exact unregistered-
target failure mode above, one layer down. Adding the target made them fragments
(`77 KB`/`55 KB`) and lets `frameRedirects()` follow a same-section PRG inside the
panel. `app/frame-targets.test.ts` pins a Verwaltung page for this target in both
the document-shell and flash-fragment lists; the support-agent controller test pins
the SSE event's `support-agent-panel` target.

#### Name no frame on a standalone page

`getSelfFrameTarget()` (`app/utils/frame-target.ts`) returns the frame named by
`X-Remix-Target` and `undefined` when the request is not a frame subrequest. Do not
default a missing target to `admin-content`: a standalone page (the Verwaltung
section, or a full-document POST re-render) has no mounted frame of that name, so
the runtime performs a **document navigation** for every `data-rmx-target` link or
form (guide 07 §"Target a frame from a link"). Omitting the attribute lets the
runtime reload the top frame (a soft whole-document navigation). Keep the
current-target pass-through so a grid loaded into an agent panel stays in that
panel. The §06 audit (2026-11-15) fixed the old fallback; `frame-target.test.ts`
and the Verwaltung standalone-page test pin it. `safeNavigate()`
(`app/utils/frame-utils.ts`) mirrors the rule for programmatic navigation: reload
a named/containing frame, but keep `window.location.href` when the containing
frame is the top frame — a top-frame `reload({ src })` swaps the document without
updating the browser URL.

#### Use unique names for nested panels

A frame nested inside the `admin-content` frame must have a DIFFERENT name than `admin-content`. Otherwise sidebar navigation (target `admin-content`) hits the inner panel frame.

#### Prefer panel navigation over whole-page navigation when streaming continues

If an action navigates the panel AND then continues streaming a workflow result into the same SSE connection, do NOT navigate the whole page — that tears down the connection and loses the result. Navigate the panel frame and let it reload on completion.

Use when embedding a nested `<Frame>` (panel) inside a page that already renders a sidebar layout, after changing a frame's `name`/`data-active-frame`/SSE navigate `target`, seeing a second navbar or second sidebar inside a frame, or sidebar navigation jumping into the wrong (inner) frame.

### A nested `<Frame>` inside a fragment-hydrated frame never registers

**Context:** Building a master–detail view — a list page inside the `admin-content` frame that embeds a second `<Frame name="admin-chatlog-detail">` pane, with row links carrying `data-rmx-target="admin-chatlog-detail"`.

**Symptom:** clicking a row ignores the target and replaces the WHOLE document. The network entry carries `X-Remix-Target: undefined` (not the pane name), and the outer page's DOM — list and all — is gone.

**Cause (verified against the pinned `remix` build in this repo):**

- `admin-content` renders with a `fallback`, so it is a **non-blocking** frame: the root document ships only `<!-- rmx:f:id -->` plus a template, and the frame's real content arrives from a second fetch and hydrates through `frame.ts`'s `resolveAndRenderReload` → fragment render path.
- That path builds a `responseContext` from the fragment's own `rmx-data` (the one naming the nested frame) and calls `createSubFrames`, but the nested marker never ends up registered in the runtime's `namedFrames` map. `handle.frames.get('<nested-name>')` returns `undefined` in a `clientEntry`'s `queueTask` — and still does seconds later.
- `navigation.ts` resolves a target through the frames handle (`options.get(name)`, backed by the per-`run()` `NamedFrameRegistry` created in `run.ts`; the module-level `getNamedFrame(name)` in `frame.ts` reads the most recently started runtime); when the named target is missing it now calls `fallbackToDocumentNavigation(...)` and returns instead of falling back to `topFrame`, so the row link does a full document navigation rather than loading the pane. That is the `X-Remix-Target: undefined` you see — the header is only set when the lookup succeeded.

**Rule:** a nested `<Frame>` must be present in the **server-rendered** response of the frame that hosts it. Never mount it conditionally from client state, and never rely on one appearing in a fragment a parent frame fetches afterwards — if the pane's `<Frame>` only renders once a selection exists, the selection can never be made.

**Working shape** (`app/ui/admin-chatlog-page.tsx` + `app/ui/admin-chatlog-detail.browser.tsx`):

```tsx
// Always rendered, even with nothing selected: the frame source points at an
// invalid id so the endpoint answers with its empty state and loads no messages.
<Frame
  name="admin-chatlog-detail"
  src={routes.admin.chatlog.fragments.detail.href({ id: 'none' })}
  fallback={<div>Konversation wird geladen…</div>}
/>
```

Then drive that frame directly from the entry — `frame.reload({ src: href })` on click — rather than through `data-rmx-target` on the row links, and keep the `href` on the link for the no-JS fallback.

**Two follow-on traps this exposes:**

1. **The handle resolved at setup can be replaced.** `handle.frames.get(name)` inside `queueTask` may return a handle whose `reloadComplete` never fires for later loads (verified: the listener never ran for a pane that demonstrably updated). Drive focus/settle logic off a `MutationObserver` on the pane DOM instead of the handle's events.
2. **A repeated identical fragment produces no mutation.** When a pane already shows the same "not found" fragment (a remembered selection whose thread was deleted), re-rendering it changes nothing in the DOM, so an observer-only settle check never runs and the dead pane stays open. Call the settle check explicitly after the reload promise you awaited, in addition to the observer.

**Validated:** 2026-09-11 empirically in `/home/lucky/remix3test` with Playwright (frame request header, two-column layout, persistence across reload, stale-selection collapse); the `frame.ts`/`navigation.ts` source refs above revalidated 2026-11-12 against preview release `v0.20261113.33720-main-5af14d52` / source `5af14d52`.

Use when a nested `<Frame>`'s `data-rmx-target` silently navigates the whole document, `X-Remix-Target` is undefined on a frame request, `handle.frames.get('<name>')` returns undefined for a frame visible on the page, or a client-mounted frame pane never loads.

## Frame Input Value Preservation

**Context:** When a Remix Frame reloads with new server-rendered HTML containing `<input value="...">`, the `defaultValue` is silently ignored. The input keeps its previous value (or stays empty).

Remix Frames use DOM reconciliation when updating content on `frame.reload()`. When an `<input>` element is reused, the reconciliation skips the live `value` update (the `shouldPreserveInputValue`/diff behavior), so the server-rendered `defaultValue` is never applied. This affects filter/search inputs with `defaultValue={filterParam}` on Frame-reloaded pages, any form input that relies on `defaultValue` inside a Frame, and GET form submissions with `data-rmx-target` that navigate the frame.

**Solution — set `.value` directly after the frame reload completes**, bypassing the diff:

```typescript
function restoreFilterValue(url: string) {
  let filterValue = new URL(url, window.location.origin).searchParams.get('filter') ?? ''
  for (let input of document.querySelectorAll<HTMLInputElement>('input[name="filter"]')) {
    input.value = filterValue
  }
}

// In handleNavigate:
frame.reload({ src: href }).then(
  () => restoreFilterValue(href),
  (err) => handleError(err),
)
```

For values that should persist across navigations (e.g. the user's last search), store the value and restore it when no URL parameter is present:

```typescript
let lastFilterValue: string = ''

function restoreFilterValue(url: string) {
  let filterValue = new URL(url, window.location.origin).searchParams.get('filter')
  if (filterValue !== null) {
    lastFilterValue = filterValue
  }
  let value = filterValue ?? lastFilterValue
  for (let input of document.querySelectorAll<HTMLInputElement>('input[name="filter"]')) {
    input.value = value
  }
}
```

For the frame's `handleFrameFormSubmit` GET handler, apply the same pattern after `frame.reload()`.

### Why the input keeps its value

`frame.ts` installs frame HTML with `diffNodes` from `@remix-run/component` `src/runtime/diff-dom.ts`, whose `shouldPreserveLiveAttribute`/`shouldPreserveInputValue` keep a text input's live `.value` over the server's `value` attribute. Client-side re-renders go through `src/runtime/vdom.ts` + `src/runtime/vnode.ts` (re-checked at source `9ab112e2`: #12429/#12435 folded `reconcile.ts`/`core/props.ts` into `vdom.ts`; keyed children use `patchKeyedChildren` with an in-order fast path plus single-pass matching, then a host node of the same `kind`/`type` is reused; `patchHostProps` skips unchanged props and only sets the `defaultValue` *property* when it changes). **Net effect:** after a frame navigation that re-renders an uncontrolled `<input defaultValue={...}>` with a different value, the input keeps its old text. Verified empirically (`sameNode === true`, stale `value` attribute).

**Current app rule — keep the link/frame-targeted and re-apply the server value after reload (2026-12-26 §07 re-audit).** The old workaround of dropping `data-rmx-target` on clear/reset links to force a full document load is wrong for this app: every fragment control stays in its frame, and dropping the target tears down the surrounding page/agent panel. Instead, on `reloadComplete` read the server's value from the destination URL/state, not from the reused input's live `.value`:

```tsx
// In the clientEntry's reloadComplete handler (or server-state attribute):
let url = new URL(handle.frame.src, window.location.href)
let serverFilter = url.searchParams.get('filter') ?? ''
if (input.value !== serverFilter) input.value = serverFilter
```

- `app/ui/filter-autosubmit.browser.tsx` now reads the destination URL on `reloadComplete` and clears/re-syncs reused filter inputs for uploads/messages reset links and Back/Forward.
- `app/ui/report1-filter-autosubmit.browser.tsx` reads `data-report1-state` from the form (server-emitted JSON of year/month/user/filter/sort/order) and applies it to the reused selects/input after reload; clearing still targets the frame.
- `app/ui/page-size-select-sync.browser.tsx` re-applies `form[data-current-page-size]` after a frame PRG and clears a stale custom `<input>` only when the server size changed (preserving typing across unrelated reloads).
- `FilterAutocomplete` and `AppointmentTitleAutocomplete` remain controlled via props (above); `data-rmx-key` (guide 06) is the alternative when an entire record-switching panel should be replaced instead of synced.

The server state must outlive the DOM reuse: `data-rmx-target` on a clear/reset link keeps the frame navigation, and the client entry owns the value handoff. Guards: `app/ui/filter-autosubmit.test.browser.tsx`, `app/actions/admin/uploads/uploads-ux.test.e2e.ts`, `app/actions/admin/messages/messages-ux.test.e2e.ts`, `app/actions/verwaltung/report1-filter-sync.test.e2e.ts`, `app/actions/admin/admin-page-size-sync.test.e2e.ts`.

**Related gotcha — filtering must reset pagination.** A GET filter form should **not** carry a hidden `offset` input set to the current page (`value={String(offset)}`) — that keeps the user on page N when they filter. Omit it (or hard-code `value="0"`) so filtering returns to page 1, while keeping hidden `sort`/`order` if you want the active sort preserved.

**Validated:** 2026-08-31 empirically; mechanism re-checked 2026-11-25 against `@remix-run/component` `src/runtime/diff-dom.ts`, `src/runtime/vdom.ts`, and `src/runtime/vnode.ts` at source `24311e52`; app sync rules re-validated 2026-12-26 at `9ab112e2` (all frame-targeted clear/reset links + `reloadComplete` URL/state sync).

Use when server-rendered form inputs with `defaultValue` inside a Frame don't show the expected value after navigation, filter/search inputs are empty after a Frame reload even though the URL has the correct query parameter, or the frame content updates but `<input>` elements keep their old values.

### `@remix-run/ui/autocomplete` inside frame-reloaded content (audited 2026-12-15)

**Context:** Any `@remix-run/ui/autocomplete` provider mounted inside a
frame-reloaded region can survive an in-place reload while receiving a new
`handle.props.defaultValue`. `FilterAutocomplete` hits this after selecting a
suggestion or clearing the sidebar search; `AppointmentTitleAutocomplete` hits
it when the admin appointment form or `/appointments/new` step 2 re-renders a
different server title (2026-12-15 §06 audit). `autocomplete.Context`
initializes its uncontrolled value once, so it ignores later `defaultValue`
changes and its render task calls `setInputDomValue(getValue())` with the stale
selection — overwriting the fresh server-rendered input even though the frame
HTML contains `value=""`/the new `value` attribute.

**Fix — keep the provider controlled and resync from server props:**

**Fix — keep the provider controlled and resync from server props:**

```tsx
let value = ''
let lastDefaultValue: string | undefined

return () => {
  let { defaultValue = '' } = handle.props
  if (lastDefaultValue === undefined || defaultValue !== lastDefaultValue) {
    value = defaultValue
    query = ''
  }
  lastDefaultValue = defaultValue

  return (
    <autocomplete.Context
      value={value}
      onValueChange={(nextValue, reason) => {
        value = nextValue
        if (reason !== 'option-select') {
          void handle.update()
          return
        }
        query = ''
        void handle.update()
        inputEl?.form?.requestSubmit()
      }}
    >
      {/* input + portaled listbox */}
    </autocomplete.Context>
  )
}
```

**Live-search wiring rules:**

- Option selection updates the input without dispatching a native `input` event. Call `form.requestSubmit()` only for `reason === 'option-select'`; do not add a second submit handler.
- If a live-search enhancer (`FilterAutoSubmit`, `ListsSearch`) listens for `input`, also listen for form `submit` and clear its pending timer. Otherwise the debounce scheduled by the pre-selection typing can fire as a second GET.
- Escape belongs to an open popup. In the debounced keydown handler, skip the clear when `event.defaultPrevented || input.getAttribute('aria-expanded') === 'true'` and cancel the pending timer. With `aria-expanded="false"` and no prevented event, retain clear-and-submit.
- Keep client-entry props serializable: pass `suggestions: string[]`, and if the sidebar needs a distinct input style add only scalar props such as `id` and `variant: 'grid' | 'sidebar'`; never pass mixins or callbacks across the boundary.

**Second app seam (fixed 2026-12-15):** `app/ui/appointment-title-autocomplete.browser.tsx` used the uncontrolled form (`defaultValue={defaultValue}`) added 2026-12-14; the admin appointment form's row key hid the edit-row switch, but a validation/reload with fresh server props kept the old title. It now uses the same controlled `value` + `lastDefaultValue` resync pattern, and `app/ui/appointment-title-autocomplete.test.browser.tsx` §"adopts a new server defaultValue when a frame reload refreshes props" re-renders the live entry with a new value. Check every new `autocomplete.Context` in a frame for server-prop `defaultValue` changes, not only live-search wrappers.

**Test contract:** Assert SSR client-entry props with `/"suggestions":\[[^\]]*"<value>"/`; in `.ts` server tests use `createElement(Component, props)` with `renderToString` (JSX only in `.tsx`). Browser tests use fake timers to prove selection submits once despite the debounce and that Escape with an open popup neither clears nor submits; for frame-reloaded props, re-render the live test root (or reload a frame) with a different `defaultValue` and assert the input adopts it. E2E counts requests with `request.headers()['x-remix-frame'] === 'true'` plus pathname/filter equality, waits `data-filter-autosubmit-ready="true"` before typing and again after a swap, and queries `document` for the portaled `[role="option"]` elements.

## Verifying Frame-Rendered HTML in Tests

**Context:** Checking that a layout/CSS change to an admin page (e.g. `/admin/workflowagent2`) actually landed, without a browser, by asserting on the server-rendered fragment.

Pages rendered through `renderAdminPage` / `createSidebarLayout` use Remix 3 Frame navigation. A plain full-page GET only returns `<Layout><Frame src=.../></Layout>` — the actual page markup (sidebar shell + content) renders only when the request carries the frame target header `X-Remix-Target: admin-content`. Asserting on the initial GET misses everything you changed. Grepping rendered HTML also has two traps:

1. **Substring false positives:** the Document body uses `min-height: 100vh`, which contains the substring `height: 100vh` — `html.includes('height: 100vh')` passes even when the page still uses it.
2. **CSS serializer spacing:** the `css()` serializer emits a space after colons (`min-height: 3.6rem`, `height: 100%`), so searches must include the space or they come back NOT FOUND.

Fetch the frame-rendered fragment with an authenticated admin session and assert on the returned HTML:

```ts
import { router } from '../../test-router.ts'
import { createAuthCookieWithCsrfForUser } from '../../../test/utils.ts'

let { cookie } = await createAuthCookieWithCsrfForUser('admin@newapp.com')
let res = await router.fetch(`${BASE}${routes.admin.agentEvents.index.href()}`, {
  headers: { Cookie: cookie, 'X-Remix-Target': 'admin-content' },
})
let html = await res.text()

assert.ok(!html.includes('column;\n  height: 100vh'), 'page must not use height:100vh')
assert.ok(html.includes('min-height: 3.6rem'), 'input min-height present')
assert.ok(html.includes('rows="2"'), 'textarea rows=2')
```

Key facts:

- The frame-target response is a fragment WITHOUT the `<html>`/`<body>` Document shell, so there is no `min-height: 100vh` noise. A standalone page rendered via plain `<Layout>` (not the sidebar shell) returns the full document, so there search for the page-style pattern `column;\n  height: 100vh` instead of the bare `height: 100vh`.
- Use `createAuthCookieWithCsrfForUser(email)` for an authenticated session (avoids the GET → CSRF-token dance).
- Match generated CSS with the space after the colon (`min-height: 3.6rem`, not `min-height:3.6rem`).
- This is a structural check (classes/styles present), not a visual one — scrollbar/layout behavior still needs a browser.
- Run a single file quickly with `npm run test:server -- <glob>` (or `test:browser`/`test:e2e` for that type); delete throwaway verification tests afterwards. `npm test -- <glob>` only filters the last chained command (`test:e2e`), because npm appends script arguments to the end of the whole `&&` chain.

Use when verifying a layout/CSS change to an admin (sidebar-shell) page landed without booting a browser, writing a regression assertion that a page no longer contains a specific style, or confirming `fullHeightTargets`/content-only frame targets take effect for a route.

## Hydration Ordering — Frames Register Before Client Entries

**Context:** Writing an e2e test for a frame-targeted control on a page whose body is a *blocking* frame. Server tests can assert the `data-rmx-target` attributes and the fragment/shell split, but they cannot prove the click is intercepted — that needs a browser. The test must not click before the named frame is registered, or the click falls back to a full document navigation and the test flakes.

**Verified fact (re-checked 2026-11-13, `@remix-run/component` 1.2.0):** `hydrateContainer` in `src/runtime/frame.ts` runs the synchronous `createSubFrames(container.childNodes, context, options)` pass **before** it schedules any client-entry hydration:

```ts
// @remix-run/component/src/runtime/frame.ts (installed 1.2.0), hydrateContainer
let subFramesReady = createSubFrames(container.childNodes, context, options) // line 1785
for (let { marker, entry, complete } of hydrations) {
  scheduleHydrationMarker(marker, entry, context, complete, ...)             // line 1787
}
```

So once **any** `clientEntry` on the page has hydrated, every `<Frame>` present in the server HTML is already registered in the `NamedFrameRegistry` and is addressable by `data-rmx-target`.

**Practical e2e readiness signal:** wait for a client-side side effect of a known `clientEntry` in the outer shell, then click the frame-target link. `MainNav`'s `NotificationBell` fetches `/notifications/unread-count` from `queueTask` on hydration:

```ts
// Register the waiter BEFORE goto: the fetch fires during hydration.
let hydrated = page.waitForResponse(
  (res) => res.url().includes('/notifications/unread-count'),
  { timeout: 15_000 },
)
await page.goto('/appointments/new') // blocking frame: body already inlined in SSR HTML
await hydrated                        // named frame registered by now

await page.locator('a[data-rmx-target="appointments-new-content"]', { hasText: 'Nächste Woche' }).click()
```

Then prove it was a same-document frame swap, not a reload: count `page.on('load')` events. A full document navigation fires `load`; a frame swap does not, and the two are otherwise indistinguishable by URL alone. Assert the count is still 1 after the click.

**Caveat:** this signal only covers frames present in the **server-rendered** HTML. A nested pane that is mounted conditionally or arrives in a later fragment hydrate is not guaranteed by this ordering — wait for its own content instead. This is vendor code; re-check `hydrateContainer` in the installed `frame.ts` before relying on the line numbers.

**The document URL commits before the frame's DOM swap.** A frame navigation's URL change is not a settle signal: the Navigation API commits `location` when the reload's `committed` promise resolves, but the destination fragment's DOM swap can land a beat later (measured ~50ms on `/appointments/new` in Chromium and Firefox: `location.search` already read `step=2` while the panel still had `data-panel-step="create:1"`). A global check such as `document.documentElement.style.overflow === 'hidden'` can likewise still be satisfied by the **outgoing** content. Clicking a frame-target control in that window can be swallowed when the swap replaces the anchor between mousedown and mouseup — no navigation starts and a later `waitForFunction` times out with a misleading failure.

Wait for a marker rendered by the destination fragment before interacting with it, and scope the next locator to that marker so it cannot resolve the outgoing DOM:

```ts
await page.waitForFunction(
  () => document.querySelector('[data-create-panel]')?.getAttribute('data-panel-step') === 'create:2',
)
await page
  .locator('[data-create-panel][data-panel-step="create:2"] a[data-rmx-target="appointments-new-content"]')
  .click()
```

See `app/actions/appointments-new/appointments-new-frame-nav.test.e2e.ts`. The same reasoning applies to any "wait for URL, then click" sequence in a frame test.

**Validated:** 2026-10-04; re-checked 2026-12-15 against preview release `v0.0.20261215-main-8c0f8106`: `hydrateContainer` is at `src/runtime/frame.ts:1789`, its nested `visit(container.childNodes, parent)` call at `:1798` (function declaration `:1838`; frames and client entries are found in one pass since #12403), and `scheduleHydrationMarker(...)` at `:1834` (definition `:1910`). `app/actions/appointments-new/appointments-new-frame-nav.test.e2e.ts` passes in Chromium and Firefox.

## Frame-shell page duplicates the top-level Layout's breadcrumb

### Problem
A route that renders its own frame shell (a custom layout with a sidebar + a `<Breadcrumbs>` in the content pane) **also** gets a breadcrumb from the top-level `Layout`. `app/ui/layout.tsx` renders breadcrumbs for every path *except* the hardcoded `/admin` and `/ai` prefixes:

```tsx
{currentPath.startsWith('/admin') || currentPath.startsWith('/ai') ? null : (
  <Breadcrumbs items={getBreadcrumbs(currentPath)} />
)}
```

So on a **full GET** of such a page (e.g. `/lists`) the breadcrumb is emitted twice: once by the outer document `Layout`, once inside the shell's content. They stack, so the page name appears as two near-identical headings. (Count `aria-label="Breadcrumb"` in the rendered HTML to confirm — it should be `1` for a normal page and `2` for a duplicated shell page.)

The shells already hand-suppress `/admin` and `/ai` because those shells render their own breadcrumb; the list is not extensible, so any *new* frame-shell route silently duplicates.

### Solution
Keep the shell's breadcrumb (it must persist across frame navigations), and register the new route in the top-level `Layout`'s suppression list:

```tsx
{currentPath.startsWith('/admin') ||
currentPath.startsWith('/ai') ||
currentPath.startsWith('/lists') ? null : (
  <Breadcrumbs items={getBreadcrumbs(currentPath)} />
)}
```

Do **not** fix it by deleting the shell's breadcrumb: `Layout` is the document shell and is not re-rendered on frame (`X-Remix-Target`) navigations, so the shell's breadcrumb is the only one that survives in-page navigation. Suppress the top-level one instead.

This is the mirror of `frame-layout-and-testing.md` (this index): flash needs its own banner *in* the fragment because fragments bypass the top-level `Layout`; breadcrumb is rendered *by* the fragment, so the top-level `Layout` must be told not to also render it.

### When to Use
- A frame-shell page (custom sidebar/layout, e.g. `/lists`, a new admin-like section) shows the page name twice on first load.
- Adding a new route that renders its own breadcrumb inside a frame shell — register it in `layout.tsx` pre-emptively.
- `aria-label="Breadcrumb"` appears twice in a full-GET render of a shell page.

---

## session.flash in Remix 3 Frame Apps

**Extracted:** 2026-08-24
**Updated:** 2026-11-17 — one owner per response (`FlashFragment`), typed `FLASH_KEYS` helpers + source guard, and the success live region (`FlashAnnouncer`).

### Problem

`session.flash(key, value)` is the idiomatic one-shot message channel for a PRG form, but in a frame-based Remix 3 admin app two non-obvious things break it:

1. **The message is consumed but never displayed.** The banner lives in `app/ui/layout.tsx`'s top-level `Layout`. Admin and editor pages render as **frame fragments** — not the top-level `Layout` — so a flash set by a redirect is consumed on the next frame fetch and silently dropped unless the fragment renderer surfaces it. Two categories hit this: the **sidebar shell** (`app/ui/sidebar-layout.tsx`) and a **dual-render page's fragment branch** (e.g. `renderVerwaltungPage`'s `isFrame` branch, `SettingsView`'s `isFrame` branch, `renderAppointmentsNewPage`'s frame branch). A renderer that is added or rewired without the banner silently drops it again; the lists editor shell (`app/ui/lists-layout.tsx`) was one such gap long before its mutations used a flash.

2. **Tests read an empty session.** The session cookie value is a **signed** session id (`sessionCookie.serialize(sid)` → `session=<signed>`), not the raw id. `sessionStorage.read` expects the **raw** id, so `cookie.split('=')[1]` (which returns the signed value, truncating on any `=`) reads the wrong file → empty session → no flash. As of the session-middleware cookie-lifetime change (#11857), a cookie with a configured lifetime (`maxAge`/`expires` — this app's 30-day `sessionCookie`) stores a **signed JSON envelope** `{"value":"<sid>","expires":<ms>}`; the raw id is the envelope's `.value`, and a cookie without the envelope is treated as expired, starting a new session.

### Solution

#### 1. One owner per response: `Layout` or `FlashFragment`

Surface `session.get('error' | 'success')` from exactly one component per response:

- **Document layout** (`app/ui/layout.tsx`): `<FlashBanner />`.
- **Every fragment renderer**: wrap the content in `FlashFragment` (`app/ui/flash-fragment.tsx`). It always renders one keyed slot `<div data-flash-slot data-rmx-key="flash" style="display: contents">` around the optional `<FlashBanner compact />`; the banner itself is rendered only when the request has an `X-Remix-Target` and is not an inlined SSR subrequest, so a document POST re-render (where the shell is embedded in `Layout`) renders no second banner. Keep the slot in **every** fragment render (including when no flash is pending): frame DOM reconciliation pairs unkeyed siblings positionally, and inserting a new leading banner div replaced the whole page subtree (lost nested scroll/focus/component DOM). Owners: the sidebar shell (including its content-only branch for agent-panel pages), the lists shell (`app/ui/lists-layout.tsx`), `renderVerwaltungPage`'s fragment branch, `SettingsView`'s `isFrame` branch, `renderAppointmentsNewPage`'s frame branch, and `AppointmentPage`'s `isFrame` branch.
- Do **not** render `<FlashBanner compact />` by hand at a new render path; use `FlashFragment`. The fragment paths are pinned by `app/frame-targets.test.ts` ("surfaces a session flash in every fragment render path exactly once" + keyed slot assertions in both flash and no-flash fragments) — an unwrapped renderer returns a fragment without the message.

#### 1a. An inlined (SSR-resolved) frame must not repeat the document flash

Since preview build `3273a048` (#12153) `render()` waits for the **shell** chunk before its middleware returns. The blocking self-relay `<Frame>` therefore resolves its internal subrequest *before* the outer session middleware saves — and clears — the flash, so the inlined fragment reads it too and a full-document GET rendered the banner twice: once in the document `Layout`, once inside the shell (`/admin/users`, `/appointments/new`).

The renderer marks its own frame subrequests with `X-Remix-Top-Frame-Src` (the enclosing document URL); a browser frame navigation sends `X-Remix-Frame`/`X-Remix-Target` but never that header. `FlashBanner` skips the banner when `currentRequestIsInlinedFrame()` (`app/utils/frame-target.ts`) is true, so exactly one banner survives per response regardless of stream timing: a document render (any method; blocking or streaming shell) surfaces it through the document `Layout` and keeps inlined fragments silent, while a browser frame navigation surfaces it through `FlashFragment`. `FlashFragment` also skips the banner when the request has no `X-Remix-Target`, which covers the document POST re-render where the shell is embedded in `Layout`.

Guards: `app/ui/sidebar-layout.test.ts` (full document exactly once; the renderer's internal header set renders no banner; POST re-render exactly once), `app/actions/appointments-new/controller.test.ts` (full document exactly once with a blocking page frame), and `app/frame-targets.test.ts` (a seeded flash renders exactly once for every PRG fragment path).

#### 1b. The in-frame PRG follow must run outside the session middleware

`frameRedirects()` re-fetches the redirect destination as a new request. If it sits **inside** `session()`, the session middleware has not persisted the flash yet (it saves when the outer response unwinds), so the follow re-reads the pre-redirect session and the flash is silently dropped. Put `frameRedirects()` before `session()` in the middleware stack (`app/middleware/root.ts`). The follow's own session read then finds the stored flash, and its response clears it.

The reorder also puts the follow **after** the redirect's session save, so it must inherit the redirect's `Set-Cookie`: carry those cookies into the follow request (session ids can rotate) and re-emit them on the final response, which replaces the 302. `app/middleware/frame-redirect.ts` does both.

The in-memory test store does **not** hide the ordering bug: `createMemorySessionStorage` snapshots `session.data` and returns a fresh `Session` on read, like the fs store. What hid it was tests that only inspected the saved flash after the request (e.g. `readSuccessFlash()`): the POST still saves the flash, so they pass even when the followed fragment never rendered it. Assert the followed fragment's HTML instead — `app/actions/settings/controller.test.ts` does.

#### 1c. Announce the flash to assistive technology

The two tones need different mechanisms:

- **Error**: the visual banner renders `role="alert"` + `aria-atomic="true"`. An alert is announced when it is inserted by a frame swap and (in practice) when it is parsed on a PRG document load.
- **Success**: no live role on the visual banner. A `role="status"` element created together with its content inside a frame swap is a *new* live region, which screen readers do not announce. Instead, `FlashAnnouncer` (`app/ui/flash-announcer.browser.tsx`) is mounted once in `app/ui/document.tsx`, renders a persistent `[data-flash-status]` `role="status" aria-live="polite" aria-atomic="true"` region outside every frame, and mirrors success banners into it: an initial scan after hydration (PRG document load) plus a filtered `MutationObserver` (frame swap, text change). It skips `data-flash-tone="error"` so the alert is not announced twice. The observer is scoped to `[data-page-scroller]` (where frame content renders, matching `GridStatusAnnouncer`), so chat/typing mutations stay off this path; the initial scan covers the document `Layout` banner outside the scroller.
- Do **not** give the success banner its own `role="status"`/`aria-live`; it double-announces with the persistent region. Do not drop the initial scan: a PRG destination with a success flash would otherwise never be announced.
- **No-JS tradeoff**: without JavaScript the persistent region is never filled, so a success flash is visible but not announced (the page load is the only cue); error banners still use `role="alert"`. A no-JS screen-reader requirement would need a separate fallback.
- Guards: `app/ui/flash-announcer.test.browser.tsx` (initial, frame-swap insertion, text change, error skip, unrelated mutation inside the scroller), `app/ui/layout.test.ts` pins `role="alert"`, `data-flash-tone`, and the `[data-flash-status]` region, and `app/actions/settings/settings-flash-announcement.test.e2e.ts` drives a real in-frame page-size PRG and asserts the region fills after hydration (the seam direct rendering cannot cover).

#### 1d. Single-source the flash vocabulary

`app/utils/flash.ts` owns `FLASH_KEYS` (`error`, `success`), `FlashTone`, `readFlash`, and the write helpers `flash`/`flashError`/`flashSuccess`. `app/middleware/session.ts` passes `FLASH_KEYS` to `mergeSessionWrites`, so the banner, the merge, and the write sites cannot disagree: a key outside the list is silently dropped by the merge (the old `reset`/`verified` bug), and a bespoke key never renders. `app/utils/flash.test.ts` has a source guard that fails if production code calls `session.flash()` directly — write through the typed helpers.

#### 1e. Addressed one-shot messages for sibling-frame races

Ordinary flash is a **broadcast** owned by the first response that renders `FlashFragment`. When several sibling frames load after a PRG (or a frame mutation targets one row's button while another frame reloads), the wrong frame can consume the message and the intended one never sees it. For item-specific feedback use the addressed mailbox rather than `session.flash()`:

- Writer: ``context.flashUntilRead.set('row-status:' + id, error)`` before redirecting (add the frame target to the key when a row can render in more than one frame).
- Consumer: read only in the target frame's **GET** render path — ``let error = s.parseSafe(schema, context.flashUntilRead.get('row-status:' + id))``. Never read it on the mutation response; `get()` consumes the value (`unset`).
- Values live under `flashUntilRead:`-prefixed **ordinary** session keys (`app/middleware/flash-until-read.ts`), not the session's flash maps. `flashUntilRead()` is wired right after `session()` in `app/middleware/root.ts` (also inside `exceptMetrics()`).
- **Prefetch GETs preserve addressed messages (2026-12-26).** A speculative `X-Remix-Prefetch: true` GET is a real request through the consumer's render path; `flashUntilRead()` builds a `preserve: true` reader so `get()` returns the waiting message without `unset()`ing it. When any preserved lookup found a message, the middleware wraps the response with `X-Remix-Prefetch-Flash: true` (same marker as pending broadcast flash), so `app/assets/frame-prefetch.browser.ts` discards the fragment and the real navigation re-fetches and consumes it. This is what makes admin lists/clients/wägen grids safe to prefetch their own GET paths while undo/focus mailboxes are pending. Guard: `app/middleware/flash-until-read.test.ts` §"preserves an addressed message across a speculative prefetch GET and discards that response".
- `mergeSessionWrites` takes `consumePrefixes: [FLASH_UNTIL_READ_PREFIX]`: an unrelated frame's save preserves the key, and a stale consumer's `unset` cannot erase a newer message written concurrently (same consumed-vs-newer rule as `flashKeys`). A message no consumer ever reads stays in the session until that consumer next renders, so key tightly (frame target + row id) and never build the prefixed key by hand; `app/utils/flash.test.ts` guards both `session.flash()` and raw prefixed keys.
- Guards: `app/middleware/flash-until-read.test.ts` (unit round-trip/consume/falsy values, missing-session throw, sibling-frame save + targeted consume, prefetch preservation + marked response, concurrent newer-write survival) and `app/utils/session-storage-merge.test.ts` (merge cases).

#### 2. Read the flash in tests via the parsed session id

Use the codec helpers exported from `app/middleware/session.ts` — do not hand-roll `sessionCookie.parse`/`serialize`, because the middleware wraps the id in a lifetime envelope when `maxAge` (or `expires`) is configured:

```ts
import { readSessionId, sessionStorage } from '../../middleware/session.ts'

let rawSid = await readSessionId(fresh.cookie)   // NOT cookie.split('=')[1]
let session = await sessionStorage.read(rawSid)
let err = session.get('error') as string | undefined
assert.ok(err?.includes('...'), 'flash error should be set')
```

- `readSessionId(cookieHeader)` verifies the signature, unwraps the `{ value, expires }` envelope and returns the raw id; `sessionStorage.read(rawSid)` loads the flash. It also passes through a legacy raw value.
- `serializeSessionCookie(sid)` is the inverse for tests that build a cookie directly from a `sessionStorage.save()` id.
- Use a **fresh** session cookie per test (e.g. `createAuthCookieWithCsrfForUser`), so a cookie shared across many tests doesn't accumulate/consume the flash.

### When to Use

- A PRG form in a frame-based Remix 3 admin app where the error/success flash never appears after a redirect.
- One sibling frame's message vanishes or appears in the wrong frame after a PRG/parallel frame reload: use `context.flashUntilRead.set()/get()` keyed by frame target + row id; read only on the target's GET path.
- Adding a new fragment renderer or changing which component owns the flash: wrap the content in `FlashFragment`; never render `<FlashBanner compact />` by hand at a new path.
- You need a new flash tone/key: add it to `FLASH_KEYS` in `app/utils/flash.ts` and write through `flash`/`flashError`/`flashSuccess` (the source guard rejects a bare `session.flash()` call).
- Writing a test that asserts a `session.flash` value — unwrap the signed cookie with `readSessionId` first.
- Debugging an assertion like `flash error should be set` failing with `session.get('error') === undefined`.
- An in-frame PRG flash never renders after a redirect: check `frameRedirects()` sits outside `session()` (and that the follow inherits the redirect's `Set-Cookie`).
- A success flash is visible after an in-frame PRG but a screen reader does not announce it: check `FlashAnnouncer` is mounted in `app/ui/document.tsx` and the success banner carries `data-flash-tone="success"`; error banners must keep `role="alert"`.
- A full-document GET shows the flash twice (once in the page chrome, once inside a blocking shell): the fragment the renderer inlined must skip it — check `FlashFragment`'s `X-Remix-Target`/`currentRequestIsInlinedFrame()` gate and the document `Layout` ownership.
