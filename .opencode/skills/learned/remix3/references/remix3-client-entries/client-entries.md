# Client Entries: Authoring, Runtime, Lists Editor, Overlays, and Streaming Chat

**Consolidated:** 2027-01-02 namespace digest from `client-entry-authoring.md`, `interactivity-runtime.md`, `lists-editor.md`, `overlays-and-dialogs.md`, `streaming-chat.md`. Each former file is preserved as an H2 section below; its own provenance lines stay at the top of that section.

**Sections:** Client Entry Authoring and Keyboard Navigation · Remix 3 Interactivity Runtime and Deferred-Navigation Guard · The `/lists` editor: view state, undo/autosave, bulk actions, and touch controls · Overlays and Dialogs: Native `<dialog>` and Shell Portal · Streaming Chat Rendering.

---
## Client Entry Authoring and Keyboard Navigation

**Consolidated:** 2026-12-17 from `client-entry-authoring.md`, `keyboard-navigation.md`.

Consolidated from: `client-entry-decomposition.md`, `client-entry-factory-extraction.md`, `component-owned-dom-conversion.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Decomposing a Large Remix 3 clientEntry

**Source:** `remix3-client-entry-decomposition`  
**Extracted:** 2026-09-29  
**Context:** `app/actions/lists/public/lists-client.tsx` reached 3,523 lines — one closure, ~95 nested functions, a ~1,100-line JSX return. Split into `lists-styles.ts`, `lists-state.ts`, `lists-api.ts`, `lists-drag.ts`, and `lists-view.tsx` (client 3,523 → 1,321) with zero behavior change, verified by typecheck + 148 unit + 22 e2e tests.

#### Problem

A single `clientEntry` closure holds state, DOM wiring, network calls, styles, and JSX together:

- No logic is unit-testable; only browser e2e can reach it.
- Every edit risks the whole feature.
- Styles and helpers drown the state machine.

#### Solution

Extract in this order, keeping the tree green after each step:

1. **Styles → `*-styles.ts`.** Module-level `export const xStyle = css({…})` (plus style-only functions like badge helpers). `css()` is pure, so this is behavior-neutral and pure line reduction.
2. **Pure state → `*-state.ts`.** Types plus operations returning new arrays — `sortItems`, `toggleDoneAt`, `clearDoneItems`, `removeItemsByIds`, `editItemFields`, `itemsFingerprint`, `filterItems` — with a unit test. Closure methods collapse to one-liners (`items = toggleDoneAt(items, index, Date.now())`).
3. **Network → `*-api.ts`.** One function per endpoint returning a discriminated outcome (`{ status: 'ok' | 'conflict' | 'not_found' | 'bad_request' | 'error'; network: boolean }`). Carry a `network` flag so the exact user-facing error strings (`… (Netzwerkfehler)`) survive; the closure only maps outcomes to state.
4. **Cohesive DOM subsystem → `*-drag.ts`.** A stateful `Mixable` controller (`ListsDragController`, adopted after #12567) that owns transient state and listeners and reaches app state through a small context of getters + effect callbacks (`commitReorder`, `setLoadError`, `showConflict`, `reloadFrame`, `update`) + `signal`. Its `[toMixin]()` returns the browser-only host wiring (`app/actions/lists/public/lists-drag-mixin.ts`); keep browser-only setup in a `ref` callback or `handle.queueTask`, or guard a constructor that registers listeners with `typeof document !== 'undefined'` (the body still runs during SSR).
5. **Render → `*-view.tsx`.** `export function renderX(view: XView)` plus the `XView` type. The closure keeps one `buildView()`, and ends with `return () => renderX(buildView())`.

#### The view-model rule (the part that bites)

- You **cannot** keep reads via destructuring and writes via assignment. `let { title } = view` copies a primitive; `title = e.currentTarget.value` then writes the local, not the closure. Convert **every** inline mutation to a setter callback that performs the original write:
  `on('input', (e) => view.setTitle(e.currentTarget.value))` where `setTitle = (v) => { title = v; setDirty(); handle.update() }`.
- Ref callbacks that wrote closure vars (`ref((el) => { titleInputRef = el })`) become hooks: `ref((el) => view.onTitleInputRef(el))`.
- A helper that needs a ref for DOM work stays in the closure as one callback: `clearListFilter()` clears `listFilter` *and* `filterInputRef.value`. Don't split it across the boundary.
- State read-only in the view (e.g. `loadingList`) can be checked as `view.loadingList` in the early returns.

#### Safety rules for the mechanical move

- **Never extract a block by line offset after any prior edit.** Line numbers shift; an offset slice deletes the wrong lines. Anchor on unique content instead: read the file, `indexOf` a start and end marker, `slice` that string, and use it as the `old_string`. (This session corrupted a 2.8k-line file exactly this way and required `git checkout` + redoing the work.)
- **Re-read after every write.** A `git checkout` or `oxfmt --write` invalidates read tracking; the edit tool then refuses with `file changed since it was read`.
- **A ~25k-char single `edit` may be rejected.** Compute the whole new file from the verified slice and use `write` instead.
- **Static imports need the exact extension.** `import { renderX } from './x.tsx'` — TypeScript resolves `'./x.ts'`, but the Node/remix runtime throws `Cannot find module '…/x.ts' imported from …` at load. Match the source extension (`.ts`, `.tsx`).

#### Verification

Stage it; run `tsc --noEmit` + lint + the existing unit suites + the browser e2e after each module. The e2e is what catches a construction-time throw in the new factory/view, since it hydrates the real entry.

#### Related Skills

- `remix3-client-entries` — the clientEntry runtime/DOM behaviors this code hosts
- `remix-controllers` (`references/remix-controllers/controllers-and-context.md`) — the server-controller analogue (extract UI to `pages.tsx`)
- `typescript-gotchas` (`dev-gotchas/references/typescript-gotchas/runtime-and-boundaries.md`) — the many-call-site collapse refactor
- `remix3-css-and-layout` — `css()` shared-layer cascade, parent→child selectors, and element resets

### Deduplicating Similar clientEntries with a Shared Factory

**Source:** `remix3-client-entry-factory-extraction`  
**Extracted:** 2026-10-08  
**Revalidated:** 2026-11-11 against preview release `v0.20261113.33720-main-5af14d52` / source `5af14d52` (`@remix-run/component` 1.2.0; `clientEntry()` tagging and `resolveDefaultClientEntry`).  
**Context:** Seven admin/client grid row context menus were 116–163 near-identical
lines each. Extracting the shared machinery into one factory
(`app/ui/row-context-menu.tsx`) collapsed them to 45–66-line configs — 7×~150
lines to 7 configs + a 207-line factory — with entry IDs and all tests unchanged.
The factory now constructs one shared `RowContextMenuController` (a
`Mixable<HTMLElement>`, 2026-12-17) instead of holding per-entry closure state.

#### Problem

N `clientEntry`s repeat the same entry body: hidden trigger, delegated listener,
menu shell, select dispatch — differing only in table selector, label, items, and
actions. The obvious move (one shared module exporting one `clientEntry`) fails,
because a `clientEntry`'s hydration target comes from its **entry id**, not the
component function.

#### Solution

`clientEntry(entryId, component)` is a pure tagging function — it sets
`component.$entry = true` / `$entryId = entryId` and returns the same function
(installed `@remix-run/component` 1.3.0,
`src/runtime/client-entries.ts:110-119`; overload at `:103`). At render the server resolves the id:
`resolveDefaultClientEntry` splits on the last `#` into `{ exportName, href }`,
and the browser imports `href` and looks up `exportName`
(`src/server/stream.ts:1777-1803`, called from `resolveClientEntries` at `:1813-1883`,
at source `9ab112e2`). Function identity is never compared.

Build the shared **component factory**, but keep `clientEntry(...)` at each call site:

```tsx
// app/ui/row-context-menu.tsx — shared, under an allowFiles path
const hiddenTrigger = css({ position: 'fixed', width: 0, height: 0, opacity: 0, pointerEvents: 'none' })

class RowContextMenuController implements Mixable<HTMLElement> {
  #target: RowMenuTarget | null = null
  constructor(handle: Handle, options: RowContextMenuOptions) { /* … */ }
  [toMixin](): MixInput<HTMLElement> {
    return [menu.contextTrigger(), ref<HTMLElement>(this.#bindHost), hiddenTrigger]
  }
  select(name: string): void { /* dispatch options.onSelect(name, target, handle) */ }
  readonly #bindHost = (el: HTMLElement, signal: AbortSignal): void => {
    /* delegated contextmenu listener + position; signal owns cleanup */
  }
}

export function createRowContextMenu(options: RowContextMenuOptions) {
  return function RowContextMenu(handle: Handle) {
    let controller = new RowContextMenuController(handle, options)
    return () => (
      <menu.Context label={options.label}>
        <div mix={controller} />
        <MenuList mix={onMenuSelect((event) => controller.select(event.item.name))}>
          {options.items(controller.target)}
        </MenuList>
      </menu.Context>
    )
  }
}

// app/actions/admin/public/admin-offerings-context-menu.tsx — thin call site
export const AdminOfferingsContextMenu = clientEntry(
  import.meta.url + '#AdminOfferingsContextMenu',
  createRowContextMenu({ label: 'Angebotsaktionen', tableSelector: '[data-offerings-table]', items, onSelect }),
)
```

**Why `clientEntry` stays at the call site:** `import.meta.url` must be the
*caller* module's URL, and that module must export the named binding the client
imports. If the factory called `clientEntry(import.meta.url + '#X', …)` itself,
`href` would be the shared module and `#X` would not exist there. The returned
function may be anonymous — the explicit `#ExportName` is what resolves.

**Factory prerequisites**
- The shared module must be browser-importable: it must match `remix.json`
  `assets.allowFiles` (`app/ui/**`, an explicitly allowlisted `app/utils/*`
  module, or a route `public/**` here — never `app/utils/**` wholesale).
- Pass options; never read caller state. Keep the per-row capture in the
  controller (`#target`), exposed to `items`/`onSelect` as a typed target.

**Behavior-preservation details that bit during the collapse**
- Keep the exact select guard: `if (!captured || !captured.rowId) return`.
- Re-render after capture **only when rendered items depend on the captured row**
  (a `reactive` flag). An unconditional `handle.update()` makes the non-reactive
  menus' direct-render browser tests render outside `act()`.
- Preserve per-menu variant semantics: one menu looked up the delete form
  *before* reading its `data-confirm` and confirming (no form → no prompt); the
  others confirmed first. One generic helper silently changes that — keep two.

#### The verification trap

`remix/component/test`'s `render(<Entry />)` imports the module and renders the
component directly. It proves the body works; it does **not** exercise
`clientEntry` hydration (import by `href`, named-export lookup, listener attach).
A factory that broke the entry id/hydration path still passes every direct-render
browser test. Add an e2e that waits for a hydration marker the factory sets in
its `ref` callback, then interacts:

```tsx
// factory ref callback, after addEventListener
el.dataset.rowContextMenuReady = 'true'

// e2e
await page.locator('[data-row-context-menu-ready]').waitFor({ state: 'attached' }) // trigger is invisible
await row.click({ button: 'right' })
```

`state: 'attached'`, not `'visible'` — the trigger is intentionally `opacity: 0`.
See `remix3-frame-cliententry` → `references/remix3-frame-cliententry/frame-cliententry.md`
(wait for the hydration marker, not the markup).

#### Related Skills
- `remix3-client-entries` → `references/remix3-client-entries/client-entries.md` — the inverse: splitting one oversized entry.
- `remix3-frame-cliententry` → `references/remix3-frame-cliententry/frame-cliententry.md` — hydration timing + the marker rule.
- `typescript-gotchas` → `dev-gotchas/references/typescript-gotchas/runtime-and-boundaries.md` — collapsing repeated fragments, not whole bodies.

### Component-owned DOM conversion: hidden-div + scan → rendered entry with `ref`

**Source:** session 2026-10-16 (message-compose / password-complexity / theme-toggle conversions)  
**Context:** Three enhancer clientEntries (`app/ui/message-compose.browser.tsx`,

`password-complexity-script.browser.tsx`, `theme-toggle.browser.tsx`) rendered a
hidden div (or `null`), scanned server DOM via `queueTask`/inline `<script>`, and
registered document-level listeners behind module-scoped `listenersRegistered`
guards. All three now render the interactive element itself and bind listeners
in its `ref((el, signal) => …)` / `on(...)`, so cleanup follows the element's
signal on frame swap. Commit `b7b878f`. Mechanism re-checked 2026-11-23 at the then-current pin (remix 3.3.0 / `@remix-run/component` 1.3.0): entry hydration markers still delimit the fragment root (`src/runtime/stream-protocol.ts` `HYDRATION_START_PREFIX = 'rmx:h:'`) and `ref`/`on` remain `{ ssr: false }` mixins.

#### Mechanics that made the conversion safe

- **Hydration anchors are comment markers, not elements.** The server wraps an
  entry component's output in `<!-- rmx:h:id --> … <!-- /rmx:h -->` (see
  `@remix-run/component/src/server/stream.ts`, `buildEntrySegment`), so a
  clientEntry may render a **fragment root** — no wrapper div needed around
  multi-element output.
- **`ref` and `on` are `{ ssr: false }` mixins** (`ref-mixin.ts`, `on-mixin.ts`):
  the ref callback never runs during SSR, so sessionStorage/localStorage access
  inside it is browser-only. Server markup and client markup must match
  (pass server state like `defaultValue` as serializable props).
