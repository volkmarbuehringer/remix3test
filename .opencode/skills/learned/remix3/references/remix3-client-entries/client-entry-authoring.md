# Client Entry Authoring

Consolidated from: `client-entry-decomposition.md`, `client-entry-factory-extraction.md`, `component-owned-dom-conversion.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Decomposing a Large Remix 3 clientEntry

**Source:** `remix3-client-entry-decomposition`  
**Extracted:** 2026-09-29  
**Context:** `app/actions/lists/public/lists-client.tsx` reached 3,523 lines — one closure, ~95 nested functions, a ~1,100-line JSX return. Split into `lists-styles.ts`, `lists-state.ts`, `lists-api.ts`, `lists-drag.ts`, and `lists-view.tsx` (client 3,523 → 1,321) with zero behavior change, verified by typecheck + 148 unit + 22 e2e tests.

### Problem

A single `clientEntry` closure holds state, DOM wiring, network calls, styles, and JSX together:

- No logic is unit-testable; only browser e2e can reach it.
- Every edit risks the whole feature.
- Styles and helpers drown the state machine.

### Solution

Extract in this order, keeping the tree green after each step:

1. **Styles → `*-styles.ts`.** Module-level `export const xStyle = css({…})` (plus style-only functions like badge helpers). `css()` is pure, so this is behavior-neutral and pure line reduction.
2. **Pure state → `*-state.ts`.** Types plus operations returning new arrays — `sortItems`, `toggleDoneAt`, `clearDoneItems`, `removeItemsByIds`, `editItemFields`, `itemsFingerprint`, `filterItems` — with a unit test. Closure methods collapse to one-liners (`items = toggleDoneAt(items, index, Date.now())`).
3. **Network → `*-api.ts`.** One function per endpoint returning a discriminated outcome (`{ status: 'ok' | 'conflict' | 'not_found' | 'bad_request' | 'error'; network: boolean }`). Carry a `network` flag so the exact user-facing error strings (`… (Netzwerkfehler)`) survive; the closure only maps outcomes to state.
4. **Cohesive DOM subsystem → `*-drag.ts`.** A `createX(ctx)` factory that owns its transient state and listeners and reaches app state through a small context of getters + effect callbacks (`commitReorder`, `setLoadError`, `showConflict`, `reloadFrame`, `update`) + `signal`. Guard `if (typeof document !== 'undefined')` before listeners — the factory body runs during SSR too.
5. **Render → `*-view.tsx`.** `export function renderX(view: XView)` plus the `XView` type. The closure keeps one `buildView()`, and ends with `return () => renderX(buildView())`.

### The view-model rule (the part that bites)

- You **cannot** keep reads via destructuring and writes via assignment. `let { title } = view` copies a primitive; `title = e.currentTarget.value` then writes the local, not the closure. Convert **every** inline mutation to a setter callback that performs the original write:
  `on('input', (e) => view.setTitle(e.currentTarget.value))` where `setTitle = (v) => { title = v; setDirty(); handle.update() }`.
- Ref callbacks that wrote closure vars (`ref((el) => { titleInputRef = el })`) become hooks: `ref((el) => view.onTitleInputRef(el))`.
- A helper that needs a ref for DOM work stays in the closure as one callback: `clearListFilter()` clears `listFilter` *and* `filterInputRef.value`. Don't split it across the boundary.
- State read-only in the view (e.g. `loadingList`) can be checked as `view.loadingList` in the early returns.

### Safety rules for the mechanical move

- **Never extract a block by line offset after any prior edit.** Line numbers shift; an offset slice deletes the wrong lines. Anchor on unique content instead: read the file, `indexOf` a start and end marker, `slice` that string, and use it as the `old_string`. (This session corrupted a 2.8k-line file exactly this way and required `git checkout` + redoing the work.)
- **Re-read after every write.** A `git checkout` or `oxfmt --write` invalidates read tracking; the edit tool then refuses with `file changed since it was read`.
- **A ~25k-char single `edit` may be rejected.** Compute the whole new file from the verified slice and use `write` instead.
- **Static imports need the exact extension.** `import { renderX } from './x.tsx'` — TypeScript resolves `'./x.ts'`, but the Node/remix runtime throws `Cannot find module '…/x.ts' imported from …` at load. Match the source extension (`.ts`, `.tsx`).

### Verification

Stage it; run `tsc --noEmit` + lint + the existing unit suites + the browser e2e after each module. The e2e is what catches a construction-time throw in the new factory/view, since it hydrates the real entry.

### Related Skills

- `remix3-client-entries` — the clientEntry runtime/DOM behaviors this code hosts
- `remix-controllers` (`references/remix-controllers/controller-refactors.md`) — the server-controller analogue (extract UI to `pages.tsx`)
- `typescript-gotchas` (`dev-gotchas/references/typescript-gotchas/runtime-and-boundaries.md`) — the many-call-site collapse refactor
- `remix3-css-and-layout` — `css()` mixin constraints (never emits parent→child reveal selectors)

## Deduplicating Similar clientEntries with a Shared Factory

**Source:** `remix3-client-entry-factory-extraction`  
**Extracted:** 2026-10-08  
**Revalidated:** 2026-11-11 against preview release `v0.20261113.33720-main-5af14d52` / source `5af14d52` (`@remix-run/component` 1.2.0; `clientEntry()` tagging and `resolveDefaultClientEntry`).  
**Context:** Seven admin/client grid row context menus were 116–163 near-identical

lines each. Extracting the shared machinery into one factory
(`app/ui/row-context-menu.tsx`) collapsed them to 45–66-line configs — 7×~150
lines to 7 configs + a 207-line factory — with entry IDs and all tests unchanged.

### Problem

N `clientEntry`s repeat the same entry body: hidden trigger, delegated listener,
menu shell, select dispatch — differing only in table selector, label, items, and
actions. The obvious move (one shared module exporting one `clientEntry`) fails,
because a `clientEntry`'s hydration target comes from its **entry id**, not the
component function.

### Solution

`clientEntry(entryId, component)` is a pure tagging function — it sets
`component.$entry = true` / `$entryId = entryId` and returns the same function
(installed `@remix-run/component` 1.3.0,
`src/runtime/client-entries.ts:110-119`; overload at `:103`). At render the server resolves the id:
`resolveDefaultClientEntry` splits on the last `#` into `{ exportName, href }`,
and the browser imports `href` and looks up `exportName`
(`src/server/stream.ts:1627-1653`, called from `resolveClientEntries` at `:1663-1733`,
at source `a088fee0`). Function identity is never compared.