- **Behavior mixins cannot cross entry props; render the element you enhance.** `createHydrationPropsReplacer` serializes children as `{$rmx: true, type, props}`; only `css()` mixins survive serialization (since #12125), while `ref`/`on`/custom mixins do not. So you cannot keep a server-rendered input and attach a `ref` to it from a wrapping entry — the entry must *render* the element it enhances. (This is why the old code scanned: the enhancer didn't own the node.)
- **Styles move with the markup.** Page-local `css()` objects used only by the
  converted block move into the browser module (imports of shared mixins like
  `ui/mixins/input.ts` are fine — the module is already in the server graph
  because the page imports the entry from it).

#### The `on()` host-binding gotcha

`on(type, handler, capture?)` binds **only to the mixin's host node**
(`on-mixin.ts` `insert` handler: `binding.attach(node)`). A
container that is a *sibling* of the watched input (e.g. a checklist div next to
`input[name=password]` inside the same `<label>`) never sees the input's bubbled
events — 8/12 tests failed before this was understood. When the enhanced element
is not the entry's host (or not its descendant), bind a scoped native listener in
the `ref` with `{ signal }`:

```tsx
ref((node, signal) => {
  let form = (node as HTMLElement).closest('form')
  form?.addEventListener('input', (e) => {
    if ((e.target as HTMLInputElement)?.name !== handle.props.fieldName) return
    /* … */
  }, { signal })
})
```

Scoped-to-form beats the old document-level listener: same behavior, narrower
surface, and the signal cleans it up. A `<textarea>`'s own `el.form` property is
the cheapest form handle.

#### Frame-owned DOM: delegate per entry, don't convert

The conversion above assumes the entry can render the enhanced element. When
the target markup belongs to server-rendered frame content the entry does not
own (`appointments-new-resource-search`, `appointments-new-step2`,
`appointments-new-create`, `message-expand`, `admin-chatlog-detail`), every
frame navigation replaces that markup. Moving the region into the entry would
pull page content into browser code, and a `ref` bound to the first fragment
dies with the swap.

Keep document-level delegation, but remove the module-scoped guard:

- Install the listener in setup `handle.queueTask` (after the client commit) or
  in a hidden-host `Mixable` controller's `ref` callback with its ref signal
  (the 2026-12-16/17 conversions for `admin-chatlog-detail` and
  `appointments-new-{resource-search,step2,create}`), never in the render
  function.
- Pass `{ signal: handle.signal }` for queued listeners (or use the ref signal
  for hidden-host refs); the replacement entry installs its own listener after
  the old handle aborts.
- Delete `listenersRegistered` / `clickBound` / `changeBound`: the first
  entry's listener otherwise outlives its component and its closure over
  `handle` / `handle.frame` points at a disposed runtime.
- For a split case (`dirty-form-guard`), form-owned listeners use the `ref`
  signal and `document` / `window` listeners use `handle.signal`.
- When the enhancer is wrapped in a `Mixable` hidden-host controller, host-bound
  document/element listeners belong in the ref callback with the ref signal;
  keep `reloadComplete` registration and long-lived frame async work on
  `handle.signal`. See the Interactivity Runtime section below (§ "Hidden-host
  imperative enhancers → stateful `Mixable` controllers").
- Regression: after `cleanup()`, an input/click must be inert.

See the Interactivity Runtime section below, § "Listener lifetime", for the
signal-selection rule and the fixed seams.

#### Test conversions

- `render(<Entry/>, { container })` mounts into an existing element, but
  `cleanup()` **removes the container itself** — render into an inner div inside
  the fixture when a later case re-renders into the same fixture.
- `ref` callbacks fire during the initial `root.flush()` inside `render()`, so
  bind-time effects (draft restore, first `updateMeta`) are already applied when
  `render` returns; `await result.act(() => undefined)` is only belt-and-braces.
- Server tests that asserted the old mechanism need rewrites, not tweaks: the
  inline-script nonce assertion became "criteria text must NOT be in the
  document; hydration mount + `fieldName` prop must be".

#### Related

- Streaming Chat Rendering (below) — the reconciliation rule this follows
  (mechanical moves verbatim; semantics preserved: draft clears on
  submit *and* submit-click, server value wins at bind time)
- Client Entry Authoring (above) — never slice by line offset
- `remix3-testing` — delegated listeners outlive tests; scope queries to container

### When to Use

- A `clientEntry` / `.browser.tsx` file is >~1,000 lines and mixes state, DOM, network, styles, and JSX.
- You need unit-testable logic out of a closure that only browser tests could reach.
- A "mechanical" block move must not change behavior.
- Two or more `clientEntry`s share the same entry body and differ only in config.
- You are about to move a `clientEntry(...)` call out of its file into a shared module.
- A refactor touches entry IDs, `import.meta.url + '#Name'`, or an entry's export module.
- **If the entry can own the enhanced element:** render it from the entry with
- **If the DOM belongs to server-rendered frame content:** keep delegation,

---

### Keyboard Navigation (tabs and roving tabindex)

Consolidated from: `aria-tabs.md`, `roving-tabindex-keyboard-lists.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

#### Remix 3 ARIA Tabs with Hash Deep-Linking

**Source:** `remix3-aria-tabs`  
**Extracted:** 2026-09-17  
**Context:** Converting a single app page (four stacked panels + an anchor "jump"

> **Server alternative:** if each section is URL-addressable and server-renderable,
> skip this `clientEntry` pattern entirely — see `remix3-frame-cliententry` →
> `references/remix3-frame-cliententry/frame-cliententry.md`.

nav) into real tabs in a React-free Remix 3 app: one panel visible at a time, the
URL hash selects the tab, and keyboard users can move between tabs. Verified
against the server-rendered HTML and a Chromium session.

##### Problem

A Remix 3 page renders all sections in one document. Turning them into tabs in a
`clientEntry` hits five non-obvious traps:

1. **`hidden` doesn't hide.** The shared panel descriptor sets `display:flex`,
   which (author origin) beats the UA `[hidden]{display:none}` rule, so
   `panel.hidden = true` does nothing. See `remix3-css-and-layout` → `references/remix3-css-and-layout/css-and-layout.md`.
2. **The server can't see the URL hash.** Fragments are never sent to the server,
   so SSR cannot know which tab is active; the client entry must reconcile the
   hash with the server's default.
3. **Focus runs before visibility.** Existing "focus the error banner" logic
   calls `alert.focus()`; if it runs before inactive panels are hidden, it can
   focus a `display:none` node. Apply tab visibility first.
4. **`preventDefault()` kills the free fallback.** Buttons with a swallowing
   click handler leave no no-JS path and no history. Anchors with
   `href="#panel-id"` give native hash/history/scroll behavior instead.
5. **The whole page flashes on first paint.** If every panel is rendered
   un-hidden server-side, the browser paints the full stacked page until the
   client entry's `queueTask` runs and hides the inactive panels. Hiding them
   only in JS is the bug, not the fix. The two obvious no-JS reveal fixes are
   themselves traps: `<noscript>` is re-parsed into a live `<style>` after the
   first patch, and a JS-set `<html data-js>` flag is wiped when the runtime
   reconciles the document element.

##### Solution

###### Server: a tablist of anchors + `hidden`-capable panels

```tsx
const TABS = [
  { id: 'settings-profile', label: 'Profil' },
  { id: 'settings-display', label: 'Anzeige' },
  // ...
] as const
type TabId = (typeof TABS)[number]['id']

<div mix={tabListCss} role="tablist" aria-label="…">
  {TABS.map((tab) => (
    <a mix={tabCss} href={`#${tab.id}`} id={`${tab.id}-tab`} role="tab"
       aria-controls={tab.id} aria-selected={tab.id === activeTab ? 'true' : 'false'}
       tabindex={tab.id === activeTab ? 0 : -1} data-settings-tab>
      {tab.label}
    </a>
  ))}
</div>

<div id="settings-profile" role="tabpanel" aria-labelledby="settings-profile-tab"
     tabindex={0} data-settings-tabpanel>…</div>
```

Mark the active tab from a prop (`activeTab`, default first). Add
`'&[hidden]': { display: 'none' }` to the panel `css()` descriptor (same
descriptor, same layer) before `panel.hidden = true` can work.

**Render the inactive panels `hidden` on the server** so only the active panel
paints on first load — otherwise the full stacked page flashes before the client
entry runs:

```tsx
let panelHidden = (tabId: TabId) => (tabId === activeTab ? undefined : true)
// …
<div id="settings-profile" role="tabpanel" … data-settings-tabpanel
     hidden={panelHidden('settings-profile')}>…</div>
```

Keep the no-JS path with a rule scoped to the `scripting` media feature. The
browser evaluates it against the real scripting setting and it survives client
DOM patching:

```tsx
<style>{'@media (scripting: none) { [data-settings-tabpanel][hidden] { display: flex !important; } }'}</style>
```

Two fixes to avoid:
- **Do not use `<noscript>`.** After the first client-side patch the Remix UI
  runtime re-parses the noscript body into a live `<style>` element, so the
  reveal rule goes live with JS enabled and every panel shows at once (observed:
  the noscript's `childElementCount` goes 0 → 1 after a single tab click).
- **Do not gate the reveal on a JS-set flag** such as `<html data-js>` written by
  an inline head script: the runtime reconciles the document element against the
  server HTML and drops the attribute, so the override stops matching after the
  first navigation.

The client `init()` still reconciles a matching `#hash` (deep links) and the
server-selected `[aria-selected="true"]` tab; it only needs to toggle panels
between themselves, never to perform the first hide.

###### Server: keep the right tab after a POST

A full-page POST drops the fragment, so an error re-render must be told which tab
was active, and a PRG redirect must carry the fragment:

```tsx
// error re-render
return context.render(<SettingsPage … activeTab="settings-password" />, { status: 400 })
// success redirect — fragment keeps the working tab; the inner scroll container
// scrolls, so a flash banner rendered outside it stays visible
return redirect(`${routes.settings.index.href()}#settings-display`)
```

Add `data-settings-active-tab={activeTab}` to the panel container so server tests
(which never run JS) can assert which tab is active on an error render.

###### Client entry: switch, sync the hash, keyboard

```ts
function activate(panelId: string, opts: { focus?: boolean; setHash?: boolean } = {}) {
  const tabs = [...document.querySelectorAll<HTMLAnchorElement>('[data-settings-tab]')]
  const target = tabs.find((t) => t.getAttribute('aria-controls') === panelId)
  if (!target) return
  for (const tab of tabs) {
    const selected = tab === target
    tab.setAttribute('aria-selected', selected ? 'true' : 'false')
    tab.tabIndex = selected ? 0 : -1
  }
  for (const panel of document.querySelectorAll<HTMLElement>('[data-settings-tabpanel]')) {
    panel.hidden = panel.id !== panelId
  }
  if (opts.focus) target.focus()
  if (opts.setHash) history.replaceState(null, '', `#${panelId}`)
}

function init() {                     // hash wins; else the server-selected tab
  const panels = [...document.querySelectorAll<HTMLElement>('[data-settings-tabpanel]')]
  const hash = location.hash.slice(1)
  if (panels.some((p) => p.id === hash)) return activate(hash)
  const selected = document.querySelector('[data-settings-tab][aria-selected="true"]')
  const id = selected?.getAttribute('aria-controls') ?? panels[0]?.id
  if (id) activate(id)
}
```

- `click` on a tab → `activate(panelId)` and **do not** `preventDefault()`; the
  anchor updates the hash/history and the browser scrolls the visible panel in.
- `hashchange` → `activate(hash)` for back/forward and deep links.
- `keydown` ArrowLeft/ArrowRight/Home/End → `activate(nextId, { focus: true, setHash: true })`
  with `event.preventDefault()`.
- `queueTask` order: `init()` first, then any focus-banner logic, so focus never
  lands on a hidden panel.

Roving-tabindex/keyboard details for lists with nested controls are covered by
`references/remix3-client-entries/client-entries.md`; the active-tab visual uses
`&[aria-selected="true"]` declared after `&:hover` in the same descriptor.

###### Tests

Server tests only see HTML: assert one `role="tab"`/`role="tabpanel"` per section
plus `href="#<id>"`/`aria-controls`, `data-settings-active-tab` after an error
POST, and `Location.endsWith('#<id>')` after a PRG redirect. Also assert the
no-flash contract directly: the active panel's opening tag carries no `hidden`
attribute, every inactive panel's tag does, and the `@media (scripting: none)`
reveal rule is present. Switching, keyboard, and deep-link behavior need a browser check.

#### Keyboard-Navigable Lists (Roving Tabindex)

**Source:** `roving-tabindex-keyboard-lists`  
**Extracted:** 2026-08-04  
**Context:** Adding keyboard navigation + reordering to a rich item list that

already had mouse drag-and-drop, where rows contain nested interactive controls
(checkbox, edit textarea, action buttons).

##### Problem

Making a list of rich rows keyboard-operable via roving tabindex surfaces three
non-obvious failure modes:

1. **Bubbled keydown events get hijacked.** A row-level keydown handler catches
   events from nested controls. Space on a checkbox toggles it *and* triggers the
   row's grab gesture; typing in an edit textarea hits the typeahead branch whose
   `preventDefault()` makes characters never insert; Enter on a button both
   activates it and starts a grab.
2. **Focus must follow the item, not the index.** After a reorder, the caret and
   the roving `tabindex` must track the moved item by its stable id, or focus
   lands on the wrong row.
3. **Re-init stacks duplicate listeners.** Re-running the wiring pass on every
   content reload without aborting the previous pass attaches a new handler per
   row per reload (unbounded growth).

##### Solution

1. **Guard bubbled events at the top of the row handler:**
   ```ts
   let handleRowKeyDown = (e: KeyboardEvent, index: number) => {
     if (e.target !== e.currentTarget) return // nested controls keep their own semantics
     // ... arrows, Home/End, typeahead, grab/drop ...
   }
   ```

2. **Roving tabindex + focus-by-id.** Keep `focusedId`; render rows keyed by id;
   make exactly one row tabbable; after a move, focus the row via its id.
   Fall back to the first item when `focusedId` references a deleted row —
   otherwise every row gets `tabindex="-1"` and the list is unreachable:
   ```ts
   let activeItemId = () =>
     focusedId && items.some((i) => i.id === focusedId) ? focusedId : items[0]?.id ?? null
   // tabIndex={item.id === activeItemId() ? 0 : -1}
   ```
   After a reorder: `items = movedItems; focusedId = movedId; el.focus()` (DOM
   nodes are keyed by id, so the same element persists across reorder).

3. **Safe re-init.** Keep the previous pass's controllers and abort them first:
   ```ts
   let controllers: AbortController[] = []
   function wire() {
     for (let ac of controllers) ac.abort()
     controllers = []
     for (let row of rows) {
       let ac = new AbortController()
       controllers.push(ac)
       row.addEventListener('keydown', onRowKeydown, { signal: ac.signal })
     }
   }
   ```
   (Or use a single delegated listener on the container instead.)

4. **Typeahead:** exclude modifier keys (`!e.ctrlKey && !e.metaKey && !e.altKey`)
   so `Ctrl+C` etc. isn't swallowed; jump to the first label starting with the
   typed char, wrapping to the start.

#### When to Use

- A Remix 3 page has two or more same-page sections that should show one at a time.
- An anchor "jump" nav should become real tabs that deep-link via the URL hash.
- You need keyboard (Arrow/Home/End) tab navigation with a no-JS stacked fallback.
- Building any keyboard-navigable list where rows contain buttons/inputs/checkboxes
- Adding a keyboard equivalent to a mouse drag-and-drop reorder
- Roving-tabindex lists that re-render on navigation and start accumulating

---

## Remix 3 Interactivity Runtime and Deferred-Navigation Guard

**Consolidated:** 2026-12-17 from `interactivity-runtime.md`, `dirty-navigation-guard.md`; 2026-12-27 absorbed `.claude/skills/remix3-mix-array-listener-rebind` into the pending-UI notes below.

**Source:** Installed guide `node_modules/remix/guides/05-interactivity.md` (remix 3.5.0; split at source `9514c0df` #12585, with client navigation, prefetch, enhanced forms, and optimistic UI now in `node_modules/remix/guides/06-navigation.md`). §section refs name the guide file when they are not in 05. App seams re-checked against `app/` on 2026-12-26 (§06 re-audit: stable flash slot, panel `data-rmx-key` resets, `inPlaceFrameFormAttrs`, prefetch `flashUntilRead` preservation, `MessageCompose` navigation-failure guard; prior 2026-12-25: inline undo entries listener/timer cleanup, shared form fields, pending-submit failure feedback, page-transition frame commit, nested-list stable keys).

**Extracted:** 2026-09-26
**Revalidated:** 2026-12-29 for the §14 re-audit at the same `9ab112e2` pin: `NotificationsLive`'s serialized `#enqueue` chain now skips queued reload/mutation tasks once `handle.signal` aborted and suppresses post-disposal error logs (`app/actions/notifications/public/notifications-live.tsx`, guards in `notifications-live.test.browser.tsx`); see the 2026-12-27 note below for the other component-lifetime fixes. Prior revalidation: 2026-12-27 for the §14 re-audit against the same `9ab112e2` pin: component-lifetime cleanup now also clears the undo entries' deferred focus timers/rAF and the upload dropzone's deferred submit-disable timer, `ListNameEdit` keeps its 409 flash timer alive across editor close, `DirtyFormGuard` rejects a shell-dialog decision once its ref signal aborted or its captured nodes detached, and `fetchSseStream()` propagates aborts while draining a non-2xx body so the support-agent controller cannot touch UI after disposal (below). 2026-12-25 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`@remix-run/component` 1.5.0). Chapter 05 is byte-identical across the retained 20261221 installs (`0b14d054`, `1e4551f6`, `4d083615`, `8d7c2682`, `9ab112e2`, `de73497a`; md5 `e08da20f48e44f951c8bc8de6dca5f73`) and last changed at `b6da231c` (#12597 intro tightening; content from `eaa28493` #12509 + `9514c0df` #12585 split). 2026-12-25 §05 re-audit covered app drift since 2026-12-22 (new inline undo entries, shared schema-backed client forms, `PendingSubmitButton` failure feedback, page-transition frame commits, prefetch-flash cache guard) and fixed one live key drift: nested list rows keyed by `id`-plus-index remounted on the new nested move actions (now stable `child.id`, index fallback only when id is absent; below). 2026-12-22 §05 re-audit fixed two app drifts: the last unguarded setup `handle.queueTask()` (`app/ui/theme-toggle.browser.tsx`) and `createAgentEventsStreamController` cancellation/reconnect races (below). Prior revalidation: 2026-12-17 against `a088fee0` (`@remix-run/component` 1.5.0; #12567 `toMixin`/`Mixable` now used by `ListsDragController`, `LazyFrame`, `FrameFallback`, `ToastHost`, the Lists picker/menu controllers, `RowContextMenuController`, `FrameRefreshButtonController`, `ListNameEditController`, `NotificationsLiveController`, `WebhookComposerController`, the appointments-new hidden-host controllers, and the stream UI delegates; 11 of 15 installed guides changed at #12578; chapter 05 last changed at `eaa28493`). Chapter 05 last changed at source `eaa28493` (#12509 guide correction pass; `rmx:navigation` / `NavigationEvent` pending guidance remains from `a5cc1ea2` #12306). At pin `9514c0df`, 2026-12-17, #12585 split guide 05 and #12582 shifted `vdom.ts` line anchors, which are refreshed below; the 2026-12-17 guide 05/06 split re-audit confirmed no app drift. Prior re-pin anchors: 2026-11-17 source `9cbc5144` (`@remix-run/component` 1.2.0; `renderComponent` `:1432-1453`), 2026-11-19 source `9e4da4d3` (`renderComponent` `:1441-1462`); current source anchors recorded below.

**Context:** Wiring browser interactivity in a Remix 3 `clientEntry`: a client-only root, the `run()` runtime lifecycle, custom event mixins, cancellation granularity, optimistic/pending ownership, `navigate`/`link`/`attrs`, list keys and input ownership, enhanced form submission, and the listener lifetime rules for `document`/`window`/`ref`. This reference points at the guide and records only the app-specific seams and disambiguations the guide cannot know.

### Problem

The guide covers the runtime and mixin APIs completely, but this app has its own client wiring (`app/assets/entry.tsx`, `app/assets/error-card.browser.tsx`) and its own shared handler conventions that diverge from the guide's examples in ways that are easy to misread: `createRoot` is used for a fatal-error takeover rather than a widget; `navigate` is used only by the scroll-restoration entry, while frame navigation uses `handle.frame.reload`; the existing form interception is the SSE/JSON stream path, not the guide's fetch-and-redirect enhancement; the app uses the `on(...)` second-arg signal only in `app/ui/pending-submit.browser.tsx` (for `rmx:navigation`, renamed from `rmx:submission` at #12306); and no app code uses `link()` or `attrs()`. Treating any of these as "already implemented like the guide" leads to wrong edits.

### Solution

**Client-only root — `createRoot(container)` (guide §"Mount client-only UI with createRoot")**

- The root owns its container. `root.render(node)` schedules a tree, `root.flush()` applies pending work synchronously, and `root.dispose()` removes the tree and runs cleanup; the guide's widget example disposes on `pagehide` with `{ once: true }` (§"Mount client-only UI with createRoot"). Reserve `createRoot` for UI with no server-rendered component to hydrate; normal page UI starts on the server via `clientEntry(...)` so users are not left waiting on JavaScript (§"Mount client-only UI with createRoot").
- App seam: the only `createRoot` in the app is the fatal-error takeover — `renderFatalError()` in `app/assets/error-card.browser.tsx:115-138` calls `createRoot(document.body).render(<ErrorCard .../>)`. It runs from `run()`'s error listener (`app/assets/entry.tsx:60-72`) **after** `app.dispose()` and after `fadeOutBody()` clears `document.body`, so the root replaces the whole document. It never registers the guide's `pagehide` dispose (the runtime it could outlive is already gone) and never calls `root.flush()`/`root.dispose()` itself. A future non-fatal client-only root (a widget in a page shell) is new behavior: copy the guide's `pagehide` dispose, not the error card's terminal pattern.

**Browser runtime lifecycle — `run()` (guide §"Booting the browser runtime with run")**

- `app.ready()` resolves after the initial client entries hydrate. `app.flush()` synchronously applies pending component updates — the supported way to observe the DOM immediately, scoped by the guide to tests and integrations. `app.dispose()` removes the runtime's components and listeners (§"Booting the browser runtime with run").
- App seam: `app/assets/entry.tsx:24-25` keeps the `run()` result in module `app`, and the entry never blocks top-level startup on `app.ready()` or calls `app.flush()`. `app.dispose()` runs in the fatal-error handler at `:98`, immediately before the error card mounts; `registerServerUpdateReload(app, import.meta.hot)` at `:131` consumes `app.ready()` inside `app/assets/server-update.ts:23-32` before reloading the top frame on `server:update`. Tests that need to wait for hydration create their own `run()` result (`app/ui/frame-reload-behavior.test.browser.tsx`), so they are not a production seam. The app relies on `app.addEventListener('error', ...)` (`:111`) and the `unhandledrejection` listener (`:120`) for failure handling, and `remix3-testing` owns how tests drive client DOM without `app.flush()`.

**Custom event mixin — `createMixin` + `handle.element` (guide §"When to create a custom event mixin")**

- Build the interaction from low-level events in setup scope, then dispatch one semantic typed event (`LongPressEvent extends Event` with `{ bubbles: true }`) that consumers attach with `on(...)`. `handle.addEventListener("insert"|"remove", ...)` is the **mixin handle's** own lifecycle events (not a DOM `addEventListener`): `insert` supplies `event.node`, `remove` is the cancel hook. The mixin returns `<handle.element mix={[...]} />`. Augment `HTMLElementEventMap` in a `declare global` block so the consumer's `on(longPressType, ...)` is typed, and namespace the name (`app:longpress`) to avoid collisions (§"When to create a custom event mixin").
- App seam: `app/actions/lists/public/lists-drag-mixin.ts` defines the browser-only `listsDragHost = createMixin<HTMLElement, [ListsDragController]>(..., { ssr: false })` descriptor returned by `ListsDragController[toMixin]()` in `lists-drag.ts`; since #12567 the stateful controller itself is the `Mixable<HTMLElement>` passed to the list container's `mix` prop; `app/ui/theme/button.ts` uses the same API for its host-type attribute default. No custom DOM *mixin* events are dispatched outside tests, which dispatch native `submit`/`input` (e.g. `app/assets/streams/streams.test.browser.tsx:91`); follow those two sites and the guide rather than inventing a new mixin event layer (`remix3 § UI > Client Entries` → `references/remix3-client-entries/client-entries.md`). App-level imperative bridges are a separate mechanism: document `CustomEvent`s (`app:confirm-request` in `app/ui/confirm-delete.browser.tsx`, `app:toast-request` in `app/ui/toast.ts`) consumed by a shell host; see `references/remix3-client-entries/client-entries.md`.

**Listener lifetime — `handle.signal` and the `ref` signal (guide §"Events with on", §"DOM work with ref and queueTask")**

- Listeners on `window`, `document`, or a media query belong to the component, not to the page: register them after the client commit (`handle.queueTask` in setup scope) with `{ signal: handle.signal }`; a hidden host marker may instead register its document listeners in `ref` and set a `data-*-ready` attribute after attaching (`app/ui/toast-host.browser.tsx`), so the ref signal owns their lifetime. Element-owned listeners go through `ref((node, signal) => …)` and use the ref's `signal`, which aborts when that node is removed. A module-scoped "registered once" flag is not a substitute: it keeps a listener alive after the entry that owns it is disposed, and any closure over `handle` then points at a dead runtime. The ref signal is also the right home for a pending timer/listener batch owned by that node.
- App seam (revalidated 2026-11-14, guard updated 2026-11-24, extended 2026-12-14 §04): `app/ui/report1-filter-autosubmit.browser.tsx` is the reference pattern (setup `handle.queueTask`, document listener with `handle.signal`). Fixed in the earlier audit: `app/ui/appointments-new-resource-search.browser.tsx`, `app/ui/appointments-new-step2.browser.tsx`, `app/ui/message-expand.browser.tsx`, and `app/ui/admin-chatlog-detail.browser.tsx` no longer use module-scoped once-guards; their document listeners are installed after commit with `handle.signal`, and the chatlog pane's `MutationObserver` is per entry and disconnected from `handle.signal`. The 2026-12-16 Mixable hidden-host conversion moved `admin-chatlog-detail`'s host-bound delegated click listener to the ref signal; its sessionStorage/`?detail=` restore and pane `MutationObserver` remain on `handle.signal`. The 2026-12-17 conversion moved `appointments-new-{resource-search,step2,create}` into Mixable hidden-host controllers (`ResourceSearchLiveController`, `AppointmentsNewStep2LiveController`, `CreatePanelScrollLiveController`); `message-expand` remains a queued hook-only entry. `app/ui/dirty-form-guard.browser.tsx` is the deferred-navigation guard (per-form `AbortController`, frame-swap re-bind, one-shot replay/unload flags); see `references/remix3-client-entries/client-entries.md`. `app/actions/lists/public/lists-search.tsx` / `lists-sidebar-keyboard.tsx` abort their element listeners and pending debounce from the ref signal. The 2026-12-14 §04 re-audit moved the remaining direct browser work behind `handle.queueTask`: `app/actions/lists/public/lists-search.tsx` registers its frame `reloadComplete` listener in setup `queueTask` (replacing the `typeof document` setup guard), `app/actions/lists/public/lists-client.tsx` reads `navigator.onLine` in the existing queued browser task, `app/ui/appointments-scroll-lock.browser.tsx` locks/registers `popstate` in a queued task instead of render, and `app/ui/overlay-root.tsx` resolves the overlay destination in a queued task instead of reading `document` during render. Regression tests: the disconnect cases in `appointments-new-resource-search.test.browser.tsx`, `appointments-new-step2.test.browser.tsx`, `message-expand.test.browser.tsx`, `admin-chatlog-detail.test.browser.tsx`, `dirty-form-guard.test.browser.tsx`, `lists-search.test.browser.tsx`, `lists-sidebar-keyboard.test.browser.tsx`, `appointments-scroll-lock.test.ts`, and `overlay-root.test.browser.tsx`; the deferred-navigation replay is covered end-to-end in `app/actions/admin/lists/lists-ux.test.e2e.ts`.
- The guide's `KeyedList` interval cleanup (#12193) is the same rule for component-lifetime timers: add the `handle.signal` abort listener directly after starting the timer. `app/assets/streams/public/support-agent-stream.tsx:220-247` (retry countdown) already does this.
- App seam (2026-12-21 §14 review): the same rule now covers the lists editor. `ListsClient` registers a `handle.signal` abort listener that clears its `autosaveTimer`/`copyNoticeTimer` (`app/actions/lists/public/lists-client.tsx:1026`), and `ListsTargetPickerController` clears its debounced target search from the component signal (`app/actions/lists/public/lists-target-picker.ts:57`). Guards: `lists-autosave.test.browser.tsx` §"clears a pending autosave when the editor unmounts" and `lists-target-picker.test.browser.ts`.
- App seam (2026-12-22 §14 review): the remaining `ListsClient` deferred timers (new-item/insert scroll, command-menu focus, and force-overwrite save) are tracked and cleared from the same abort listener, with callbacks re-checking `handle.signal.aborted`; guard `lists-autosave.test.browser.tsx` §"clears the pending force-overwrite save timer when the editor unmounts". Stream cancellation moved to the reader itself: `readEventStream()` cancels the locked body from its `signal` (not only before the next read), `customer-chat-controller` passes that signal and removes its per-turn lifecycle listener, both chat controllers skip UI resets after a superseded/cancelled turn and re-check the component signal after reconnect awaits; guards `read-sse.test.ts`, `customer-chat-controller.test.ts`, and `support-agent-controller.test.ts`.
- A setup `handle.queueTask()` callback still runs when the component is removed. Vendor `remove()` drains queued tasks with an aborted task signal, but a callback declared with no parameters ignores it, so its body must begin with `if (handle.signal.aborted) return` before allocating an `EventSource`, `MutationObserver`, `IntersectionObserver`, timer, or page-level listener. Use `handle.signal` for the resource's long-lived listener and cleanup lifetime; do not attach long-lived work to the queued task's signal, which can abort on a re-render. If setup acquires a global side effect, register a `handle.signal` abort cleanup that releases it.
- App seam (2026-12-02; pin refreshed to `d0a8767a` on 2026-12-05): added the guard and signal-bound EventSource listeners in `app/ui/connection-indicator.browser.tsx`, `app/ui/notification-bell.browser.tsx`, and `app/actions/notifications/public/notifications-live.tsx`; guarded observer/timer setup in `app/ui/frame-fallback.browser.tsx`, `app/ui/flash-announcer.browser.tsx`, `app/ui/grid-status-announcer.browser.tsx`, and `app/ui/admin-chatlog-detail.browser.tsx`; and made `app/ui/layout/nav-toggle.browser.tsx` release the scroll lock from a `handle.signal` abort listener. Regression guards: `app/assets/streams/streams.test.browser.tsx`, `app/ui/notification-bell.test.browser.tsx`, and `app/ui/layout/nav-toggle.test.browser.tsx` disposal cases.
- App seam (second pass): `app/actions/lists/public/lists-row-actions.tsx` used to abort its document listener batch only at the start of the next `init()`, so a disposed entry kept handling `pointerdown`/`keydown`/`click` for rows it no longer owned. Its hidden-host controller (`ListsRowActionsController.#bindHost`/`#init`) now registers `abortListeners` on the ref signal (`init()` still calls it before re-binding). Regression: `lists-row-actions.test.browser.tsx` §"stops handling document events after the entry is disposed" (dispatch outside pointerdown + Escape after cleanup, assert the menu stays open).
- App seam (2026-12-15 §05 re-audit): `app/actions/lists/public/lists-drag.ts` starts temporary `window` `dragover` and sidebar-row `drop` listeners on drag start with a drag-scoped `AbortController`, but the cleanup only ran on drop/dragend — a frame swap mid-drag left them attached to detached nodes. `ListsDragController` now aborts them from `ctx.signal` on disposal (and clears drag state) and its row/list drag wire-ups no-op when the signal is already aborted. `app/ui/interval-bounds.browser.tsx`, `app/ui/row-context-menu.tsx`, and `app/actions/lists/public/list-name-edit.tsx` bind their ref-registered listeners to the ref signal (previously `handle.signal` or no signal option); `app/ui/dirty-form-guard.browser.tsx`'s document/window listeners also follow the ref signal so a frame-swapped guard node cannot leave a stale `beforeunload` listener. Regressions: `app/actions/lists/public/lists-drag.test.browser.ts` §"ListsDrag lifetime cancellation", `app/ui/interval-bounds.test.browser.tsx` §"binds the change listener to the ref lifetime signal", and `app/ui/row-context-menu.test.browser.tsx`.
- App seam (2026-12-15 §05 re-audit): setup `handle.queueTask()` callbacks across the app now begin with an `if (handle.signal.aborted) return` guard (and render-queued callbacks accept the task signal where they mark DOM/hydration state), including `filter-autosubmit`, `report1-filter-autosubmit`, `sidebar-toggle`, `nav-toggle`, `appointments-new-create/resource-search/step2`, `message-expand`, `page-scroll-reset`, `form-error-focus`, `message-compose`, `page-size-custom-keys/select-sync`, `confirm-delete`, the uploads bulk/download/dropzone entries, `appointment-grid`, and the `lists-client` setup tasks. A disposed entry can no longer set a stale `data-*-ready` hydration marker or attach frame listeners after removal; regression in `app/ui/filter-autosubmit.test.browser.tsx`. `app/ui/admin-chatlog-detail.browser.tsx` also re-checks disposal after its async `restoreSelection` reload and in its `MutationObserver` microtask.
- App seam (2026-12-22 §05 re-audit): `app/ui/theme-toggle.browser.tsx` was the last setup `handle.queueTask()` without the abort guard, so a disposed entry still ran `syncState()` (`handle.update()`) and registered the `matchMedia` change listener against the aborted `handle.signal`. It now begins with `if (handle.signal.aborted) return`; regression in `app/ui/theme-toggle.test.browser.tsx` mounts the component with a synthetic handle whose queued task runs after `AbortController.abort()` and asserts no `update()` call and no `matchMedia.addEventListener` call.
- App seam (2026-12-25 §05 re-audit): the server-confirmed inline undo entries `app/ui/admin-row-delete-undo.browser.tsx` and `app/actions/lists/public/lists-sidebar-undo.browser.tsx` are hidden-host post-render enhancers: document (`rmx:navigation`, capture keydown/pointerdown), `handle.frame` (`reloadComplete`), and `window` (`load`, once) listeners bind to `handle.signal`; `MutationObserver` setup is scheduled in `handle.queueTask` with the `handle.signal.aborted` guard and disconnected from `handle.signal`; each notice's pointer/focus listeners share a per-notice `AbortController` aborted by `disposeNotice` (expiry, DOM removal, or entry disposal); focus-retry `setTimeout`/`requestAnimationFrame` callbacks are tracked and cleared from `handle.signal` on disposal (and still re-check the signal); notice timers/animations are cleared on disposal. Their restore forms are native and work without JS (the countdown/focus layer is the enhancement). `app/ui/undo-row-remove.demo.tsx` uses the same queued setup guard and a `handle.signal`-bound document submit listener. Guards: `app/ui/admin-row-delete-undo.test.browser.tsx` and `app/actions/lists/public/lists-sidebar-undo.test.browser.tsx` disposal/expiry cases.

**Cancellation granularity (guide §"Async work and cancellation")**

- `handle.update()` schedules work and its promise resolves to an `AbortSignal`, but the runtime **cannot** abort it between `await handle.update()` and the next synchronous statement — `input.focus()` needs no check. Capture the signal only when more async work follows: pass it to `fetch(href, { signal })` and re-check `signal.aborted` after each later `await` before touching state (§"Async work and cancellation", §"DOM work with ref and queueTask"). The second argument of an `on(type, (event, signal))` handler (§"Async work and cancellation") is the signal for work where the latest event should replace earlier work; it aborts on re-run **or** element removal. The `queueTask` and `handle.signal` aborts are already covered by `references/remix3-frame-cliententry/frame-cliententry.md` and `remix3-frame-cliententry` and are not restated here.
- App seam: `app/ui/pending-submit.browser.tsx` uses the `on('rmx:navigation', async (event, signal) => …)` second-arg signal to tie its pending state to its own submission (#12306; the event was `rmx:submission` at #12183); everything else cancels async work with `handle.signal` on native listeners (e.g. `app/assets/streams/public/agent-events-stream.tsx:229,236-243`), a local `AbortController` (`ListNameEditController.#renameController` in `app/actions/lists/public/list-name-edit.tsx`), or the signal returned by `handle.frame.reload()` (`FrameRefreshButtonController.refresh` in `app/actions/client/public/grid-refresh-button.tsx`). When you attach with native `addEventListener` — because the target is outside the render tree or you are inside a `queueTask` — you do not get the per-handler signal; pass your own controller or `handle.signal`, as those sites do.
- App seam (second pass): the appointment grid binds `pointermove`/`pointerup`/`pointercancel` on `window` for the duration of a drag/resize (`app/ui/appointment-grid.browser.tsx` `bindWindowEvents`). They now live on one `AbortController` per gesture, aborted by `unbindWindowEvents` and by `handle.signal`; disposal also clears the gesture state and releases the shared `interactionState.active` flag (otherwise an SSE invalidate reload that disposed the entry mid-drag suppressed every later reload). The `endDrag`/`endResize` continuations re-check `handle.signal.aborted` after `await Promise.allSettled(saves)` before updating state or reloading. Regression: `appointment-grid-gestures.test.browser.tsx` §"unbinds window gesture listeners when the entry is disposed mid-drag".
- App seam (second pass): `createAgentEventsStreamController` now takes the entry's lifetime `signal` (`AgentEventsControllerOptions.signal`, passed from `agent-events-stream.tsx`) and aborts the in-flight SSE stream on disposal, matching `support-agent-controller`/`customer-chat-controller`. Regression: `agent-events-controller.test.ts` §"cancels an in-flight stream when the entry lifetime signal aborts".
- App seam (2026-12-15 §05 re-audit): the lists client request helpers (`app/actions/lists/public/lists-api.ts`) now accept an optional `AbortSignal` and forward it to every `fetch`; `lists-client.tsx` passes `handle.signal` into create/patch/copy/move/merge/insert requests, checks `handle.signal.aborted` after every awaited step before mutating state or updating, and gives the target-picker search a per-query `AbortController` combined with `handle.signal` via `AbortSignal.any` (superseding search aborts the older fetch; regression in `app/actions/lists/public/lists-bulk-actions.test.browser.tsx` §"aborts a superseded target search when the query changes"). `lists-drag.ts` passes `ctx.signal` into move/merge requests and re-checks it after each await; `app/ui/appointment-grid.browser.tsx` (title PATCH, block DELETE, drag save PATCH, draft POST) and `app/ui/appointtype-panel.browser.tsx` (create/rename/delete) pass `handle.signal` and check `handle.signal.aborted` before acting on responses. Regression: `lists-drag.test.browser.ts` §"ignores an in-flight merge after the entry is disposed".
- App seam (2026-12-22 §05 re-audit): `createAgentEventsStreamController` (`app/assets/streams/public/agent-events-controller.ts`) ignored `readEventStream()`'s `stopped` result, so a stream stopped by entry disposal/supersession still called `ui.setFormEnabled(true)`; its `finally` also nulled `abortController` even when a newer stream owned it, losing the new controller (entry disposal could no longer abort it and the reconnect guard stopped seeing it); `reconnect()` did not check `signal.aborted` after `fetch`/`res.json()`. It now returns on `stopped`/aborted reads before touching the composer, clears `abortController` only by identity, and re-checks the reconnect signal after both awaits, matching `support-agent-controller`/`customer-chat-controller`. Regression: `app/assets/streams/public/agent-events-controller.test.ts` §"does not re-enable the composer when a silent stream stops on disposal", §"keeps the newer stream live when a superseded stream unwinds", and §"reconnect ignores a response that settles after the entry aborts".

- App seam (2026-12-27 §14 re-audit): `ListNameEditController` now owns its 409 flash through `#flashError()`/`#clearErrorFlash()` instead of clearing the timer in `#cancelEdit()`, so closing the editor no longer kills its own feedback; `startEditing`/cleanup clear and reset the flashed span. `app/actions/admin/public/admin-uploads-dropzone.tsx` clears its deferred submit-disable timer from the attachment's abort signal and guards the callback on `signal.aborted`/`isConnected`. `app/ui/dirty-form-guard.browser.tsx` re-checks the ref signal and captured node connectivity before replaying a shell-dialog decision. The cached prefetched frame path is covered in `references/remix3-frame-cliententry/frame-cliententry.md`. Guards: `list-name-edit.test.browser.tsx`, `admin-uploads-dropzone.test.browser.tsx`, `dirty-form-guard.test.browser.tsx`, and `admin-row-delete-undo.test.browser.tsx`/`lists-sidebar-undo.test.browser.tsx` disposal cases.
- App seam (2026-12-29 §14 re-audit): `NotificationsLive`'s serialized `#enqueue` chain keeps running after the entry unmounts because the queue itself is not aborted; it now checks `handle.signal.aborted` before starting each queued reload/mutation and suppresses post-disposal `console.error` logs, with start guards in `#reloadPanel`/`#submitMutation`. Guards: `notifications-live.test.browser.tsx` §"does not start a queued live reload after the entry unmounts" and §"does not start a queued mutation after the entry unmounts".

- **Render-queued `handle.queueTask` guidance (#12375 at source `9514c0df`):** a task queued from render receives a task `AbortSignal` that aborts on the next render or removal, so it fits post-commit DOM work and short tasks a newer render should supersede. For slower async work keyed by a prop, such as `fetch()`, keep an `AbortController` in setup scope and abort it when the prop changes or `handle.signal` aborts so unrelated parent renders don't cancel it (catch errors inside the task). App audit (2026-12-15): all `app/` `handle.queueTask` uses are synchronous post-commit DOM/focus/listener setup; no render-queued async fetch keyed by props was found. The same pass added `if (handle.signal.aborted) return` to setup tasks (and task-signal/handle-signal checks to render-queued DOM tasks such as `nav-toggle`, `appointments-new-create`, `appointments-new-resource-search`, `appointments-new-step2`, `message-expand`, `page-scroll-reset`, `webhook-composer`, `appointment-grid`, and `lists-row-actions`).

**Committed-DOM barrier for async browser APIs (guide §"DOM work with ref and queueTask")**

- `handle.update()`'s promise resolves **after the DOM commit**, not when the render is scheduled. `update()` queues a resolver in the component task list; `renderComponent` drains it through `scheduler.enqueueTasks(tasks)` *after* `diffVNodes`, and the scheduler flushes that queue in the post-commit phase (`@remix-run/component` source `9ab112e2`: `runtime/vdom.ts:181-208` (`#doUpdate`, the `update()` resolver), `runtime/vdom.ts:2588-2624` (`renderComponent`, with `scheduler.enqueueTasks(tasks)` at `:2623`), `runtime/vdom.ts` `flush()` at `:782`, `createScheduler` at `:706`; #12314 folded the former `scheduler.ts` into `vdom.ts`, and #12429/#12435 folded `reconcile.ts` and `component.ts`'s runtime helpers into `vdom.ts`). `await handle.update()` is therefore a supported "the DOM now reflects this state" barrier — call it from an event handler or the update callback, never during setup/render.
- Use it when an async browser API takes a callback and snapshots the DOM after that callback settles, where `queueTask` cannot help because fire-and-forget tasks have no awaitable completion: `document.startViewTransition(async () => { items = next; await handle.update() })`. The transition captures the **new** state only after the promise resolves; `startViewTransition(() => { items = next; void handle.update() })` returns before the render flushes and the new snapshot misses the change.
- Testing corollary: a View Transition's snapshot overlay suspends hover hit-testing until it clears, so a `:hover`-driven visibility assertion can read empty mid-transition even though the settled state is correct. Wait for the observable settled state (or `transition.finished`), never a fixed timeout. The `/lists` row-toolbar e2e hit exactly this after the reorder gained a transition.
- App seam: `app/actions/lists/public/lists-view-transition.ts` — row names applied before the old snapshot, re-applied after the update resolves for re-created nodes, cleared on `finished`, with feature/reduced-motion/instant fallbacks. Frame swaps have no equivalent pre-commit hook; see `remix3-frame-cliententry/references/remix3-frame-cliententry/frame-cliententry.md` § Same-Document View Transitions Around Frame Reloads.

**Pending and optimistic UI ownership (guide §"Pending and optimistic UI")**

- Pending state that the render reads (disabled controls, pending labels, progress, duplicate-submit prevention) belongs in setup scope and is set/cleared around the request (§"Pending and optimistic UI"). Optimistic UI — rendering the expected result before the request settles — belongs in the model that owns the data, together with its recovery policy: restore the previous state or adopt the server response on failure, and let the component render the resulting error/retry (§"Pending and optimistic UI"). Use optimistic only for reversible, predictable changes; wait for the response when the server chooses the final value, performs something destructive, or can reject in a way the user must resolve first (§"Pending and optimistic UI").
- App seam: no optimistic state exists in `app/` (`optimistic` and `extends TypedEventTarget` have no matches). The frame-navigation pending seam is `app/ui/pending-submit.browser.tsx`: it listens to `rmx:navigation` on the button (the submitter, so the event targets it), awaits `event.finished`, keeps the button **enabled** (guide 11), and uses a setup-scope submission token plus the handler signal so a superseded submission cannot clear or fail a newer submission's pending state. A rejected submission shows its failed label (`failedLabel`, default `Fehlgeschlagen!`) and red danger tone briefly (`failureDisplayMs = 2000`) before returning to the resting label; the failure timer is cleared on retry/dispose. **Keep every mix array position stable while the handler is in flight:** conditionally inserting a style descriptor before `on(...)` (or `ref()`) rebound the listener during the state update triggered by its own handler and aborted the in-flight handler's signal, stranding the pending label after a retry; the failure style is now always present gated by `[data-submit-failed]` instead of conditionally inserted. Keep static/conditional entries outside the handler position stable for the element's lifetime; if a conditional descriptor is unavoidable, keep every descriptor before `on()`/`ref()` identical across renders and place conditional entries only after the handler mixins. Also avoid `cond && css(...)` + `.filter(Boolean)` (it widens the mix element type and breaks `on` event inference — use the spread form). Regression: `app/ui/pending-submit.test.browser.tsx` dispatches a rejected navigation (asserts failed feedback), starts a retry (asserts pending label), resolves it, and asserts the button returns to the resting label in one microtask flush. `app/ui/filter-autosubmit.browser.tsx:127-145` observes `rmx:navigation` on `document` only to remember the submitted filter value, skipping navigations whose `element` is not the owning form (the event also fires for links and Back/Forward; the form node is replaced by the reload), and uses `reloadStart` solely for programmatic reloads that have no initiating element. `app/ui/message-compose.browser.tsx` holds a setup-scope submission token so Ctrl/Cmd+Enter cannot double-submit; it now clears the token when the form's `rmx:navigation` `finished` promise settles (resolve with any signal or reject) as well as on `reloadComplete`, because a failed/aborted navigation never dispatches `reloadComplete` and previously latched the shortcut guard forever (regression in `message-compose.test.browser.tsx` §"releases the shortcut guard when the submission navigation fails"). Other client request state is pending/disabled in setup scope or entry-local flags — `pending` in `app/actions/client/public/grid-refresh-button.tsx:32`, `setFormEnabled(false)` in `app/assets/streams/public/support-agent-stream.tsx:495` (controller calls at `:337,:357,:419`) and in `app/assets/streams/public/agent-events-controller.ts:147,:264`. Adopting optimistic UI means creating the model home the guide requires; do not park optimistic state in the entry just because pending state lives there.

**`navigate()`, `link()`, and `attrs()` (guide §"Client navigation", §"Composing behavior with mix")**

- `navigate(href, options)` is for navigation that begins in code. `link(href, options)` makes a non-anchor host behave like a link: it adds `role="link"`, makes the host keyboard-focusable when needed, handles Enter and mouse/modifier-key activation, and reflects a disabled host with `aria-disabled` (§"Client navigation"). Prefer a real anchor when the markup fits. `attrs(...)` supplies default attributes without replacing explicit element props (§"Composing behavior with mix").
- App seam: `app/actions/scroll-restoration/public/scroll-restoration.tsx:82` is the app's only `navigate()` call (it drives `push`/`replace` after a scroll restore). Frame navigation elsewhere uses `handle.frame.reload({ src })` — `app/actions/lists/public/lists-sidebar-keyboard.tsx:63` and the local `navigateFrame` helper in `app/actions/lists/public/lists-client.tsx:450-452` — which is not the `remix/component` `navigate()`. `app/ui/appointment-sidebar.tsx` is server-rendered and imports no `navigate`. The `link()` and `attrs()` mixins do not appear in `app/` (the only `attrs` hits are the server's `data-rmx-preserve-attrs`; the only `link` hits are a theme color token and JSDoc). The closest hand-rolled pattern is the disabled pagination `<span aria-disabled="true">` in `app/ui/admin-report1-page.tsx:337-338,344-345`, which is not focusable and not a `link()`; adopting either mixin is new.
- `updateUrl(href, options)` (component #12110) reflects state the page already renders without fetching, rendering, or changing scroll/focus. Unlike a raw `history.replaceState`, it preserves history state and syncs Remix's top-frame source. App seam (2026-11-05): `app/assets/streams/public/support-agent-controller.ts` `reflectThreadInUrl()` and `app/assets/streams/public/customer-chat-controller.ts` `clearFreshParam()` pass their component lifetime signal and use it for URL-only state changes; a raw replace there cleared history state and left the top frame pointed at the pre-update URL. Second pass (2026-11-17): the SSE `navigate` handlers in `support-agent-controller.ts` and `agent-events-controller.ts` no longer call `window.history.replaceState`/`pushState`; both use `updateUrl(href, { history: 'push' (when requested), signal })`, which waits for the frame navigation it accompanies and keeps the top-frame source in step with the address bar.

**Stable list keys and controlled vs uncontrolled inputs (guide §"State and updates", §"Controlled and uncontrolled inputs")**

- Key a list by a stable id whenever an update can reorder/insert/remove items — not by array index or a value created during render — so matching keys move existing DOM/component instances instead of pairing state with the wrong item (§"State and updates"). An uncontrolled input keeps its value in the DOM and `defaultValue` is only its initial value; a controlled input takes `value` from state, and its `input` handler copies the DOM value into that state before `handle.update()` (§"Controlled and uncontrolled inputs").
- **Failure mode the guide does not state:** a controlled `value={...}` input whose handler updates state but **omits `handle.update()`** does not just go stale — `@remix-run/component` attaches a controlled-reflection `input`/`change` listener (`createControlledState` in `vdom.ts:1317-1375`; closure-backed since #12429) that *restores the DOM value toward the last-rendered value* on every event. So the field snaps back mid-typing: the user can't compose text and a picked value "vanishes" until some unrelated render syncs it. The symptom reads as **"adding tags/date is very slow / never shows up"** — check for a missing `handle.update()` (or an accidental controlled `value=`) before suspecting render cost. **`<select>` (and a controlled checkbox/radio) is exempt from the `input`-path restore** (`handleEvent` returns early for `input` when `checked` is controlled or the node is a select, `vdom.ts:1326`), but since #12204 select-level `value`/`defaultValue` are supported: use `defaultValue` for a mount-only initial choice and `value` + `handle.update()` for a controlled select. Its `change` handler must still re-render; on a *reused* node assert `el.value` in a `ref` callback (diffProps skips when `prev === next` and only sets the `value` *property* on change) because `defaultValue` is initialization-only.
- App seam: `defaultValue={...}` is the app's norm for filters/forms (e.g. `app/ui/lists-layout.tsx:310`), and `app/ui/dirty-form-guard.browser.tsx:29-42` explicitly treats the live `defaultValue` as the server-rendered baseline. The lists inline row editor is the cautionary example of the failure mode: it rendered date/tags as controlled `value={editDue}`/`value={editTags}` with `setEditDue`/`setEditTags` setters that never re-rendered, so typed input was reverted. It is now **uncontrolled** — `defaultValue={editDue}` / `defaultValue={editTags}` plus `defaultValue={editPriority}` for the per-item priority select (the editor remounts per row, so no post-mount `ref` is needed), mirroring the label field. The year/resource `<select>` controls in `app/ui/appointment-sidebar.tsx:68,78` are now server-rendered (`selected={res.id === selectedResourceId}` at `:70`, `selected={y === year}` at `:80`), not controlled client inputs (app re-checked 2026-10-14). Guard: `app/actions/lists/public/lists-meta-inputs.test.browser.tsx` — types tags and sets a date with no re-render, asserts the DOM keeps them and the commit payload is verbatim. Index keys still exist on message lists (`key={i}` in `app/ui/customer-chat-page.tsx:143`, `key={index}` in `app/ui/support-agent-page.tsx:393`); that is fine for static markup, but do not copy it for a list that streams, reorders, or inserts (§"State and updates"). The appointment grid's day headers key on `day.date` (`app/ui/appointment-grid.browser.tsx:297`) because week navigation changes the dates, so an index would pair a header node with a different day. **2026-12-25 §05 re-audit:** nested list rows in `app/actions/lists/public/lists-view.tsx` keyed on `` `${child.id || 'nested'}-${index}` ``; once the same code added nested move up/down, every reorder changed both rows' keys and remounted their DOM (dropping node/focus identity). They now key on `child.id` with `nested-${index}` only when id is absent; regression in `app/actions/lists/public/lists-nested.test.browser.tsx` asserts the same `<li>` nodes survive a nested move. Shared schema-backed form fields (`app/ui/form-field.tsx`) keep `defaultValue`/`defaultChecked` uncontrolled, and the new client forms (`app/actions/client/public/client-create-form.tsx`, `app/actions/admin/users/public/admin-user-form.tsx`) pass only serializable server props into their entries.

**Client-entry props refresh across frame reloads (guide §"Client navigation")**

- A frame reload reconciles the response into the live DOM, so client entries inside the frame keep their setup state **and receive the new serialized props**. A 2026-11-17 probe (`renderToStream` + `run` + `frame.reload()`, Chromium and Firefox) showed the client instance was reused while the render function received the reloaded prop value, and a click-incremented setup counter survived. Consequence: read changing values from `handle.props` **during render or at event time**; a `let props = handle.props` snapshot in setup freezes values the frame has already replaced. When an entry's identity depends on a prop (an editor bound to an edit target), reset the derived draft state when that prop changes, or the preserved state pairs with the wrong entity.
- App seam: `app/actions/admin/webhook-requests/public/webhook-composer.tsx` snapshotted `handle.props` in setup and initialized `rows` once, so a frame reload that retargeted the same-position composer from row A to row B kept showing and submitting A's payload. It now reads `handle.props` in render and rebuilds `rows` when `editId` changes (a same-target reload keeps the in-progress draft). Regression: `app/actions/admin/webhook-requests/public/webhook-composer.test.browser.tsx`.

**Enhanced form submission (guide §"Enhancing forms with fetch and navigation")**

- Intercept `submit`, call `event.preventDefault()`, and send the form's own action/method with `new FormData(form)` so the controller is unchanged. Pass the event's abort signal into `fetch(...)`; on success follow the action's redirect with `navigate(response.url, { history: "replace" })` (§"Enhancing forms with fetch and navigation"). Non-enhanced submissions must still receive the same redirect/error response. Choose the boundary deliberately: normal submit for a document navigation, `fetch()` when the page needs pending/inline errors before navigating, JSON when a browser-side model owns the data, polling for independent data (§"Enhancing forms with fetch and navigation").
- App seam: the existing submit interception is the **agent/chat stream path**, a different synchronization boundary. `app/assets/streams/public/agent-events-stream.tsx:163-166,229` and `app/assets/streams/public/customer-chat-stream.tsx:50-55,182` `preventDefault()`, build `new FormData(form)`, and hand it to the SSE stream; `app/assets/streams/public/support-agent-stream.tsx:477-480,568` fetches `body: new FormData(form)` and then reloads the frame (`:118`); the former `app/ui/settings-enhance.browser.tsx:256` document-level capture site was deleted with that file (app re-checked 2026-10-14); `app/ui/message-compose.browser.tsx:190-197` still uses form-level `submit` capture for side effects. None follow the guide's `navigate(response.url, { history: "replace" })`. They also attach with native `form.addEventListener('submit', handler, { signal: handle.signal })` (e.g. `agent-events-stream.tsx:229`) — the app convention — rather than `on('submit', ...)`. `new FormData(form)` carries the rendered `_csrf` hidden field (`app/ui/csrf-token-input.tsx`), so interception needs no extra CSRF plumbing.

### When to Use

- You are adding a client-only mount point, custom DOM event, code-driven navigation, link-like non-anchor host, or form interception in a Remix 3 `clientEntry` and want to know which guide section owns it and whether the app already has a seam.
- You are about to copy `createRoot`, the `run()` lifecycle, `navigate`/`link`/`attrs`, `createMixin`/`handle.element`, the `on(...)` handler signal, or the guide's fetch-and-`navigate` form enhancement, and need the app's actual convention first.
- A list's DOM or component state pairs with the wrong row after an insert/reorder/sort, a controlled input fights `defaultValue`, or an enhanced submit must follow a controller redirect.

### §05 re-audit checklist (2026-12-25)

When asked to review the app against guide 05 (interactivity), or after a Remix pin bump:

1. **Separate guide drift from app drift first:** `md5sum` `05-interactivity.md` and `06-navigation.md` across retained installs; record byte-identical or changed sections.
2. **Check the four high-drift seams and prove each with a test:**
   - Temporary `window`/`document` listeners started by an interaction have an `AbortController` aborted by both the interaction end and `handle.signal` (`app/actions/lists/public/lists-drag.ts`).
   - Listeners registered in `ref((node, signal) => …)` use the ref `signal`, never `handle.signal` or no signal option (`interval-bounds`, `row-context-menu`, `list-name-edit`, `dirty-form-guard`).
   - Setup `handle.queueTask()` callbacks begin with `if (handle.signal.aborted) return`; render-queued DOM callbacks also check the task signal before mutating DOM/hydration markers (`filter-autosubmit`, `nav-toggle`, `appointments-new-*`, `message-expand`, `page-scroll-reset`, `lists-client`).
   - Client `fetch` helpers accept/forward `AbortSignal`; callers pass the narrowest signal (component lifetime or per-query `AbortController` via `AbortSignal.any`), check `signal.aborted` after each `await` before touching state, and ignore results after disposal (`lists-api`, `lists-client`, `lists-drag`, `appointment-grid`, `appointtype-panel`).
   - Keys on any list an update can reorder/insert/remove use a stable item id, never an array index mixed into the key; a nested move must preserve the moved row's DOM node (regression pattern in `lists-nested.test.browser.tsx`).
3. **Regression-test recipes:**
   - Spy `addEventListener` and assert `options.signal` is an `AbortSignal` (`interval-bounds.test.browser.tsx`, `row-context-menu.test.browser.tsx`).
   - Defer `queueTask`, abort the handle, then run the task and assert no `data-*-ready` marker (`filter-autosubmit.test.browser.tsx`).
   - Start a drag, abort `ctx.signal`, dispatch drop, assert no confirm/fetch (`lists-drag.test.browser.ts`).
   - Issue a superseded target search and assert the older request's signal aborts (`lists-bulk-actions.test.browser.tsx`).
4. **Record deliberate deviations** in `docs/guide-skill-coverage.md` row 05 and refresh the reference header date/source.

### Reference

- Guide: `node_modules/remix/guides/05-interactivity.md` — `run()` lifecycle (§"Booting the browser runtime with run"), `createRoot` (§"Mount client-only UI with createRoot"), `handle.update()` signal (§"DOM work with ref and queueTask", §"Async work and cancellation"), list keys (§"State and updates"), controlled/uncontrolled inputs (§"Controlled and uncontrolled inputs"), `mix`/`attrs` (§"Composing behavior with mix"), `on()` and listener cleanup (§"Events with on", §"DOM work with ref and queueTask"), cancellation table (§"Async work and cancellation"), custom event mixin (§"When to create a custom event mixin").
- Guide: `node_modules/remix/guides/06-navigation.md` — client navigation + `link`/`navigate` (§"Client navigation"), prefetch links (§"Prefetch links before navigation"), enhanced forms (§"Enhancing forms with fetch and navigation"), and pending/optimistic UI (§"Pending and optimistic UI").
- `node_modules/remix/src/component/README.md` — `remix/component` API overview and mixin list.
- `node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/{component,reconcile,vdom}.ts` — `update()` resolver and post-commit task drain at source `9ab112e2`.
- App seams: `app/assets/entry.tsx`, `app/assets/error-card.browser.tsx`, `app/ui/appointment-sidebar.tsx`, `app/actions/lists/public/lists-sidebar-keyboard.tsx`, `app/actions/lists/public/lists-search.tsx`, `app/actions/lists/public/lists-client.tsx`, `app/actions/lists/public/lists-view-transition.ts`, `app/ui/dirty-form-guard.browser.tsx`, `app/ui/appointments-new-resource-search.browser.tsx`, `app/ui/appointments-new-step2.browser.tsx`, `app/ui/message-expand.browser.tsx`, `app/ui/admin-chatlog-detail.browser.tsx`, `app/assets/streams/public/{agent-events,support-agent,customer-chat}-stream.tsx`.

### Browser-only behavior mixin: per-element `ref()` wiring → delegated `createMixin(type, { ssr: false })`

**Source:** lists drag-and-drop extraction (session 2026-10-16, commit `868aa6c`); #12567 `toMixin` adoption (2026-12-16, source `9514c0df`). Re-checked 2026-11-23 at remix 3.3.0 / `@remix-run/component` 1.3.0: `createMixin(type, { ssr: false })` still skips server setup and render, and the vendor `on()` lifecycle below is unchanged.

`app/actions/lists/public/lists-view.tsx` wired drag-and-drop with two kinds of `ref()` mixins: per-row listeners (dragstart/dragover/drop/dragend on every `[role="listitem"]`, each re-created on every render) and a container `ref` mixing drag handlers with unrelated hover/focus wiring. The behavior contributes no server HTML, which is exactly the browser-only-mixin shape.

#### The pattern (`app/actions/lists/public/lists-drag-mixin.ts`)

- `createMixin(setup, { ssr: false })` skips server setup **and** render; the
  host keeps its own props, so SSR output is byte-identical. The per-row `ref()`
  wiring it replaces was already browser-only (`ref`/`on` are upstream
  `{ ssr: false }` mixins), so no server HTML changed. The app's own `css()`
  mixins (e.g. `app/ui/theme/button.ts`) do contribute server HTML and
  must **not** get `{ ssr: false }`.
- **Lifecycle wiring follows the vendor `on()` mixin** (`on-mixin.ts`): capture
  `let signal = handle.signal` during setup (valid there — setup runs inside the
  mixin slot's active scope), bind listeners on the `insert` event
  (`event.node`), and rebind when a *different* node is inserted (a replaced
  host takes its old listeners with it). Listener teardown is owned by the
  scope signal plus the `remove` event.
- **Direct/custom mixin transitions (#12605/#12606/#12607):** direct `on()`
  bindings detach on unmount and abort in-flight handler signals when the event
  type or capture flag is rebound; unchanged `on()` slots are adopted by index
  when a host moves between direct `on()`/`css()` and a custom mixin, and
  clearing `mix` on a retained node skips `beforeRemove`. Zero-arity
  `queueTask` callbacks now receive a live render `AbortSignal`, and
  `flushTasks()` returns no tasks after removal.
- **Stateful setup + per-render args:** `ListsDragController implements
  Mixable<HTMLElement>` owns the transient drag state and returns
  `listsDragHost(this)` from `[toMixin]()`. `ListsClient` constructs it once in
  setup (outside render) and passes it directly as `view.drag:
  Mixable<HTMLElement>`; the host mixin's runner receives the controller as its
  factory argument, wires it on `insert`, and rebinds with a per-binding
  `AbortController` if the node or controller changes. There is no lazy
  controller creation inside the mixin.
- **Generics must be explicit:** TS fails to infer factory args from a variadic
  tuple inside the setup's returned runner — annotate
  `createMixin<HTMLElement, [ListsDragController]>(...)` (omit trailing generics
  that equal their defaults, or oxlint `no-unnecessary-type-arguments` fires).
  The view model types the prop as `Mixable<HTMLElement>` instead of restating a
  descriptor shape.

#### Delegation changed the handler contract — `currentTarget` is the container

With per-element listeners, `e.currentTarget` was the row; handlers used it for
`draggedEl` and the drop-indicator midpoint rect. Under delegation,
`e.currentTarget` is the host container, so row-scoped handlers must **take the
row explicitly**: `handleDragStart(e, index, row)` /
`handleDragOver(e, index, row)`. Rows resolve via
`e.target.closest('[role="listitem"]')` and `row.dataset.index` (same
attributes the old per-row wiring read).

Phase semantics to preserve when converting container listeners:

- Edge auto-scroll stayed **capture-phase** on the container so it fires even
  while the pointer is over a row (rows' dragover handlers stop the bubble
  phase).
- The one delegated bubble-phase `dragover` branches: row under the pointer →
  row handler, else container handler. `handleDragOver`'s internal
  `stopPropagation()` no longer has anything to stop at the container, which is
  the same observable behavior as "row handler runs, container handler doesn't".
- Container `drop` fired after row `drop` before (second call was a no-op —
  drag state is nulled); one delegated listener keeps the once-effective path.
- Listeners registered on `document`/`window` inside the controller (sidebar
  drag wiring) are untouched — they already use the component `handle.signal`
  passed through the context.

#### Test harness drives the production wiring

`wireListsDragHost(host, controller, signal)` is defined in `lists-drag-mixin.ts`,
re-exported from the controller module (`lists-drag.ts`), and used by both the
mixin and `lists-drag.test.browser.ts`. The browser test binds it to its fixture
container and dispatches native `DragEvent`s — rows need `role="listitem"` +
`data-index` in the fixture, and the intra-list reorder test dispatches
dragover/drop on the container itself (no `[role="listitem"]` under the
pointer → container branch). Tests that previously called handler methods
directly must not also attach their own row listeners — that would double-fire
through delegation.

Render-only tests (e.g. `lists-render-complexity.test.browser.tsx` builds JSX
without mounting) satisfy the `Mixable<HTMLElement>` prop with an inert object
whose `[toMixin]()` returns `null`.

#### Stateful controller with built-in `ref`/`css` descriptors

**Source:** `app/ui/lazy-frame.browser.tsx`, `app/ui/frame-fallback.browser.tsx`,
`app/ui/toast-host.browser.tsx`, and
`app/actions/lists/public/{lists-target-picker,lists-item-menu}.ts`
(session 2026-12-16, source `9514c0df`).

When the host behavior only needs built-in mixins, skip a custom `createMixin`
wrapper and implement `Mixable<Node>` directly:

```ts
import { ref, toMixin, type MixInput, type Mixable } from 'remix/component'

class FrameFallbackController implements Mixable<HTMLElement> {
  readonly #handle: Handle<FrameFallbackProps>
  #observer: IntersectionObserver | undefined

  constructor(handle: Handle<FrameFallbackProps>) {
    this.#handle = handle // SSR-safe: no window/document/IntersectionObserver
  }

  [toMixin](): MixInput<HTMLElement> {
    return [fallbackCss, ref<HTMLElement>(this.#bindHost)]
  }

  readonly #bindHost = (node: HTMLElement, signal: AbortSignal) => {
    this.#observer = new IntersectionObserver(...)
    this.#observer.observe(node)
    signal.addEventListener('abort', () => this.#observer?.disconnect(), { once: true })
  }
}

// setup: let controller = new FrameFallbackController(handle)
// render: <div mix={controller}>...</div>
```

- `toMixin` is a value import; `Mixable` and `MixInput` are types. Importing only
  the types leaves `[toMixin]` unresolved (`TS2304: Cannot find name 'toMixin'`).
- Construct the controller once in component setup and pass it directly as
  `mix={controller}`. `[toMixin]()` runs on every render, so return built-in or
  cached module-scope descriptors and a stable bound callback. Never call
  `createMixin()` inside `[toMixin]()` — a new factory identity makes the runtime
  tear down and rebuild the mixin slot on every update.
- Keep constructors and `[toMixin]()` SSR-safe. Built-in `ref` is `{ ssr: false }`;
  put observers, timers, and document/element listeners inside its callback and
  own their lifetime with the ref `signal` (`handle.signal` remains the
  entry-lifetime signal). If a host can be replaced while the entry survives,
  reset one-shot guards in the abort handler so the new host re-arms.
- Keep render state on the controller (`get requested()`, `get toasts()`), mutate
  it from browser callbacks, and call `void handle.update()`. Do not derive
  render state by querying the DOM.
- One `Mixable` maps to one host's `mix` prop. Split multi-host behavior:
  `ListsTargetPickerController implements Mixable<HTMLInputElement>` binds the
  dialog search input, while `ListsItemMenuController implements
  Mixable<HTMLElement>` binds document listeners through the list container.
- Type view-model fields as `Mixable<HTMLElement>` / `Mixable<HTMLInputElement>`.
  Render-only tests satisfy them with inert objects whose `[toMixin]()` returns
  `null`.
- Keep stateless `createMixin()` factories and plain one-shot `ref()` callbacks
  as-is; use `Mixable` when one object owns both state/methods and host wiring.

#### Multi-controller composition on one client-entry host

**Source:** `app/ui/appointment-grid.browser.tsx` (session 2026-12-16)
**Context:** One large `clientEntry` owned gesture, type-drag, and draft/rename
state plus DOM wiring. Split into `AppointmentGridGestureController`,
`AppointmentTypeDragController`, and `AppointmentDraftEditController`, each
implementing `Mixable<HTMLElement>` and mounted on the grid body.

- **Compose multiple `Mixable`s in one host's `mix` array.** A host may accept
  `mix={[gridBodyStyle, css({...}), gestureController, typeDragController,
  draftEditController]}`; each controller's `[toMixin]()` returns its own
  built-in `ref<HTMLElement>(boundCallback)` descriptor. Keep one controller
  mapped to one host.
- **Thread a stable context object built once in setup.** Give controllers
  getters for all render-derived values (`currentData` using
  `handle.props.data ?? readData()`, visible days, offering range, appointment
  hrefs, selected resource, CSRF token) plus `update`, `queueTask`, `signal`,
  and coordination callbacks. A frame reload re-runs render while preserving
  setup, so controllers must never snapshot `handle.props` or render-computed
  ranges in their constructors.
- **Derive shared flags; do not let controllers overwrite them independently.**
  Keep a component-owned callback such as
  `syncInteractionState = () => { interactionState.active =
  gestureController.isGestureActive || draftEditController.isInteractionActive }`.
  Each controller calls it after every state transition that can change the
  flag. On entry disposal, dispose/clear every controller first, then call
  `syncInteractionState()` once.
- **Tie document listeners installed from a host-bound ref to both lifetimes.**
  If a controller's `[toMixin]()` ref installs `document`/`window` listeners,
  own them with an `AbortController` connected to both the ref `signal` (host
  replacement rebinds cleanly) and `handle.signal` (entry disposal removes
  them). Keep entry-only frame work directly on `handle.signal`.
- **Do not pass unbound prototype methods to `ref(...)` / `on(...)`.** A
  callback like `ref(controller.registerDraftInput)` loses `this` when the
  runtime invokes it and silently breaks input registration/focus. Use bound
  arrow fields (`readonly registerDraftInput = (el, signal) => { ... }`) for
  callbacks passed directly. Cache per-row callbacks (`getRenameInputRef(id)`)
  rather than rebuilding a mixin type per render; keep render-state-dependent
  inline style `ref`s inline.
- **Prove the real mix path.** Direct-render tests only prove handlers if the
  listener actually attaches through `[toMixin]()`/`ref`. Add a small component
  test that renders the entry and drives the document/window event; for this
  refactor `appointment-grid-gestures.test.browser.tsx` §"Type-drag grid wiring"
  verifies pointermove preview and pointercancel cleanup through the grid-body
  `mix` array.

#### Hidden-host imperative enhancers → stateful `Mixable` controllers

**Source:** 2026-12-16 conversion of `lists-search`, `lists-sidebar-keyboard`,
`lists-row-actions`, `admin-row-actions-overlay`,
`admin-uploads-{dropzone,bulk-delete,bulk-download}`, and
`admin-chatlog-detail` (source `9514c0df`).

When an existing `clientEntry` renders a hidden host and imperatively wires
server-rendered frame DOM, keep the same hidden host/SSR markup and move the
closure state and wiring into one controller:

1. Cache the hidden `css({ display: 'none' })` descriptor at module scope and
   return `[hiddenHostStyle, ref<HTMLElement>(this.#bindHost)]` from
   `[toMixin]()`. The host stays `<div mix={controller} />` (preserve any
   existing `data-*` attributes); `ref` is `{ ssr: false }`, so SSR output is
   unchanged.
2. Construct the controller once in `clientEntry` setup and pass it directly as
   `mix={controller}`. Keep `window`/`document`/observer access in the ref
   callback or a queued task — never in the constructor or `[toMixin]()`.
3. Split listener lifetimes:
   - Host/element/document listeners and per-wiring `AbortController` batches
     belong to the **ref signal** in `#bindHost`. A hidden host can be
     re-inserted; the ref re-runs and stale batches must abort with the old
     node.
   - Entry/frame-lifetime work (`reloadComplete`, async frame reloads,
     observers that outlive host reuse) uses `handle.signal`.
4. **Do not register `reloadComplete` inside `ref`.** A hidden host can be
   re-inserted while the entry stays alive, so adding the listener from `ref`
   stacks duplicates until disposal. Register once from setup via guarded
   `handle.queueTask(() => { if (handle.signal.aborted || registered) return;
   frame.addEventListener('reloadComplete', init, { signal: handle.signal }) })`,
   with a controller guard if the setup helper can be called more than once.
   `lists-search` already used this shape; `lists-sidebar-keyboard` and
   `lists-row-actions` moved their ref-registered listeners there.
5. For frame-replaced server forms (uploads), keep one **rebindable attachment**
   `AbortController` per `init()`. Resolve all required nodes *before* aborting
   the previous attachment (a transient init must not tear down live listeners),
   abort it on the next `init()` and on disposal (both `handle.signal` and the
   ref signal), and keep per-attachment form/document listeners on that
   rebindable signal. Keep intentional cross-frame module state such as
   `pendingFiles` at module scope.
6. In this repo's no-semicolon style, do not place a computed `[toMixin]()`
   member immediately after a bare class field such as
   `#open: OpenActions | null = null`; the parser reads `null[toMixin]()` and
   fails with `TS1005 ';' expected`. Put the constructor/another member first or
   add an explicit semicolon.

App seams (2026-12-16):
`app/actions/lists/public/{lists-search,lists-sidebar-keyboard,lists-row-actions}.tsx`,
`app/ui/admin-row-actions-overlay.browser.tsx`,
`app/actions/admin/public/admin-uploads-{dropzone,bulk-delete,bulk-download}.tsx`,
and `app/ui/admin-chatlog-detail.browser.tsx`. Added 2026-12-17:
`app/ui/appointments-new-{resource-search,step2,create}.browser.tsx`.

Regression coverage: browser suites for lists search/keyboard/row actions,
uploads dropzone/bulk actions, chatlog detail, and appointments-new; e2e suites
for admin row actions, uploads bulk delete/download/dropzone, chatlog detail
frame, and lists sidebar autocomplete/menu.

#### Stateful client-entry closures → `Mixable` controllers

**Source:** 2026-12-17 conversion of the shared row context menu,
`grid-refresh-button`, `list-name-edit`, `notifications-live`,
`webhook-composer`, and the three stream UI delegates (source `9514c0df`).

- **Options-driven shared controller:** `RowContextMenuController` in
  `app/ui/row-context-menu.tsx` owns the captured `#target`, returns
  `[menu.contextTrigger(), ref(this.#bindHost), hiddenTrigger]` from
  `[toMixin]()`, exposes `select()`, and binds the delegated table listener on
  the ref signal. `createRowContextMenu(options)` still returns the component so
  each `clientEntry(import.meta.url + '#Name', ...)` stays at the call site
  (the hydration entry id must resolve in the caller module); the component
  constructs and mounts the shared controller. All seven admin/client
  context-menu entries (plus the Lists picker/menu) share this shape.
- **Closure state to class:** `FrameRefreshButtonController` (pending +
  `frame.reload()` lifecycle), `ListNameEditController` (injected input/span,
  PATCH controller, conflict flash timer, document click listener),
  `NotificationsLiveController` (serialized reload/mutation queue, status,
  duplicate-submit `WeakSet`, EventSource + document submit listener),
  `WebhookComposerController` (draft rows, entering-row set, edit-target prop
  adoption, queued focus), and the stream UI delegates
  (`AgentEventsStreamController`, `CustomerChatStreamController`,
  `SupportAgentStreamController`) own their setup-scope state and mount through
  the host `mix` prop. The stream state machines in `*-controller.ts` stay
  separate: the `Mixable` class is only the UI delegate/DOM/lifecycle layer.
  `[toMixin]()` returns a cached css descriptor for non-ref hosts
  (`grid-refresh-button`, `webhook-composer`) and
  `[hiddenHostStyle, ref(this.#bindHost)]` for hidden hosts.
- **Listener lifetime:** notifications EventSource/submit, list-name document
  click, stream form/textarea/chat listeners, and auto-grow cleanup bind from
  `#bindHost` with the ref `signal`; long-lived fetch/stream work keeps
  `handle.signal` through the state-machine options. Webhook row
  entrance/focus tasks use `handle.queueTask` with both signals checked.
- `client-edit-form.tsx` had no setup state (render props + hydration-marker
  ref only) and stays a plain client entry. Stateful candidate
  `appointments-new-{resource-search,step2,create}` uses hidden-host
  controllers (see previous section).

Regression coverage: the existing browser suites (`row-context-menu`,
`admin-context-menus`, `clients-context-menu`, `list-name-edit`,
`notifications-live`, `webhook-composer`, `streams`, `agent-events`,
`appointments-new*`) drive the real controller `mix` paths across Chromium and
Firefox; 154 targeted entry tests plus 128 stream tests passed after the
conversion.

### Firefox: only one import map is honored

#### Problem

Firefox allows **one** `<script type="importmap">` per document; any additional import maps are ignored (console warning: "Multiple import maps are not allowed."). Chromium merges multiple import maps.

The component runtime renders the initial document's combined map via the `<ImportMap>` component, but for **deferred client entries** discovered in a frame response it appends a **second** `data-rmx-import-map` script (`appendImportMapScript`: `@remix-run/component/src/runtime/frame.ts:3299` calls it, defined at `:3384`; #12314 folded `import-map-manager.ts` into `frame.ts`; re-pinned at source `9ab112e2`). The second map holds the deltas for those client entries' dependencies (e.g. `lists-keyboard`, `button`, `drop-zone`, `sidebar-sync`).

In Firefox the second map is ignored, so the affected client entries cannot resolve their bare-specifier imports. Symptoms:

- `[createFrame] Failed to load module for <hash>` (client entry module fails at execution — the fetch succeeds, so `requestfailed` stays empty)
- Client interactions driven by those entries stop working
- A textarea hydrated from server state renders empty (the client re-render wipes children content when the entry's state never hydrated)

Fresh-browser Chromium tests pass, so a "stale browser" diagnosis is wrong for Firefox — this is deterministic.

#### Solution

Wire `run()` to the multiple-import-maps polyfill (the integration documented in `node_modules/remix/src/component/README.md` under "Trusted Content and Module Loading" — retitled/moved by #12142, formerly "Client Entry Loading" — and `node_modules/remix/src/multiple-import-maps-polyfill/README.md`):

```tsx
// app/assets/entry.tsx
import {
  detectMultipleImportMapSupport,
  importModule,
  preloadShim,
} from 'remix/multiple-import-maps-polyfill'

app = run({
  async loadModule(moduleUrl, exportName) {
    let mod = await importModule(moduleUrl) // polyfill-aware import()
    // ...return mod[exportName]
  },
  async processClientEntryPreloads(preloads) {
    if (await detectMultipleImportMapSupport()) return preloads
    preloadShim(preloads)
    return []
  },
})
```

Browsers with native multiple-map support (Chromium) keep native `import()`; Firefox loads late client entries through the polyfill using every import map in the document.

##### CSP requirements

The polyfill's module graphs are evaluated from `blob:` URLs, but they inherit the request nonce from the native module graph that loaded the polyfill (vendor `multiple-import-maps-polyfill` README). The app therefore needs **no `blob:`** in `script-src`: keep the entry script and every `<link rel="modulepreload">` nonced. `app/ui/document.tsx` does this; `render()` inherits the nonce for generated import maps, module preloads, and CSS mixin styles. The polyfill imports `es-module-lexer/minimal/js`, a pure asm.js build, so `'unsafe-eval'`/`'wasm-unsafe-eval'` are not needed either.

Guards: `app/middleware/security-headers.test.ts` asserts `script-src` has no `blob:`/`'unsafe-eval'`/`'wasm-unsafe-eval'`, and that every authored modulepreload plus the generated import map carries the header nonce; `app/middleware/security-headers.test.e2e.ts` fails on any enforced `securitypolicyviolation` while the admin matrix hydrates in Chromium and Firefox (Firefox exercises the polyfill).

#### How to verify

Reproduce in **Firefox**, not Chromium (Chromium merges the maps and masks the bug):

1. Load a page with deferred client entries (e.g. `/lists?load=<id>`)
2. Check the console for `Multiple import maps are not allowed.` and `[createFrame] Failed to load module`
3. Confirm two `data-rmx-import-map` scripts exist; the second holds the client-entry deltas
4. After the fix, the entry script imports `remix/multiple-import-maps-polyfill`, no `securitypolicyviolation` is reported, and client interactions work

#### When to Use

- A page works in Chromium but client entries fail in Firefox with `Multiple import maps are not allowed.`
- `[createFrame] Failed to load module` errors with no `requestfailed` network failure
- After the import-map upgrade, Firefox-only regressions in client-entry-driven UI

---

### Deferred-Navigation Guard for Async Confirmation

**Extracted:** 2026-11-24 from `app/ui/dirty-form-guard.browser.tsx` and
`app/actions/admin/lists/lists-ux.test.e2e.ts`.
**Context:** A capture-phase click guard must ask before discarding unsaved edits,
but the confirmation is an async styled modal (`requestConfirmDecision`,
`@remix-run/ui/dialog`), not a synchronous `window.confirm`.

#### Problem

A synchronous guard can call `window.confirm()` inside the click and only
`preventDefault()` when the answer is no. That does not work with a dialog:

- the dialog decides on a later task, so the browser would already have started
  the click's default navigation;
- cancelling after the fact is too late, and replaying from inside a `submit`
  listener is ignored while the form is already submitting;
- a persistent `discarding` flag that makes `isDirty()` false is dangerous: a
  frame swap can reuse the guard entry while replacing its form, leaving the
  guard dead for the new form.

#### Solution

Cancel the original navigation immediately, await the dialog, then replay the
exact navigation with guard-disarmed one-shot flags.

```ts
let form: HTMLFormElement = el.closest('form')!
let submitted = false
let allowUnloadOnce = false // one-shot beforeunload exemption
let replayClick: HTMLElement | null = null // the synthetic click to let through
let formAbort = new AbortController()

document.addEventListener(
  'click',
  (event) => {
    if (!el.isConnected) return // old entry: a new panel owns the form
    let current = el.closest('form')
    if (!current) return
    if (current !== form) bindForm(current) // frame swap replaced the form

    let target = event.target as HTMLElement | null
    if (!target) return
    if (replayClick && (target === replayClick || replayClick.contains(target))) {
      replayClick = null // the replayed click must pass
      return
    }
    allowUnloadOnce = false // a new action retires a stale exemption

    let nav = pendingNavigation(target) // link, or GET form + submitter
    if (!nav) return

    let decision = requestConfirmDecision({ message, title, confirmLabel, tone })
    if (!decision) {
      // No <ConfirmDelete> host (headless/unit renders): synchronous fallback.
      if (!confirm(message)) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }

    event.preventDefault()
    event.stopPropagation()
    void decision.then((accepted) => {
      if (accepted) replay(nav)
    })
  },
  { capture: true, signal: handle.signal },
)

function replay(nav: PendingNavigation) {
  allowUnloadOnce = true
  form.removeAttribute('data-dirty')
  if (nav.kind === 'link') {
    if (nav.anchor.isConnected) {
      replayClick = nav.anchor
      nav.anchor.click() // keeps frame targeting/target/download
      replayClick = null
    } else if (nav.anchor.href) {
      window.location.assign(nav.anchor.href) // node vanished: last resort
    }
    return
  }
  if (nav.form.isConnected) nav.form.requestSubmit(nav.submitter)
}

window.addEventListener(
  'beforeunload',
  (event) => {
    if (allowUnloadOnce) {
      allowUnloadOnce = false
      return
    }
    if (!isDirty()) return
    event.preventDefault()
    event.returnValue = ''
  },
  { signal: handle.signal },
)
```

`bindForm(next)` aborts the previous form's controller and attaches
`input`/`change`/`submit` listeners with a fresh `AbortController`:

```ts
function bindForm(next: HTMLFormElement) {
  formAbort.abort()
  formAbort = new AbortController()
  form = next
  submitted = false
  allowUnloadOnce = false
  next.addEventListener('input', refresh, { signal: formAbort.signal })
  next.addEventListener('change', refresh, { signal: formAbort.signal })
  next.addEventListener('submit', markSubmitted, { signal: formAbort.signal })
}
```

Set a client-only hydration marker (`data-dirty-form-guard-ready`) in the ref so
e2e can wait for the guard after a frame swap.

#### Rules and pitfalls

- Always `preventDefault()` before awaiting; never assume the click can continue
  after the dialog resolves.
- Replay the real anchor click, not `location.assign`, so the frame runtime still
  intercepts same-origin/`data-rmx-target` links and `target`/`download` survive.
  Replay GET forms with `form.requestSubmit(submitter)`, never from inside a
  `submit` listener (re-entrant `requestSubmit` is ignored).
- The replay click re-enters the same capture listener; identify it with a
  one-shot `replayClick`.
- Use one-shot `allowUnloadOnce` for `beforeunload`, and clear it on the next
  input/click so a frame navigation cannot leave a permanent exemption.
- Do not persist a `discarding` flag in `isDirty()`. Use per-navigation flags:
  a reused entry whose form was replaced otherwise stops guarding.
- In the click handler, re-resolve `el.closest('form')` and rebind if it changed;
  return when the entry's span is detached.
- Close the confirm surface through the host's state (`open`/`onOpenChange`),
  not only through a native dialog `close` event: the shell-owned
  `@remix-run/ui/dialog` surface has no native close event.

#### Tests

- Browser: no host mounted, stubbed `window.confirm` fallback; host mounted,
  `[data-confirm-dialog]` appears, accept replays exactly one submit/click,
  cancel does not.
- E2E: dirty the panel, click another row/edit link, accept, wait for the
  destination frame content (the URL commits before the frame swap), then repeat
  and cancel; assert the editor stays.
- App seams: `app/ui/dirty-form-guard.browser.tsx`,
  `app/ui/dirty-form-guard.test.browser.tsx`,
  `app/actions/admin/lists/lists-ux.test.e2e.ts`.

#### Related

- `references/remix3-client-entries/client-entries.md` — native dialog
  lifecycle and platform-close rules.
- `references/remix3-client-entries/client-entries.md` — the imperative
  confirm host (`requestConfirm` / `requestConfirmDecision`).
- `references/remix3-frame-cliententry/frame-cliententry.md` — frame swaps,
  guard click-only behavior, and live-search races.
- `references/remix3-frame-cliententry/frame-cliententry.md` — why
  `beforeunload` is unreliable around frame navigation.

---

## The `/lists` editor: view state, undo/autosave, bulk actions, and touch controls

**Extracted:** 2026-10-18; folded from four app-specific playbooks 2026-11-04.
**Revalidated:** 2026-12-08 against the `@remix-run/ui/menu` overflow actions and trigger-gated row menus.
**Updated:** 2026-12-28 for nested panel layout, top-aligned row controls, sidebar-style nested item menus, and mobile full-width panels (plus 2026-12-22 nested row menus, nested label editing, the inline nested composer, and inline-edit caret handling).
**Context:** `/lists` is this app's densest client entry. The traps below are app-specific; vendor guides do not cover them. Code: `app/actions/lists/public/lists-client.tsx` (state, undo, saves, picker, menus), `lists-view.tsx` (markup), `lists-state.ts` (pure view pipeline), `lists-styles.ts`, `lists-api.ts`, `lists-drag.ts`, `lists-row-actions.tsx` (server-sidebar menu entry), `app/ui/lists-layout.tsx` (sidebar query/form/markup), `app/ui/confirm-delete.browser.tsx`, `app/data/lists.ts`, `app/actions/lists/controller.tsx`.

### When to use

- A list view has status/hide-done/search filters or a view-only sort, and the persisted manual order must not change.
- Undo must survive a debounced PATCH, or a list switch must not carry the snapshot to another list.
- A row needs one responsive action menu: a floating desktop cluster revealed by the kebab plus an inline touch menu, or focus is lost after a transient menu closes.
- Bulk actions span rows a filter hides, or targets live beyond the rendered sidebar page.
- Sidebar search/sort/page-size/result-count must survive navigation, or a fixed dialog sits inside the sticky sidebar.

### 1. View state stays out of the persisted model

- Keep `statusFilter`, `hideDone`, `sortMode` (`manual|az|done|due|updated`), `reverseView`, and `shuffleOrder` in the client closure. None of them call `setDirty()` or `showUndo()`: a one-shot sort that rewrote `items` and autosaved was unrecoverable once the undo chip expired. Only an explicit drag/keyboard/menu reorder mutates the array.
- One pure pipeline: `buildVisibleItems(items, { query, status, hideDone, sort, reverse, shuffleOrder })` = `filterItems` → `filterItemsByStatus` → `orderViewItems`. `manual` returns a copy and every transform runs on that copy, so the input array is untouched; `shuffleOrder` ranks ids and keeps unknown ones last (`lists-state.test.ts`).
- Status counts follow the text/tag filter but not the status tab: `countItemsByStatus(filterItems(items, listFilter))`. Overdue means open and due before today (done never counts). While hide-done is active and the done tab is not selected, the `Alle` badge shows the open count so it matches the rows.
- Hide-done is independent of the tabs. Selecting `Erledigt` clears hide-done, otherwise the explicit done tab could be silently emptied.
- Selection persists across filters: `selectedItemIds` may point at hidden rows. The bulk bar renders `N ausgewählt (inkl. X verborgener)`, labels bulk done/open/delete/copy as including hidden rows, switches the select-all label to `Sichtbare abwählen` while hidden rows stay selected, and uses the full `items` for the progress counter, not `visibleItems()`.
- The filtered empty state renders `Filter zurücksetzen`, which clears text + status + hide-done (not the view sort). The unfiltered empty state has its own message and CTA (§8).
- The `sortMode` select stays uncontrolled: `syncSortSelect()` writes the DOM value from state in the change handler and after load/reset. Select-level `value` is supported since #12204, but converting it to controlled would require every reset path (`resetViewState()`, `reloadFromFrame()`) to call `handle.update()`; this is an app choice, not a framework limitation. A visible `Ansicht` badge plus a title states that the order is not persisted.
- `resetViewState()` clears all five view fields in `hydrateFromInitialState` and in both no-initial-state branches of `reloadFromFrame` (restored draft, empty new list), so a status/sort cannot leak into the next list.

### 2. Two reorder locks: array-adjacent vs visible-step

- `reorderLocked() = filterActive() || statusFilter !== 'all' || hideDone || viewOrderActive()` gates **array-adjacent** moves: drag start, keyboard grab/quick-move, `moveItem`, and the row's `draggable` (`rowDraggable`).
- `visibleReorderLocked() = filterActive() || statusFilter !== 'all' || viewOrderActive()` gates the **↑/↓ buttons and touch menu actions** (`rowMovable`). Hide-done alone does not lock them: `moveVisibleStep` swaps the row with its nearest *visible* neighbour, so hidden done rows keep their slots and the visible order changes by exactly one step.
- Hide reorder actions, not just disable them: `rowMovable = !visibleReorderLocked()` hides the menu entries and the desktop cluster; the mutation functions re-check the lock as defense in depth.
- Disable ↑/↓ at the **visible** boundaries (`index === 0`, `index === vis.length - 1`), never at `realIndex === 0` / `items.length - 1`: a hidden done row can precede or follow the visible subset.
- Before deleting, compute the next/previous **visible** id, then focus it; otherwise focus lands on a hidden or removed row.

### 3. Undo, autosave, and source pinning

- Undo is the last destructive action, not a timer. `showUndo(kind, snapshot)` stores the snapshot and sets `keepUndoForMutation = true`; the immediately following `setDirty()` consumes it instead of clearing. Any other mutation clears the chip; autosave must not.
- Bind Ctrl/Cmd+Z on `document`: ignore Alt/Shift, other keys, and events targeting `input, textarea, select, [contenteditable]` (native text undo stays). With no snapshot, do nothing. No redo; document the policy in the chip title and the help sheet.
- `resetUndoState()` (clears the fields without rendering) on a list switch: `hydrateFromInitialState` **and** both no-initial-state branches (restored draft, empty new list). Do not call `clearUndo()` there if its `handle.update()` renders during hydration. A snapshot that outlives a frame navigation makes `undo()` write list A's items into list B under B's `If-Match` (silent data loss).
- Drifted save: when a PATCH response drifts (live state no longer equals what was sent), rebase the clean baseline onto the server echo (`cleanTitle`/`cleanDescription`/`cleanItemsJSON` from `state`), set `dirty`, and re-arm autosave. Do **not** call `snapshotClean()`: the server holds the sent state, and an undo during the in-flight PATCH restores exactly the old clean state, so a snapshotClean baseline would skip the follow-up save.
- Pin async target actions to their source list: capture `sourceId = loadedListId` before `flushNow()`, pass it to the request, and check `loadedListId === sourceId` after every await and again before applying `outcome.source`. Applies to bulk copy, bulk move, single-row move, and the sidebar copy-here confirm (capture the id at confirmation time, not inside `run()`). A stale response otherwise replaces list B's editor, and `snapshotClean()` marks B clean with A's content.
- Deterministic reproduction of the undo-during-PATCH race: `app/actions/lists/public/lists-autosave.test.browser.tsx` holds the first PATCH with a deferred fetch, undoes while it is pending, releases it, then advances fake timers for the re-armed save. `Response.json()` resolves through real browser tasks, so capture the real `setTimeout` before `t.useFakeTimers()` and flush a few 0 ms tasks (`flushAsyncWork`); fake timers alone leave the save unsettled.
- Autosave is the default; the header `Speichern` button is the quiet secondary escape hatch and is disabled while clean. A keepalive flush (`flushWithKeepalive`) runs from the frame's `reloadStart` and `beforeunload`, so switching lists does not discard a pending debounce.

### 4. Bulk actions and the styled merge confirm

- Bulk done/open: snapshot the whole `items` array, map the selection to ids over full `items` (not `visibleItems()`), apply `setDoneByIds`, `setDirty`, fast autosave, and show the `bulkDone`/`bulkOpen` undo. The selection may stay checked so the user can re-act.
- Atomic multi-item move: one server route, not a client loop. `moveItemsBetweenLists(db, sourceId, targetId, itemIds, userId, { expectedUpdatedAt })` runs in one `db.transaction`, locks both list rows in id order, rejects the whole request if any id is missing, removes all selected ids, and appends them to the target in source order. Route `POST /lists/:id/move-items` with `{ targetId, itemIds }` keeps the same `If-Match` contract as `/move`. Client `moveItemsRequest()` returns `{ source, target, moved }`; apply `source.items`/`source.updated_at` locally and patch the sidebar row (`syncSidebarState`/`syncSidebarRow`) instead of reloading the frame. Single-item moves keep `POST /lists/:id/move` — the row menu passes one id, so the narrower endpoint stays the contract.
- Non-drag alternatives (WCAG 2.5.7): the row menu's "In Liste verschieben" opens the picker for one item and uses `/move`; the sidebar row's "Elemente hierher kopieren" calls the same `POST /lists/:id/merge` as the drag. The copy-here action is wired from the editor entry (it has `flushNow`/`getCsrfHeaders`), reads the target id from `[data-list-id]`, and confirms both list names before the request.
- Styled merge confirm: `requestConfirmDecision(detail)` returns a promise, or `null` when no `<ConfirmDelete>` is mounted so headless/unit paths fall back to `window.confirm`. Pending confirms accept `title`/`confirmLabel`/`tone`; cancel calls `onCancel` so an awaited decision resolves `false`.
- Mount the fixed dialog **outside** the sticky sidebar (a direct child of the page grid, still inside the render tree). `position: sticky` creates a stacking context; a `fixed` overlay inside it is painted with the sidebar and can sit under the editor content. Playwright only reports "element intercepts pointer events" after a drag, so a delete-only check misses this.

### 5. Session-authenticated target picker

- Do not call `/api/lists` from the session UI: it is bearer-token-only and `/api/*` skips CSRF; adding session auth there would make every API write a cookie-authenticated CSRF surface. Add `GET /lists/targets?filter=&limit=&offset=` on the authenticated `lists` route map, reusing `getListSummaries` (title/description/item-label search + pagination) and returning only `{ id, title, description, count, doneCount, updated_at }`.
- The picker filters out the loaded list and keeps `pickerRequestId`; a slower earlier response must not overwrite a newer search (`if (requestId !== pickerRequestId) return`).
- Debounce typing ~250 ms; show loading immediately, then empty/error (with retry) or the option buttons. The search input is uncontrolled (`defaultValue`) and updated through `on('input')`; a controlled value would fight the re-render.
- The picker and the help sheet are **native modal `<dialog>`s** (`lists-view.tsx`, `targetPickerOverlayStyle`): `showModal()` from the element `ref` (top layer, inert background, focus containment), the element carries the full-viewport overlay + `::backdrop`, and the inner card keeps `targetPickerDialogStyle`. `autoFocus` on the search input replaces the manual first-focus code; `on('cancel')`/`on('close')` route to `closeTargetPicker(true)` so platform Escape and any `dialog.close()` clear the state, and the trigger-focus `queueTask` still runs. Unit tests must call `dialog.close()` rather than dispatch a synthetic Escape keydown; a real `page.keyboard.press('Escape')` lives in `lists-view-controls.test.e2e.ts`.
- Options are real `<button type="button" data-target-option>` elements at least 44px tall. ArrowDown/ArrowUp walk them from the search input (the handler no longer owns Escape).
- Post-open focus: `handle.queueTask(...)` **then** `handle.update()` — calling update first can drain the queue before the task exists. Same ordering after a close that restores focus.
- On close, bump `pickerRequestId` and clear the debounce timer so a late response cannot reopen the dialog. One picker serves bulk copy, bulk move, and single-row move. The controller also clears that debounce and aborts an in-flight search on the component `signal`'s abort (`lists-target-picker.ts:57`), so disposals cannot fire stale search work (`lists-target-picker.test.browser.ts`).
- Label bulk copy/move with the target name and announce success in the live region and the notice row.

### 6. Responsive row menus: floating desktop cluster + touch inline menu

- Keep one kebab visible at every width. On desktop it is absolutely positioned at the row's right edge and reveals the floating action cluster; under `@media (hover: none), (max-width: 900px)` the same kebab stays in flow and opens the inline menu instead.
- Desktop: hide the floating cluster with `display: none` under `@media (hover: none), (max-width: 900px)` so it leaves layout and the tab order. The desktop cluster is positioned at `right: calc(36px + 8px)` so it touches the 36px kebab; a visual gap makes the pointer leave the trigger before reaching the overlay, collapsing the reveal. Reserve a `12.5rem` right gutter for the kebab + five-button cluster, then release it in the same touch/narrow media query. The kebab is 36px on compact pointer layouts and 44px on touch.
- Row: `flex-wrap: wrap`; inline menu: `flexBasis: 100%`, `display: grid`, `gridTemplateColumns: 1fr 1fr`, 44px actions. Edit mode keeps its own save/cancel cluster (`position: static; width: 100%` on `(hover: none), (max-width: 900px)`) with the editor `flexBasis: 100%` so the textarea and metadata fields get the full width. Keep the drag grip on hover-capable devices only (HTML5 drag cannot start from touch).
- An absolutely positioned menu inside the scrolling element list clips near the top/bottom; the inline menu cannot be clipped by the list's `overflow-y: auto`.
- Kebab: `aria-expanded={menuOpen}` and an `aria-label` naming the item; menu `role="group"` with an `aria-label`. The same state drives both surfaces: on desktop hide the inline menu with CSS and reveal the floating cluster via `[data-item-actions-open]`; on touch/narrow render and focus the inline menu. Boolean ARIA serializes to `"true"`/`"false"` in SSR (see `references/remix3-rendering-ui/rendering-ui.md`), so no string ternary is needed.
- Focus target differs by layout: when the menu opens, focus the first floating action on desktop and the first inline button on touch/narrow. The desktop inline menu can remain in the DOM for state but must be `display: none`, so focusing its hidden button is a no-op.
- Focus restoration: `focusItemTrigger(id)` inside `handle.queueTask` prefers `[data-item-menu-button]` only when `window.matchMedia('(hover: none)').matches` **and** it is rendered (`offsetParent !== null`), falls back to `[data-item-id]`, then the add field. Do not use `offsetParent` as a touch proxy: the kebab is also visible on desktop (and in the 800×400 component browser test viewport), and focusing it there drops the row's arrow-key flow. Use `CSS.escape` in interpolated attribute selectors. Use the helper for Escape, move actions, and delete.
- Outside dismissal is a delegated document `pointerdown`; Escape lives in the same document `keydown`; both attach with `handle.signal`. Skip closing when the pointer target is inside `[data-item-menu]`, `[data-item-actions]`, or `[data-item-menu-button]`.
- `queueTask` only drains on an update. A client entry that mutates DOM attributes imperatively (the server sidebar menu) must call `void handle.update()` after queueing, or the task waits forever; entries with no render can use a timer instead (`references/remix3-frame-cliententry/frame-cliententry.md`).
- Server-rendered sidebar rows reuse the inline menu: one always-visible 44px `[data-list-menu-button]` **after** the link (a separate tab stop; keep the link's roving tabindex) and a `[data-list-menu]` second line on a `flex-wrap` row, so the scrolling `<nav>` cannot clip it. Keep closed menus `display: none`, toggle a `data-list-menu-open` attribute in the entry, and mirror it in `aria-expanded` so closed actions leave the tab order. Entry: `app/actions/lists/public/lists-row-actions.tsx`; e2e: `app/actions/lists/lists-sidebar-menu.test.e2e.ts`.
- Sidebar wiring: one delegated `pointerdown` (outside), `keydown` (Escape), and a **capture-phase** `click` (action close) per wiring pass; abort the previous pass on `reloadComplete`. The capture phase is required when another entry (rename) calls `stopPropagation()` in its own document-capture handler.
- Set `draggable="false"` on the trigger, menu, and menu buttons, and guard the row `dragstart` with `target.closest('button, input, textarea, [contenteditable]')`.
- In a phone drawer, scope the "destination chosen" collapse to `a[href]`; collapsing on any click inside the sidebar hides the menu the trigger just opened.

### 7. Help sheet, mobile toolbar fold, double-click editing

- Keep the `?` live-region announcement and open the help sheet as a **native modal `<dialog>`** (`#lists-help-dialog`): `showModal()` from the ref, `autoFocus` on the close button, `aria-labelledby` on the dialog, the inner card keeps `data-help-dialog`/`targetPickerDialogStyle`. Close on platform Escape/`cancel`, `close`, and overlay click; announce the close, then `handle.queueTask(() => trigger.focus())` followed by `void handle.update()`. When the trigger is hidden at phone width, the menu action passes `[data-lists-more-trigger]` as its trigger and the close fallback focuses the same element. Never hand-roll a focus trap or Escape handler for it; browser tests use `dialog.close()` and the real Escape mapping is covered by the `lists-view-controls` e2e.
- The list-level "…" overflow menu is the shared `@remix-run/ui/menu` primitive wrapped by `app/ui/theme/menu` (`menu.Context`/`menu.trigger()` + `MenuList`/`MenuItem`), not a native `<details>`. Reverse view is a `type="checkbox"` item (`aria-checked`) and `clearDone`/`deleteSelected`/`clearAll` pass `disabled`. `clearAll` confirms through the shared `requestConfirmDecision()` dialog (not a two-step menu item): the menu closes after the first selection, so an armed label cannot be seen or reliably clicked before the timer expires. The narrow-only reverse/shuffle/help items use `lists-touch-menu.ts` (`hidden` synced to the 768px media query) rather than `display: none`: the menu's keyboard rotation reads the `hidden` property, so a CSS-hidden item would still be activatable. The trigger replaces its native `title` with the shared `Tooltip`; the folded actions keep a 44px row via `menuTouchActionStyle`.
- Fold the mobile toolbar on `@media (max-width: 768px)`, not `(hover: none)`: `page.setViewportSize({ width: 390 })` does not flip hover media in desktop Chromium/Firefox, so a hover-keyed fold cannot be asserted at phone width. Keep folded menu actions >= 44px and assert `getComputedStyle(help).display` is `none` at 390 and not `none` at 1440.
- Double-click editing: the runtime event map has no `dblclick`; use the row's `on('click')` and native `event.detail === 2`. Guard nested controls with `target.closest('input, button, a, textarea, select')`, or double-clicking the checkbox/kebab toggles it and starts editing. Keep the pencil button and document both affordances in the help sheet.
- Put that handler on the row: a conditional `.filter(Boolean)` mix array on the label broke `on('click')` inference (see `references/remix3-frame-cliententry/frame-cliententry.md` constraint 3 — use the spread conditional instead).
- Done/total badge: keep the text/title/`aria-label` and prepend an `aria-hidden` ring whose `conic-gradient` uses the theme success/border tokens at `done/total * 100%`. It removes the `0/35` ambiguity without a second visible label (`app/ui/lists-layout.tsx`).

### 8. Sidebar search, sort, page size, and result count

- Use **one GET form** for search + sort + size. The selects live inside the search form, so a normal submit serializes `filter`, `sort`, `size`, and the hidden `load`; `ListsSearch` adds a `change` listener that calls `form.requestSubmit()` (the existing debounced input path already does).
- Controller: `sort` in `recent|name|count`; `size` is a preset or any integer 5–100, `all` maps to the query cap (100); the default size stays the session value from `getPageSize`. `getListSummaries` takes `sort` and returns `total` from a COUNT with the same WHERE clause. Order aliases: `LOWER(COALESCE(NULLIF(title, ''), description, ''))` for name, `item_count DESC` for count.
- `appendSidebarParams(params)` appends filter/sort/size to list links and pagination links; `withSidebarState(href)` adds `offset` plus those three to POST actions. POST forms do not inherit the page query, so duplicate/delete redirect preservation needs the helper — controller tests that call the endpoint with a query mask this. Read current values from the frame URL (`currentFilter`/`currentSort`/`currentSize`), not from entry state.
- Result count: `{total} Listen` / `{total} Treffer`, with a `title` stating `N von total sichtbar` when paged.
- Sorting/filtering view state never mutates items; no destructive action may stay armed across mutations because `clearAll` always confirms through the dialog.
- Empty state: `Keine Treffer` + reset when filtered; a 44px `+ Erste Liste erstellen` link to `/lists?new=1` only when unfiltered.

### 9. Nested list snapshots (inserted list copies)

- **The snapshot lives inside `lists.list`, not a new table.** A nested list is one top-level item `{ id, label, kind: 'list', items: ListItem[], updatedAt }` in the existing JSONB array; text items omit `kind`. `label` is the source title, then description, then `Unbenannte Liste (#id)`, clamped to `LIST_ITEM_LABEL_MAX_CHARS`; the container carries no `done`/priority/due/tags. `items` is a recursive copy of the source list array with fresh UUIDs at every level (`cloneItemWithFreshId` in `app/data/lists.ts`); the source row is untouched, so later source edits do not change the snapshot.
- **Insert endpoint:** `POST /lists/:id/insert-list` (`{ sourceId }`, `If-Match` required, `lists.insertList` route-contract exemption `client-fetch`) calls `insertListIntoList(targetId, sourceId, userId, { expectedUpdatedAt })`: lock both rows in id order, scope both by owner, reject `same_list` / `empty_source`, bump the host `updated_at`, and append the snapshot at the end. The picker flushes pending edits first and pins the host list id; copyList/merge/copyItems must use the same recursive fresh-id clone so nested items do not share ids or arrays.
- **One recursive wire schema (ADR-006).** `listItemSchema` in `app/actions/lists/list-input.ts` is a `remix/data-schema` `lazy()` schema typed against `ListItemInput`, with `kind?: 'list'` and `items?: ListItem[]`; the editor PATCH and `PUT /api/lists/:id` share it. `toListItems()` in `app/data/list-json.ts` must recurse and preserve `kind/items` (malformed `items` becomes `[]`, container metadata is dropped, text items ignore stray `items`), and both reader and `assignStableIds` apply `MAX_LIST_NESTING_DEPTH = 5`. `cloneItems()` in `lists-state.ts` deep-copies nested arrays and `undo()` uses it; a shallow clone lets undo snapshots share nested state.
- **Container row vs inner done toggles.** The container is still a normal top-level row (`data-item-id`, selection, reorder, move, delete, undo) but has no done checkbox, no edit action/menu entry, and `startEditing`/`toggleDone`/`setDoneByIds`/`clearDoneItems`/`editItemFields` skip containers. Inner text items render enabled checkboxes with `data-nested-done-item`; `onListChange` checks that dataset before `data-select-item`/`data-done-item`, calling `toggleNestedItemDone(items, id, now)` (depth > 0 only; ignores top-level/container/unknown ids; returns the same reference on no-op; stamps the owning containers' `updatedAt`), then `setDirty()` and fast autosave.
- **Inner DOM cannot reuse row hooks.** Render inner items as native `<ul>/<li>` without `role="listitem"` or `data-item-id`: delegated drag resolves `closest('[role="listitem"]')` and click/keyboard resolves `closest('[data-item-id]')`, so explicit inner roles/ids make the outer row's index resolution target the wrong node. Never put `data-done-item` on an inner checkbox (that branch toggles the outer row by index); metadata inside the snapshot is static spans, not tag-filter buttons, and the container title stays read-only.
- **Nested rows now have their own actions menu.** Every inner row (leaf or nested container) renders `[data-nested-item-menu-button]` / `[data-nested-item-menu]` with distinct selectors so the outer kebab/hover reveal and existing `[data-item-menu-button]` selectors never collide. The shared `ListsItemMenuController` keeps one `openItemMenuId` (ids are fresh UUIDs), but outside-pointer/Escape checks must include `[data-nested-item-menu]` and `[data-nested-item-menu-button]`; `focusNestedTrigger(id)` restores focus to the nested kebab, falling back to the top-level trigger. `onListClick` resolves `[data-nested-row-action]` against the nearest `[data-nested-item]` / `[data-nested-list-item]` (`edit`, `up`, `down`, `delete`).
- **Nested panel layout and row alignment.** Render the `[data-nested-list]` panel as a direct flex child of the host top-level row with `flexBasis: 100%; width: 100%` (`nestedTopLevelBlockStyle`) after the header controls — not inside the `itemMainStyle` column. Inside that column the panel was squeezed between the host row's selection checkbox, marker and kebab, wrapping labels one character per line at 390px. Give nested host rows `nestedListRowStyle`: `alignItems: flex-start`; nudge the direct selection checkbox/grip onto the title line; top-align the desktop absolute kebab and action cluster (`top: theme.space.sm; transform: none`) instead of centering at 50%; and override the desktop `12.5rem` right gutter to `3.5rem`, since the panel starts below the header line while the revealed cluster only floats over the top-right header. The panel is an inset card (`surface.lvl0`, `border.default`, `borderLeft: 3px solid brand.border`, `radius.lg`, `shadow.xs`); sublists use `nestedSubListBlockStyle` (guide line, no second card), and `depth` is threaded through `renderNestedListItems`/`renderNestedComposer` so depth 0 gets the card and dashed composer divider while deeper levels stay borderless.
- **Nested item `...` menu matches the saved-lists sidebar inline menu.** Use one single-column card (`display: grid; gridTemplateColumns: '1fr'; gap: 2px; padding: 2px`, border, `radius.md`, `shadow.xs`), full-width transparent 44px rows with left-aligned icon + label (`edit`, `chevronUp`, `chevronDown`, `trash`), `surface.lvl2` hover, muted/`not-allowed` disabled rows, and a danger-toned `Löschen` hover. Do not use the two-column grid of bordered `button({ tone: 'secondary' })` / `button({ tone: 'dangerOutline' })` items. Pass `depth` so outer list metadata uses tinted chips (`nestedListTypeBadgeStyle` / `nestedListMetaBadgeStyle` / `nestedListDoneBadgeStyle`).
- **Verify nested layout at touch width.** Screenshot the nested row at desktop and in a Playwright context with `hasTouch: true, isMobile: true` at 390px; plain `page.setViewportSize()` leaves `(hover: none)` sizing inactive. This caught the squeezed-panel regression that the desktop pass missed.
- **Recursive nested mutations stay pure and stamped.** `deleteNestedItem`, `moveNestedItem`, `editNestedItemLabel`, and `findNestedItemNeighbors` in `lists-state.ts` walk `depth > 0` only, ignore top-level/container/unknown ids, return the original array on no-op, never mutate the input, and stamp every owning container's `updatedAt`; `editNestedItemLabel` trims the label and ignores containers. Nested containers keep read-only titles and no `Bearbeiten` entry; leaf labels are editable. Nested menus offer `Bearbeiten` (leaf only), `Nach oben` / `Nach unten` (disabled at sibling boundaries), and `Löschen`; delete keeps the standard undo chip and focuses the next/previous sibling or parent trigger.
- **Editable nested names: double-click or menu → inline textarea.** `editingNestedId` / `nestedEditText` are separate from top-level `editingIndex` / `editText`; starting either editor clears the other. Double-clicking `[data-nested-item]` (excluding controls) or choosing `Bearbeiten` opens `[data-nested-edit-input]` with `Speichern` / `Abbrechen`; Escape cancels, Ctrl/Cmd+Enter saves, and save schedules the fast 300ms PATCH. Clear the nested edit state on discard, hydrate, draft/new-list reload, and `reloadStart`.
- **Inline nested composer.** Every nested list block (including empty ones and recursively nested child containers) renders a composer keyed by parent id (`[data-nested-composer]`, `[data-nested-new-item-input]`, `[data-nested-add-item]`). The textarea is uncontrolled: Enter (not Shift+Enter) or `+ Eintrag` calls `addNestedItem(parentId, value)`, which trims, creates a fresh UUID item, and calls `appendNestedItem(items, parentId, item, now)` (depth > 0 containers only; appends to `items`, stamps the parent/ancestors `updatedAt`, returns the original array on no-op). On success clear and re-focus the input and fast-autosave; `focusedNestedComposerRowId` releases the host row's `draggable` on focus (plus a synchronous `pointerdown` release before default caret handling), restored on blur/list reset.
- **Inline editors inside draggable rows must release the drag gesture.** The nested editor lives inside the top-level row, so `draggable` must be false on that ancestor while `editingNestedId` belongs to its children (`findNestedItemLabel([item], editingNestedId)`), not only while top-level `rowEditing` is true. Firefox otherwise refuses caret placement inside the text field. In delegated `onListClick`, skip `view.setFocusedId(rowId)` (and its `handle.update()`) for text-entry controls (`textarea, select, input:not([type="checkbox"]):not([type="radio"])`); that re-render resets the caret/selection in Chromium. E2E guards both the draggable release and real mouse caret positioning.
- **Aggregates remain top-level.** Parent status tabs, sidebar summaries/SQL counts, admin search/preview, and PDF totals treat the nested container as one open top-level item; inner done states update only the nested header's `N erledigt` count. PDF marks the container row status `Liste` and labels it with `(Liste, N Eintrag/Einträge)`. If recursive totals are wanted later, change SQL summaries, client counts, admin/PDF, and tests together.

### Tests

- `app/actions/lists/public/lists-polish.test.browser.tsx` — help focus/Escape/overlay, document undo vs native input undo, chip cleared by the next mutation, double-click row vs nested control, manual save secondary.
- `app/actions/lists/public/lists-autosave.test.browser.tsx` — debounce/coalescing and the deferred-PATCH undo race.
- `app/actions/lists/public/lists-view-controls.test.browser.tsx` — tabs/counts, filter composition, hide-done visible-step reorder, hidden-selection labeling, filtered-empty reset, view-only sort/reverse/shuffle.
- `app/actions/lists/public/lists-more-menu.test.browser.tsx` — overflow menu open/Enter/Escape focus, arrow/typeahead navigation, checkbox reverse, disabled actions, confirmed clear-all, help focus, desktop fold.
- `app/actions/lists/public/lists-item-menu.test.browser.tsx` — outside pointerdown, Escape focus, move/delete focus, filtered move guard.
- `app/actions/lists/public/lists-bulk-actions.test.browser.tsx` — bulk done/open over hidden rows, picker loading/empty/error/arrow/Escape, single-row move route.
- `app/actions/lists/public/lists-row-actions.test.browser.tsx` + `app/actions/lists/lists-sidebar-menu.test.e2e.ts` — server sidebar menu open/close/focus/tab stop and 44px geometry.
- `app/actions/lists/lists-view-controls.test.e2e.ts` — status strip geometry, hide-done count, help fold at 390 vs 1440; `app/actions/lists/lists-row-toolbar.test.e2e.ts` — kebab-only hover, pinned overlay, one toolbar/focus after reorder.
- `app/actions/lists/lists-compact-layout.test.e2e.ts` — geometry at 390/820/1440 (label/composer/status strip/header), cluster-vs-kebab visibility, page overflow, notification bell.
- `app/actions/lists/controller.test.ts` + `app/data/lists.test.ts` — sort/size/targets, atomic move (order, partial rejection, stale If-Match), merge.
- `app/actions/lists/public/lists-nested.test.browser.tsx` + `app/actions/lists/lists-nested.test.e2e.ts` — picker insert, read-only container title, inner done toggle/autosave, nested menu move/delete/edit, inline add composers (top-level and recursive), mouse caret positioning and `draggable` release, undo/focus, reload persistence.
- `app/data/lists.test.ts` + `app/actions/lists/controller.test.ts` + `app/actions/api/lists/controller.test.ts` — recursive read tolerance/depth cap, snapshot fresh ids, ownership/conflict/empty-source guards, nested API round-trip, PDF nested marker.

### Related

- `references/remix3-frame-cliententry/frame-cliententry.md` — why post-close focus is a task, and when a task needs a following update.
- `references/remix3-client-entries/client-entries.md` — the row keyboard model these controls sit on.
- `references/remix3-frame-cliententry/frame-cliententry.md` — mixin inference constraint and the serialized-prop boundary.
- `references/remix3-rendering-ui/rendering-ui.md` — boolean ARIA/`data-*` serialization.
- `references/remix3-css-and-layout/css-and-layout.md` — the trigger-gated hover/focus reveal shared by the desktop cluster and its touch fallback.
- `references/remix3-testing/testing.md` — deferred-response and document-scoped entry tests.
- `remix3 § Server > Security —``/api/*` skips CSRF, so session endpoints stay on the authenticated page route.
- `remix3 § Server` → `references/remix-file-uploads/report-pdf-export.md` — the `/lists` header view export reuses `buildVisibleItems` server-side so the PDF matches the visible rows.

---

## Overlays and Dialogs: Native `<dialog>` and Shell Portal

**Consolidated:** 2026-12-17 from `native-dialog-drawer.md`, `shell-overlay-portal.md`.

**Source:** extracted 2026-11-09 from the nav-drawer migration (`app/ui/main-nav.tsx` → `app/ui/layout/nav-toggle.browser.tsx`); re-checked 2026-11-26. This reference now covers only surfaces that need the platform top layer (nav drawer, lists help/target picker). The shell confirmation modal moved to `@remix-run/ui/dialog` and is owned by `remix3 § Data > Forms & Mutations` → `references/remix-forms/forms.md`.

**Context:** Replacing a hand-rolled drawer or modal — `is-open` state, Escape/backdrop listeners, `previousFocus` bookkeeping — with a native `<dialog>` opened by `showModal()`. The platform owns the top layer, background inertness, Escape (`cancel`), focus containment, and focus restore; the app keeps only the page scroll lock and the trigger's `aria-expanded`. Do not use this for confirmations that must share the vendor overlay/focus stack — use `@remix-run/ui/dialog` there.

### Problem

A naive migration keeps the old state machine and assumes the platform close is synchronous:

- The entry still mirrors `is-open` on the element and keeps a `previousFocus` variable even though `<dialog>` owns the open state and focus containment.
- `dialog.close()` fires `close` on a **later task**, so a click handler that only cleans up from the `close` event leaves `aria-expanded` and the page scroll lock stale until that task runs.
- `cancel` (Escape) fires **before** the platform closes; `close` fires after.
- Synthetic `keydown`/`cancel` events in browser tests do not run the dialog's default close action.
- Native focus restore targets the element focused before `showModal()`; a re-render can replace that trigger, dropping focus to `<body>` (WCAG 2.4.3).
- A re-render can replace the **open** dialog with a closed one; the old modal is gone and cannot emit `close`, so a scroll lock released only from the event leaks.
- An open top-layer dialog hidden by a breakpoint's `display: none` leaves the page inert with no visible way to close it.
- A modal retained for an exit animation is disconnected before `close()`, so the platform's focus restore no longer runs.

The result is a migration that removes the hand-rolled trap but adds stale state and flaky tests.

### Solution

#### Drawer: keep only what the platform does not provide

Working seam: `app/ui/layout/nav-toggle.browser.tsx` (rendered by `app/ui/main-nav.tsx`). The entry adds the page scroll lock and `aria-expanded`; everything else is native. Listeners are delegated by id so a re-render replacing either node needs no rebinding, and `handle.signal` removes them.

```ts
export const NavToggle = clientEntry(
  import.meta.url + '#NavToggle',
  function NavToggleEntry(handle: Handle) {
    let unlockScroll: (() => void) | null = null

    function getDrawer(): HTMLDialogElement | null {
      let drawer = document.getElementById('nav-drawer')
      return drawer instanceof HTMLDialogElement ? drawer : null
    }

    function setExpanded(isOpen: boolean) {
      document.getElementById('nav-toggle')?.setAttribute('aria-expanded', String(isOpen))
    }

    function open() {
      let drawer = getDrawer()
      if (!drawer || drawer.open) return
      drawer.showModal()
      setExpanded(true)
      unlockScroll = lockScroll()
      document.getElementById('nav-close')?.focus()
    }

    function cleanup() {
      setExpanded(false)
      unlockScroll?.()
      unlockScroll = null
      // Focus the live node: native restore targets the pre-showModal trigger,
      // which a re-render may replace.
      document.getElementById('nav-toggle')?.focus()
    }

    function close() {
      let drawer = getDrawer()
      if (!drawer?.open) return
      drawer.close()
      // The platform queues `close`; clean up now so a close click unlocks
      // immediately. The dialog-event listener repeats this idempotently.
      cleanup()
    }

    function onDialogEvent(event: Event) {
      if (event.target instanceof Element && event.target.id === 'nav-drawer') cleanup()
    }

    if (typeof document !== 'undefined') {
      document.addEventListener(
        'click',
        (event) => {
          let target = event.target
          if (!(target instanceof Element)) return
          if (target.closest('#nav-toggle')) {
            let drawer = getDrawer()
            if (drawer) drawer.open ? close() : open()
          } else if (target.closest('#nav-drawer')) {
            // Backdrop, close button, and destination links all dismiss.
            close()
          }
        },
        { signal: handle.signal },
      )
      // Neither `cancel` (Escape) nor `close` bubbles, so both are observed in
      // the capture phase. `cancel` runs before the platform closes, so the
      // trigger and scroll lock do not lag; never preventDefault.
      for (let type of ['cancel', 'close'] as const) {
        document.addEventListener(type, onDialogEvent, {
          signal: handle.signal,
          capture: true,
        })
      }
    }

    return () => {
      if (typeof document === 'undefined') return null
      let drawer = getDrawer()
      let btn = document.getElementById('nav-toggle')
      // A re-render can replace the open dialog with a closed one; the old
      // modal cannot emit `close`, so release the lock here.
      if (unlockScroll && !drawer?.open) cleanup()
      if (!drawer || !btn) return null
      if (btn.getAttribute('data-nav-toggle-ready') !== 'true') {
        btn.setAttribute('data-nav-toggle-ready', 'true')
      }
      return null
    }
  },
)
```

Rules:

- **Do not `preventDefault()` on `cancel`** unless you need to veto dismissal. Use it only to release scroll lock/ARIA before the platform closes.
- **Do not rely on the `close` event for immediate state.** Call the same idempotent cleanup from your own `close()` path; the event listener repeats it.
- **Observe `cancel` and `close` in the capture phase** — neither bubbles.
- **Guard the re-render path**: release the scroll lock when the open dialog was replaced by a closed one (`unlockScroll && !drawer?.open`), or the page cannot scroll again until reload.
- **Focus the live trigger in cleanup**, not a captured `previousFocus` node.
- **Mark hydration readiness** with a `data-*-ready` attribute on the trigger; a click before listeners attach is a no-op, and e2e can wait for the marker.

#### Keep an open modal visible at hide breakpoints

An open top-layer dialog hidden by `display: none` leaves the page inert with no visible way to close it:

```css
dialog[open] { display: flex; }
@media (min-width: 901px) {
  dialog { display: none !important; }
  dialog[open] { display: flex !important; }
}
```

Or close it from a `matchMedia` change listener.

#### Test recipe

Working test: `app/ui/layout/nav-toggle.test.browser.tsx`. The shell confirmation dialog's test recipe lives with its vendor-dialog implementation in `references/remix-forms/forms.md`.

- Assert `dialog.open` **and** `dialog.matches(':modal')` — `open` alone does not prove the top layer.
- Use `dialog.close()` for the platform-initiated path in browser/unit tests; synthetic `keydown` or `dispatchEvent(new Event('cancel'))` does not run the default close.
- Use a real `page.keyboard.press('Escape')` in an e2e test for the platform Escape mapping.
- Poll observable state after a platform close; do not assume the queued `close` event lands in one macrotask (it flakes under load):

```ts
async function waitForUnlock() {
  for (let i = 0; i < 200; i++) {
    if (getComputedStyle(document.documentElement).overflow !== 'hidden') return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('scroll lock did not release')
}
```

- Cover the replaced-trigger case: replace the toggle while open, close, and assert focus lands on the live trigger.
- Cover the replaced-dialog case: replace the open `<dialog>` with a closed one, re-render, and assert the scroll lock released.
- If the scroll lock refcounts on a document-keyed `WeakMap` (`app/utils/scroll-lock.ts`), close through the entry in `afterEach` before removing the fixture; a stale count corrupts the next test's lock.
- The app lock uses a per-document adopted `@layer rmx { :root { overflow: hidden !important } }` stylesheet, matching the vendor dialog since #12260. Assert `getComputedStyle(document.documentElement).overflow`, never inline `style.overflow`: a reload can replace `<html>` attributes and the adopted sheet survives. A DOM-less fixture must re-read `document.adoptedStyleSheets` after lock/unlock because assignment replaces the array; documents without `adoptedStyleSheets` fall back to inline styles.

### When to Use

- Replacing a hand-rolled drawer/menu/modal with `<dialog>` + `showModal()`.
- Escape or backdrop dismissal suddenly needs manual code after the migration.
- `aria-expanded`, scroll lock, or focus restore lags or leaks after close.
- A re-render replaces the trigger or the open dialog and focus/scroll state breaks.
- Browser tests around close/focus/scroll lock pass locally but flake in the full suite.

---

### Shell overlay portal + imperative bridge host

**Extracted:** 2026-11-24
**Context:** Browser-only transient layers in a Remix 3 app whose pages scroll inside `app/ui/layout.tsx`'s `[data-page-scroller]` and swap through frames. Use when an imperative helper must reach a component-owned host and the UI must escape clipping, stacking, or a containing block.

#### Problem

- A `position: fixed` overlay is trapped when an ancestor has `transform`, `filter`, or `backdrop-filter`. The sticky header's `backdrop-filter` was the nav-drawer regression (`app/actions/home/home-nav-responsive.test.e2e.ts`).
- The app's real scroll container is `app/ui/layout.tsx`'s `[data-page-scroller]` (`overflowY: auto`); content inside it is clipped and scrolls with the page.
- Frame swaps replace their own DOM; an overlay hosted inside a frame disappears on navigation.
- Independent client entries (grid + types panel) need one stack and one owner; appending a per-feature root to `document.body` duplicates roots and ordering.
- Imperative callers (`showToast`, `requestConfirm`) are plain modules, not components, so they cannot render a host.

#### Solution

##### 1. One destination in the shell

`app/ui/document.tsx` renders the destination after the shell and outside every frame:

```tsx
{children}
<div id={APP_OVERLAY_ROOT_ID} />
```

After the shell keeps overlay content last in DOM/tab order and outside the named `app-header` / `app-sidebar` / `admin-lists-content` view-transition regions. The browser entry script lives in `<head>` (guide 04), so it is not a sibling after this root. Do not hide the element; it stays empty until a portal uses it.

##### 2. SSR-safe portal wrapper

`app/ui/overlay-root.tsx` owns the id and the wrapper:

```tsx
export const APP_OVERLAY_ROOT_ID = 'app-overlay-root'

export function getAppOverlayRoot(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return document.getElementById(APP_OVERLAY_ROOT_ID)
}

export function OverlayPortal(handle: Handle<{ children?: RemixNode }>) {
  return () => {
    let container = getAppOverlayRoot()
    let children = handle.props.children
    return container
      ? <Portal container={container}>{children}</Portal>
      : <Portal>{children}</Portal> // body fallback for isolated/test docs
  }
}
```

`Portal` is client-entry-only. It renders nothing during SSR, stays absent without a client-entry ancestor, requires a same-document `HTMLElement`, and changing `container` remounts the children. The fallback to `document.body` is `Portal`'s default and keeps tests and documents without the shell working.

##### 3. Imperative caller → document CustomEvent

Keep the public helper tiny and SSR-safe:

```ts
export const TOAST_EVENT = 'app:toast-request'

export function showToast(message: string, tone: ToastTone = 'error') {
  if (typeof document === 'undefined') return
  document.dispatchEvent(
    new CustomEvent<ToastRequest>(TOAST_EVENT, { detail: { message, tone } }),
  )
}
```

`requestConfirm` / `requestConfirmDecision` in `app/ui/confirm-delete.browser.tsx` are the precedent (`app:confirm-request`; cancelable event, `defaultPrevented` tells the caller whether a host took over). For awaiting variants return `null` when no host is mounted so headless paths can fall back.

##### 4. One shell host owns state and lifetime

Mount one `clientEntry` in `Document` next to `FlashAnnouncer` (`app/ui/toast-host.browser.tsx`), not per page or per frame. Subscribe in a `ref` on a hidden marker and set the ready attribute only after the listener is attached:

```tsx
<div
  data-toast-host=""
  mix={[
    css({ display: 'none' }),
    ref((element, signal) => {
      document.addEventListener(TOAST_EVENT, onToast, { signal })
      element.setAttribute('data-toast-host-ready', 'true')
    }),
  ]}
/>
```

The ref signal removes the listener on host disposal; `handle.signal` clears timers and `requestAnimationFrame` handles. `handle.queueTask` + `handle.signal` remains the default for ordinary document listeners; the hidden-marker ref variant is for a host that also needs a hydration-ready marker (same pattern as `app/actions/lists/public/lists-row-actions.tsx`).

Render the portal only when there is content:

```tsx
{toasts.length > 0 ? (
  <OverlayPortal>
    <div id="__toast-root">…</div>
  </OverlayPortal>
) : null}
```

That keeps `#app-overlay-root` empty on load and removes the viewport with the last item.

##### 5. Tests

- **Browser:** mount the host with `render()`, create `#app-overlay-root` **before** rendering, call the imperative API inside `act`, and assert the destination/parent, tone/role split, and fake-timer removal. Add a fallback test with no root (content lands in `body`).
- **Fake timers:** install before `showToast`; wrap `timers.advance()` in `act` so component updates flush before DOM assertions.
- **Theme tones:** browser-test documents do not run the shell's `Theme`; set `--rmx-*` variables on `document.documentElement` before asserting computed colours (same as `app/actions/lists/public/lists-editor-layout.test.browser.tsx`).
- **E2E:** hidden ready markers are not “visible”; wait with `state: 'attached'`, then dispatch the bridge event and assert the viewport's parent is `#app-overlay-root`.
- **E2E (frame survival):** `app/ui/toast-frame-survival.test.e2e.ts` seeds the appointment weeks, waits for `[data-toast-host-ready]` with `state: 'attached'`, dispatches the bridge event, then clicks the next-week frame link. It counts `page.on('load')` and sets a `window` probe, proving the toast in `#app-overlay-root` survives a same-document frame swap rather than a document reload. Keep the click/date assertion inside the 3500 ms display window; do not extend production timings for the test.
- **Server mocks:** if a module imported by a server test can call the imperative API, a fake `document` must implement `dispatchEvent()`. A mock built for an older imperative DOM (`getElementById` / `createElement` / `body.appendChild`) throws `document.dispatchEvent is not a function`; `{ dispatchEvent: () => true }` models “no host mounted”. Same failure mode as the `requestConfirm` stub in `remix3 § Data` → `references/remix-forms/forms.md`.

#### Use / avoid

Use for browser-only transient layers that must escape clipping/stacking, survive frame swaps, or share one stack across independent client entries.

Do **not** use for:

- Modal or focus-contained UI — native `<dialog>` + `showModal()` owns the top layer, inertness, Escape, focus containment, and focus restore. `@remix-run/ui/dialog` has its own portal and focus stack; the shell-mounted `ConfirmDelete` uses that instead of `OverlayPortal`.
- Menus/popovers — `@remix-run/ui/menu` owns its own `menu.Portal` and focus boundaries; use `MenuList`, not `OverlayPortal`.
- SSR-visible / no-JS content, streamed frame HTML, or form controls that must submit with a form (form ownership follows the destination DOM).

`Portal` changes placement only; it adds no z-index, inertness, focus management, or event isolation.

#### Gotchas

- Destination DOM decides event bubbling, form ownership, tab order, and inherited styles. Document-level delegation still works; an ancestor-scoped `closest()`/`querySelector()` from the source tree does not see portal content.
- A `position: fixed` child inside a transformed/`backdrop-filter` ancestor is positioned against that ancestor. The shell/body has neither, which is why the overlay root works.
- Resolve the container on each render; creating the root after the host renders leaves the host on the body fallback.
- Frame HTML patches exclude portal marker ranges (`excludePortalRanges`), so a frame update does not clobber them; a frame navigation that unmounts the client entry still disposes the portal.
- No host mounted → the event is dropped. Document that the imperative helper is a no-op in SSR/isolated tests.
- Vendor `menu.Portal`/`dialog.Portal` rely on the shell content wrapper's `isolation: isolate` (`app/ui/document.tsx`, `[data-app-content]`) so their small `--rmx-layer-order` z-index paints above the app's layers. `OverlayPortal` targets `#app-overlay-root`, which sits after that wrapper in `<body>`; keep both destinations outside the app's stacking context.
- Do not append a new per-feature root to `document.body`; extend this one.

#### App seams

- `app/ui/overlay-root.tsx` — id, root resolver, `OverlayPortal`
- `app/ui/document.tsx` — destination + `ToastHost` mount
- `app/ui/toast.ts` / `app/ui/toast-host.browser.tsx` — event bridge + shell host
- `app/ui/confirm-delete.browser.tsx` — shell-mounted `ConfirmDelete` using `@remix-run/ui/dialog` + `requestConfirm` CustomEvent (not `OverlayPortal`)
- `app/ui/overlay-root.test.browser.tsx`, `app/ui/overlay-root.test.e2e.ts`
- `app/ui/toast.test.browser.tsx`, `app/ui/toast-host.test.e2e.ts`, `app/ui/toast-frame-survival.test.e2e.ts`
- `app/ui/appointment-grid-lib.test.ts` — partial document mock updated to `dispatchEvent`

#### Related

- `remix3 § Data` → `references/remix-forms/forms.md` — the same event bridge and fake-document gotcha for `requestConfirm`
- `remix3 § UI` → `references/remix3-client-entries/client-entries.md` — top-layer alternative
- `remix3 § UI` → `references/remix3-frame-cliententry/frame-cliententry.md` — shell-owned persistent live region
- `remix3 § UI` → `references/remix3-rendering-ui/rendering-ui.md` — why the app keeps its own toast renderer

---

## Streaming Chat Rendering

Consolidated from: `stream-controller-extraction.md`, `streamed-chat-markdown-finalize.md`, `streaming-chat-tool-results.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Extracting a Stream/Turn State Machine into a Delegate Controller

**Source:** session 2026-10-16 (support-agent / customer-chat / agent-events refactor)  
**Context:** `app/assets/streams/public/*.tsx` clientEntries of 449–983 lines mixed

fetch orchestration, retry state machines, thread adoption, and SSE event routing
with DOM rendering. Extracted into sibling `*-controller.ts` factories with a
formal delegate interface; a scoped review then reconciled three shared-shape
contract violations (see step 3). Verified by tsc + oxlint + 1745 server +
122 browser + 54 e2e tests (2 pre-existing skips).

#### Problem

the Client Entry Authoring section's five buckets (styles / pure state / network api /
cohesive DOM subsystem / view) don't have a home for the **turn lifecycle** —
run/thread adoption anchors, `lastSubmission` retry, reconnect probes, suspend
gates, the `?new=1` fresh-marker rules, SSE event→UI routing. That logic is what
only browser tests could reach, and what regresses silently.

#### Solution

1. One sibling `create<Name>Controller(delegate, options)` factory in the same
   `public/` dir. It is bundled because the entry imports it, and node-testable
   because it imports no DOM-dependent module itself.
2. A `interface <Name>UiDelegate` for **render-only** calls; DOM reads the
   controller needs are delegate methods (`getThreadIdFromDom`, `hasQuestionGate`)
   or trivial `getElementById` inside the controller. Focus/scroll/UI-reset stay
   in the delegate. Closures the entry needs for listeners come out as controller
   guards (`frameFormBusy()`), not shared state.
3. Preserving behavior is the whole risk: copy conditionals verbatim per call
   site — e.g. `preventDefault()` after the GET-form/busy guards but before the
   async work; `pendingQuestion` must be set BEFORE the gate's early `return`
   when the server-rendered card already exists; the `complete` handler must
   clear `lastSubmission` so `retry()` after completion is a no-op.
   Mechanical moves are verbatim; **shared-shaped logic is not**. Once two+
   controllers share a shape, hold each copy to the sibling's invariants during
   the review pass — moving a block verbatim preserves its caller's bugs. All
   three of these shipped in the 2026-10-16 extraction and were caught by the
   scoped review, not by the test suites:

   - A constructor option (`signal`) destructured but never consumed silently
     voided the documented "a stream cannot outlive the component" contract
     while the sibling controller did wire it. Check: every option a controller
     accepts is exercised, or the option is removed.
   - An "active stream" marker (`abortController`) was set on start but only
     cleared on some exit paths, so the reconnect race guard
     (`if (abortController) return`) permanently disabled the probe after the
     first completed command. Check: in-flight markers clear in a `finally`,
     so error/abort/early-return paths all reconcile them.
   - An unguarded `JSON.parse` on a network body threw `SyntaxError` out of a
     helper whose contract is a discriminated `{ ok, message }`. Check: a
     shared transport's parse helper degrades to the fallback message; network
     bodies are untrusted input.

   Post-extraction verification additions: diff each controller's options and
   exit paths against its sibling; give every `void`-started promise a
   settle-tick test; and review with the question "which contract does the
   sibling keep that this copy doesn't".
4. Node tests (`<name>-controller.test.ts`): stub `globalThis.fetch`, drive
   `handleEvent`/gates with a recording delegate, and assert **exact delegate
   call sequences** — they encode the event mapping. Delegate stubs may return
   `'dom-thread'` etc.; `window.location` reads throw in node and are already
   try/caught by the controller.
5. Identical POST-SSE fetch/error-extraction blocks across ≥2 entries go to a
   shared `sse-post.ts` (`fetchSseStream`, `describeSseFailure`, `isAbortError`);
   entries with a distinct 200-non-SSE contract keep their own fetch.

##### Test mechanics that bit

- `remix test` path filtering needs full file paths; a directory produces
  `Directory import '...' is not supported`.
- A fetch stub restored in `finally` **before** the fire-and-forget
  `void startStream()` retry runs sends the retry to the real network; restore
  the stub only after the post-retry assertions.
- `await retry()` returns immediately — fire-and-forget methods need a settle
  tick (`setTimeout ~20ms`) before asserting effects.
- Testing a race guard that needs a stream to be genuinely in flight: stub
  fetch to return a `ReadableStream` whose controller you keep, run the
  `void`-started stream, probe the guard, then close the stream so the pending
  `reader.read()` settles and the test can end.
- Controller factories whose guard paths depend on a frame/env check (e.g. the
  gate-render path early-returns when `getPipelineFrame()` is null) need the
  stub to return a dummy object — parameterize the test helper instead of
  asserting a vacuously-empty recording.
- A fetch stub for aborted-path controller tests must **honor the passed
  `init.signal` like a real fetch**: reject with `{ name: 'AbortError' }`
  when the signal aborts, and check `signal.aborted` *first* for a
  pre-aborted signal (`addEventListener` on an already-aborted signal never
  fires). Build the error via a factory that **returns** it —
  `reject(thrower())` where `thrower` throws crashes the worker as an
  uncaught dispatch error instead of rejecting the promise.
- Node-type controller tests have no DOM: `new FormData(form)` throws
  `FormData constructor: Argument 1 could not be converted` even for a plain
  object standing in for a form. Stub `globalThis.FormData` with a minimal
  `class { set(_n, _v) {} }` when only the constructor runs (aborted paths);
  restore it in `finally`.

#### Related

- Client Entry Authoring (above) — the styles/state/api/drag/view buckets this
  extends; run styles/view extraction FIRST so the controller moves into a
  readable file
- `remix3-testing` — browser-side clientEntry test harnesses (the controller
  tests are *server*-type; the component keeps its browser tests unchanged)
- `typescript-gotchas` — `exactOptionalPropertyTypes`: copied optional props
  need explicit `| undefined` (TS2379); normalizing an optional signal for
  `fetch` needs `?? null`, not `?? undefined` (`RequestInit.signal` accepts
  `AbortSignal | null` — TS2769)

### Finalize-on-Complete Markdown for Streamed Chat Text

**Source:** `streamed-chat-markdown-finalize`  
**Extracted:** 2026-09-17  
**Context:** A client-side SSE/streaming chat (LLM agent replies, tool results) where assistant text arrives as text-delta events and the bubble is updated imperatively via `textContent`.

#### Problem

Rendering markdown on every text delta re-parses and rebuilds the bubble's DOM per token: flicker, wasted work, scroll jank. The tempting alternative — stream plain text, then set `innerHTML` once — is an XSS hole when model output is treated as HTML. A third trap: a tool-result card or approval gate can be the "last element" when the final text arrives, so formatting the wrong node wipes the card.

#### Solution

Stream the reply as plain `textContent` and render markdown **once**, in the terminal `complete` handler, into the correct bubble.

1. **Tag the text bubble** so it can be found later and never confused with a tool-result card or gate:

```ts
function appendAgentMessage(text?: string): HTMLElement {
  let bubble = document.createElement('div')
  if (text) {
    bubble.textContent = text
    bubble.dataset.kind = 'text' // tag the streaming text bubble
  }
  return bubble
}

function updateLastAgentMessage(text: string) {
  if (currentAgentMessageEl) {
    currentAgentMessageEl.textContent = text
    if (!currentAgentMessageEl.dataset.kind) currentAgentMessageEl.dataset.kind = 'text'
  }
}
```

2. **Finalize only a tagged text bubble** on the terminal event:

```ts
function finalizeAgentMessage() {
  let el = currentAgentMessageEl
  if (el && el.dataset.kind === 'text') {
    let text = el.textContent || ''
    el.textContent = ''
    el.dataset.kind = 'markdown'
    el.appendChild(renderMarkdownToDom(text))
  }
}
```

3. **Build the DOM without `innerHTML`** — every token is a `createTextNode`/`textContent` assignment, and links are restricted to `http(s)` so a model can never emit a `javascript:`/`data:` href:

```ts
function renderMarkdownToDom(text: string): DocumentFragment {
  // parse text into blocks (paragraph / heading / list / code / hr) and inline
  // tokens (text / bold / italic / code / link), then for each:
  //   - text -> document.createTextNode(t.text)
  //   - bold -> <strong> with children rendered recursively
  //   - link -> <a href=t.href target="_blank" rel="noreferrer noopener">
  //             href set via the property, never a string attribute
}
```

Parsing runs once per reply (not per token), and the block/inline tokenizer is a pure function you can unit-test without a DOM.

### Streaming Chat Tool Results: Display Policy and No-Text Turn Fallback

**Source:** session 2026-11-03 (adopted chatlog thread continued in `/admin/support-agent`)  
**Context:** An SSE agent chat emits `tool-result` frames while assistant text arrives as

`message` frames. The server transcript (`memory.recall` → `messageContentToText`) keeps only
`type: 'text'` parts.

#### Problem

A tool-heavy turn can end with no assistant text (step budget, tool-only generation). The
live client is then the only place the result exists, and a naive renderer exposes machine
payloads:

- `JSON.stringify(result)` fallback prints raw weather/date/tool-search JSON;
  `String(nestedObject)` prints `[object Object]`.
- Every result creates a card, including internal `search_tools`/`load_tool` plumbing and
  `{ success: true }` acknowledgements.
- Setting `currentAgentMessageEl = card` lets the next text delta (or final markdown)
  overwrite the last card; conversely a trailing empty bubble can sit under a card.
- Repeated empty results (probing several dates/resources) produce a wall of identical
  "no results" cards.
- A client-only fallback disappears on the panel reload because the server transcript has no
  text for that turn.

#### Solution

##### 1. Classify the result before touching the DOM (pure, testable)

Pass `toolName` from the SSE frame — the result alone cannot identify plumbing. A pure
descriptor keeps the policy testable in the server suite and the DOM code dumb:

```ts
type View =
  | { kind: 'skip' }
  | { kind: 'empty'; text: string }
  | { kind: 'table'; columns: string[]; rows: Record<string, unknown>[] }
  | { kind: 'detail'; entries: { label: string; value: string }[] }
  | { kind: 'note'; text: string }
  | { kind: 'pdf'; filename: string; data: string }

function describe(toolName: string | undefined, result: unknown): View {
  if (toolName === 'search_tools' || toolName === 'load_tool') return { kind: 'skip' }
  if (!isRecord(result) || Object.keys(result).length === 0) return { kind: 'skip' }
  if (Object.keys(result).length === 1 && 'success' in result) return { kind: 'skip' }
  // pdf / weather / datetime / collection / found-entity ...
  return { kind: 'skip' } // unknown shapes are the agent's text job
}
```

Rules that matter:

- `search_tools`/`load_tool` payloads are model context, never transcript content.
- Unknown shapes are skipped, never stringified.
- Nested detail values (`rules`, `config`) are `JSON.stringify`, never `String()`.
- Collections cap rendered rows (~20); an empty collection renders one clear empty state.
- Consecutive empty results within one turn collapse into one card (check
  `lastEmptyCard?.isConnected`, reset on text/user message).

##### 2. DOM ordering: the card is content, not the text target

```ts
function renderToolResult(result: Record<string, unknown>, toolName?: string) {
  let view = describe(toolName, result)
  if (view.kind === 'skip') return
  if (view.kind === 'empty' && lastEmptyCard?.isConnected) return

  finalizeAgentMessage() // markdown the text segment above the card
  removeEmptyAgentBubble() // no blank bubble under the card
  let card = createCard(view)
  chat.appendChild(card)
  lastEmptyCard = view.kind === 'empty' ? card : null

  // Continue the turn in a fresh bubble BELOW the card. Never assign the card
  // to currentAgentMessageEl: the next text delta would overwrite it.
  currentAgentMessageEl = appendAgentMessage()
}
```

`appendAgentMessage()` should itself drop a trailing empty placeholder (the same helper used
before rendering a gate card), so a question/approval mount is not removed by the next
`append` call.

##### 3. Guarantee a readable end to the turn

```ts
// controller, on `complete`
let fallback = !didNavigate && !streamingText.trim() ? EMPTY_TURN_FALLBACK : undefined
ui.finalizeAgentMessage(fallback)
ui.clearAgentMessageEl()

if (!didNavigate && !fallback) {
  reloadPanel() // server transcript has text; safe to replace the live DOM
}
```

Skipping the reload when the fallback is shown is essential: the persisted transcript has no
text for that turn, so a reload would erase the only visible answer. The delegate's
`finalizeAgentMessage(fallbackText?)` fills an empty bubble with the fallback or removes the
empty placeholder when no fallback is needed.

##### 4. Give tool-discovery turns enough steps

`search_tools` plus several data calls can consume the shared `maxSteps` before the model
writes text. Make it a per-surface config and use a larger budget for the tool-discovery
surface (16 vs. 10 here) — see `app/utils/agent-chat.ts` `createAgentChat({ maxSteps })`.

##### 5. Debugging: live cards vs. stored transcript

When a user reports "raw JSON in the chat", first decide which surface it came from:

- Live-only cards are built from SSE `tool-result` frames; they never enter
  `mastra_messages`.
- Inspect the stored message's `content.parts`: only `type: 'text'` is visible to the
  transcript (`message-handling.md`). A textless assistant message is a tool-only turn and
  disappears from the server-rendered history.
- That mismatch is the signal to fix the display policy/fallback, not the memory layer.

#### Related

- Streaming Chat Rendering (below) — finalize-on-complete markdown mechanics;
  this reference extends its "card can be the last element" warning.
- `mastra-deltas` → `mastra-deltas/references/mastra-agent/sse-streaming.md` — `tool-result` event
  forwarding and the client/server event contract.
- `mastra-deltas` → `mastra-deltas/references/mastra-agent/message-handling.md` — `content.parts`
  normalization and the text-only transcript.

### When to Use

- A `clientEntry`/`.browser.tsx` holds a fetch/SSE **turn state machine** the
- You need the state machine (not the DOM) unit-testable in the server suite.
- An SSE/streaming chat updates an assistant bubble via `textContent` deltas and you want bold/lists/code/links in the final reply.
- You need markdown formatting without an `innerHTML` XSS risk.
- A tool-result card or approval gate can be the last element when the final text arrives, so the formatter must target the right node.
- For the tool-result display policy itself (skip plumbing, no raw JSON, empty-card coalescing) and the no-text fallback, see the Streaming Chat Rendering section above.
- A chat shows raw JSON, `[object Object]`, internal tool-search payloads, or a wall of
- A turn ends with tool cards and no assistant answer, or text after a tool result is
- You are adding a new tool to an agent chat and the generic renderer has no branch for its
- A client-side fallback vanishes after a frame/panel reload.