Build the shared **component factory**, but keep `clientEntry(...)` at each call site:

```tsx
// app/ui/row-context-menu.tsx — shared, under an allowFiles path
export function createRowContextMenu(options: RowContextMenuOptions) {
  return function RowContextMenu(handle: Handle) {
    let target: RowMenuTarget | null = null
    return () => (
      <menu.Context label={options.label}>
        <div mix={[menu.contextTrigger(), ref((el) => { /* delegate, position, dispatch */ })]} />
        <MenuList mix={onMenuSelect((event) => {
          let captured = target
          if (!captured || !captured.rowId) return
          options.onSelect(event.item.name, captured, handle)
        })}>
          {options.items(target)}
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
  `assets.allowFiles` (`app/ui/**`, `app/utils/**`, or a route `public/**` here).
- Pass options; never read caller state. Keep the per-row capture in the factory
  closure, exposed to `items`/`onSelect` as a typed target.

**Behavior-preservation details that bit during the collapse**
- Keep the exact select guard: `if (!captured || !captured.rowId) return`.
- Re-render after capture **only when rendered items depend on the captured row**
  (a `reactive` flag). An unconditional `handle.update()` makes the non-reactive
  menus' direct-render browser tests render outside `act()`.
- Preserve per-menu variant semantics: one menu looked up the delete form
  *before* reading its `data-confirm` and confirming (no form → no prompt); the
  others confirmed first. One generic helper silently changes that — keep two.

### The verification trap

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
See `remix3-frame-cliententry` → `references/remix3-frame-cliententry/cliententry-lifecycle.md`
(wait for the hydration marker, not the markup).

### Related Skills
- `remix3-client-entries` → `references/remix3-client-entries/client-entry-authoring.md` — the inverse: splitting one oversized entry.
- `remix3-frame-cliententry` → `references/remix3-frame-cliententry/cliententry-lifecycle.md` — hydration timing + the marker rule.
- `typescript-gotchas` → `dev-gotchas/references/typescript-gotchas/runtime-and-boundaries.md` — collapsing repeated fragments, not whole bodies.

## Component-owned DOM conversion: hidden-div + scan → rendered entry with `ref`

**Source:** session 2026-10-16 (message-compose / password-complexity / theme-toggle conversions)  
**Context:** Three enhancer clientEntries (`app/ui/message-compose.browser.tsx`,

`password-complexity-script.browser.tsx`, `theme-toggle.browser.tsx`) rendered a
hidden div (or `null`), scanned server DOM via `queueTask`/inline `<script>`, and
registered document-level listeners behind module-scoped `listenersRegistered`
guards. All three now render the interactive element itself and bind listeners
in its `ref((el, signal) => …)` / `on(...)`, so cleanup follows the element's
signal on frame swap. Commit `b7b878f`. Mechanism re-checked 2026-11-23 at the then-current pin (remix 3.3.0 / `@remix-run/component` 1.3.0): entry hydration markers still delimit the fragment root (`src/runtime/stream-protocol.ts` `HYDRATION_START_PREFIX = 'rmx:h:'`) and `ref`/`on` remain `{ ssr: false }` mixins.

### Mechanics that made the conversion safe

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

### The `on()` host-binding gotcha

`on(type, handler, capture?)` binds **only to the mixin's host node**
(`on-mixin.ts` `insert` handler: `currentNode.addEventListener(...)`). A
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

### Frame-owned DOM: delegate per entry, don't convert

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
  `handle.signal`. See `interactivity-runtime.md` § "Hidden-host imperative
  enhancers → stateful `Mixable` controllers".
- Regression: after `cleanup()`, an input/click must be inert.

See `interactivity-runtime.md` § "Listener lifetime" for the signal-selection
rule and the fixed seams.

### Test conversions

- `render(<Entry/>, { container })` mounts into an existing element, but
  `cleanup()` **removes the container itself** — render into an inner div inside
  the fixture when a later case re-renders into the same fixture.
- `ref` callbacks fire during the initial `root.flush()` inside `render()`, so
  bind-time effects (draft restore, first `updateMeta`) are already applied when
  `render` returns; `await result.act(() => undefined)` is only belt-and-braces.
- Server tests that asserted the old mechanism need rewrites, not tweaks: the
  inline-script nonce assertion became "criteria text must NOT be in the
  document; hydration mount + `fieldName` prop must be".

### Related

- `streaming-chat.md` — the reconciliation rule this follows
  (mechanical moves verbatim; semantics preserved: draft clears on
  submit *and* submit-click, server value wins at bind time)
- `client-entry-authoring.md` — never slice by line offset
- `remix3-testing` — delegated listeners outlive tests; scope queries to container

## When to Use

- A `clientEntry` / `.browser.tsx` file is >~1,000 lines and mixes state, DOM, network, styles, and JSX.
- You need unit-testable logic out of a closure that only browser tests could reach.
- A "mechanical" block move must not change behavior.
- Two or more `clientEntry`s share the same entry body and differ only in config.
- You are about to move a `clientEntry(...)` call out of its file into a shared module.
- A refactor touches entry IDs, `import.meta.url + '#Name'`, or an entry's export module.
- **If the entry can own the enhanced element:** render it from the entry with
- **If the DOM belongs to server-rendered frame content:** keep delegation,
