# Frames and clientEntry: DOM, Styling, Lifecycle, Layout, and Navigation

**Consolidated:** 2027-01-02 namespace digest from `cliententry-dom-and-styling.md`, `cliententry-lifecycle.md`, `frame-layout-and-testing.md`, `frame-navigation.md`. Each former file is preserved as an H2 section below; its own provenance lines stay at the top of that section.

**Sections:** clientEntry DOM and Styling Patterns · clientEntry Lifecycle · Frame Layout, Targets, Flash, and Testing · Frame Navigation, Views, Forms, and Lazy Frames.

---
## clientEntry DOM and Styling Patterns

### What This Covers

DOM mutation and CSS patterns that live inside (or around) a `clientEntry`. Read this when the task involves:

- Styling children of a `clientEntry` component (`css()` mixins cross serialized props since #12125; `on()`/`ref()`/custom mixins do not)
- Building a joined button group with 2 or 3+ buttons
- Inline-editing server-rendered table cells with a single entry
- An `on(...)` handler that compiles but never fires
- HTML5 drag-and-drop reordering inside an entry
- Scroll-to-bottom of an overflow container without a client-side script

For event listeners re-attaching after frame reload, see the clientEntry Lifecycle section below. For frame/forms wiring, see the Frame Navigation section below.

### CSS Child Selectors for clientEntry

**Context:** Creating a joined "Edit | Del" button group where the parent needs to style child Button components, one of which is a `clientEntry`.

`clientEntry` props must be JSON-serializable. Since #12125 `css()` mixins (including arrays) serialize with their styles and hydrate, so passing a style prop is no longer blocked; `on()`, `ref()`, and custom mixins still cannot cross. Parent-container child selectors remain the compact choice when the container owns the group geometry and the children should not each carry a styling prop:

```tsx
const actionBtnGroup = css({
  display: 'inline-flex',
  alignItems: 'stretch',
  // Edit is the direct <a>; Del is inside <form><button/></form>.
  '& > a': { borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: 'none' },
  '& > form > button': { borderTopLeftRadius: 0, borderBottomLeftRadius: 0 },
})

<div mix={actionBtnGroup}>
  <a href={editUrl} mix={buttonLink({ tone: 'secondary' })}>Edit</a>
  <DelButton action={delUrl} ... />
</div>
```

The CSS targets the known DOM structure: Edit is the direct `<a>` → `& > a`; Del is inside `<form><button/></form>` → `& > form > button`. `remix/component` scopes `&` to the generated class, so child combinators reach nested elements without threading a style prop through the group.

#### Never nest a button inside a link

A link that navigates (`href` + `data-rmx-target`) must not wrap a `<button>`: `<a><button>…</button></a>` is invalid HTML and drops the link role for assistive tech. Style the **anchor** itself as a button.

The shared theme helper `app/ui/theme/button.ts` exports `buttonLink()` for this. `button()` is bound to `HTMLButtonElement` (the recursive `MixinDescriptor` relation is order-sensitive — see `typescript-gotchas` (`dev-gotchas/references/typescript-gotchas/type-system.md`)), so applying it directly to an `<a>` is a `TS2322`; `buttonLink()` rebinds the host element type to `HTMLAnchorElement`. The upstream contract supports non-button hosts — it applies `type="button"` only to native `<button>` hosts and otherwise adds styling only.

```tsx
import { buttonLink } from '../ui/theme/button.ts'

// BAD — invalid nesting, link semantics lost
<a href={editUrl} data-rmx-target={frameTarget}>
  <button mix={button({ tone: 'secondary' })}>Edit</button>
</a>

// GOOD — the link carries the button styles
<a href={editUrl} data-rmx-target={frameTarget} mix={buttonLink({ tone: 'secondary' })}>
  Edit
</a>
```

For a grid row action this also keeps the action cell narrow: use an icon-only `buttonLink` with `aria-label` + `title`.

Use when creating joined button groups, styling children of a container that wraps `clientEntry` components, or choosing between a container child-selector rule and passing a `css()` mixin as a prop.

### Joining a Button Group with 3+ Buttons (per-button styles)

**Context:** Building a joined flat button group (edit | delete | move-up | move-down) on a direct child of a row in a `remix/component` app, mirroring the `/admin/lists` row-action group.

The container child-selector approach works for a **two**-button group (first = left radius, last = right radius). For **3+ direct buttons**, styling via a container rule is unreliable: the `button()` mixin's pill styles (`borderRadius: 999px`) can win the layer contest, leaving egg-shaped buttons with no shared vertical border.

Apply flat square styles **per button** instead. Only the first gets the left radius, only the last the right; middle buttons stay perfectly square. Mark contested borders `!important` (see the cascade pitfall below).

Reference implementation: `app/ui/mixins/segmented.ts` (`segmentedButton({ isFirst, isLast })`, 44 lines, re-checked 2026-12-15), with the `/admin/lists` icon variant in `app/actions/lists/public/lists-styles.ts:1141` (`iconActionStyle`). Mix order per button: base, then first/last/danger.

#### Radius pitfall (double-rounded corners)

Only the **first** button gets the left radius and only the **last** gets the right radius; middle buttons must stay perfectly square (no radius). If you bake the left radius into every button (as a 2-button group would), a 3+ button group shows a rounded corner between each adjacent pair.

#### Cascade pitfall: per-button styles can still lose on one button

"Per-button" is necessary but not always sufficient. Every `css()` class shares one `@layer rmx` block (`9ab112e2`), so inside `rmx` specificity decides first, then insertion order; when a button also carries the vendor `button()` mixin, the mixin's `border` shorthand can still win on whichever button matches the stronger selector. The visible symptom is one segment (usually the **active, primary-tone** one, whose own border is `0`) keeping a full border while its siblings are flattened.

The period/status switchers were fixed by marking the two contested declarations `!important` in the per-button class (`app/ui/mixins/segmented.ts`). Full mechanism, alternatives (re-render the markup with app styles, declare a later layer) and the CDP recipe: `remix3-css-and-layout` → `references/remix3-css-and-layout/css-and-layout.md`.

### Inline-Edit Server-Rendered Table Cells

**Context:** Adding an editable email column to a server-rendered admin table using one `clientEntry` component (not per-row).

A naive approach creates one `clientEntry` per row (`N` hydrations, `N` closured states), which is worth avoiding for no-JS and payload reasons — the runtime's cascade guard is per component, not a 50-hydration frame limit. Use a **single** `clientEntry` per page. Since the table is owned by the server component, the clientEntry cannot re-render individual cells via its render function. Instead, use **DOM manipulation** to replace cell content with an `<input>`.

##### Architecture

```
Single clientEntry
  ├── Click delegation on <table> (not per-cell listeners)
  ├── DOM: replace <td>.textContent with <input>
  ├── fetch PUT /resource/:id with JSON + CSRF
  ├── On success: handle.frame.reload()
  └── On error: append <div> error to the cell
```

##### Implementation shape

One entry per page; use click delegation and DOM replacement rather than per-row entries:

```tsx
export const InlineEdit = clientEntry(import.meta.url + '#InlineEdit', (handle) => {
  let activeCell: HTMLTableCellElement | null = null
  let saving = false

  function onCellClick(e: Event) { ... } // named: same ref for removeEventListener

  return () => {
    // find the table, addEventListener('click', onCellClick), remove on handle.signal abort
  }

  function startEdit(cell: HTMLTableCellElement) { /* swap textContent for <input type="email"> */ }
  function commitEdit() { /* fetch PUT + JSON/CSRF; on ok cleanup(); handle.frame.reload().catch(() => {}) */ }
  function revertCell() { /* restore originalValue via textContent */ }
})
```

The UI stays a single server-rendered table; the entry only mutates the active cell. Commit on Enter/blur, revert on Escape; on a failed save append a small text node to the cell and keep the input focused.

##### Server-Side Wiring

The server-rendered table needs:

1. **`data-inline-edit`** on editable cells
2. **`data-row-id`** on each `<tr>` (see `app/actions/client/grid-page.tsx:312`; re-checked 2026-12-15)
3. **CSRF token** embedded (e.g. `<script id="grid-state" ...>` or `<meta name="csrf-token">`)
4. **`tabindex={0}`, `role="button"`, `aria-label`** on editable cells for keyboard access
5. **Controller** must accept `Content-Type: application/json` bodies for partial updates

##### Pitfalls

| Pitfall                              | Symptom                                          | Fix                                          |
| ------------------------------------ | ------------------------------------------------ | -------------------------------------------- |
| Anonymous arrow in addEventListener  | removeEventListener silently fails → memory leak | Store handler in named variable              |
| Not guarding `saving` flag           | Race condition: two saves fire simultaneously    | `if (saving) return` at top of click handler |
| Not catching `handle.frame.reload()` | Unhandled promise rejection on network error     | `.catch(() => {})`                           |
| InnerHTML instead of textContent     | XSS vulnerability if cell contains user data     | Always use `.textContent`                    |

Use when adding inline editing to an existing server-rendered table, admin CRUD interfaces where one `clientEntry` should manage all rows, or any pattern where a `clientEntry` edits DOM it doesn't own.

### on Mixin Requires clientEntry

**Context:** Adding a "Vergangene löschen" button with a `confirm()` dialog to an admin offerings page in a Remix 3 project.

Using the `on` event mixin from `remix/component` in a server-rendered component (not wrapped in `clientEntry`) compiles without errors but the event handler **never fires** on the client. Raw HTML event attributes (`onsubmit`, `onclick`) as string props also fail with TypeScript errors. The `on` mixin's handler code only gets hydrated when the component is a `clientEntry` — otherwise the mixin output is static HTML with no client-side JS.

Wrap the interactive element in a `clientEntry` component. Props must be serializable (strings, numbers, booleans, null, plain objects/arrays of those, and `css()` mixins since #12125; `on()`/`ref()`/custom mixins cannot cross). `extends SerializableProps` is **not** required since #11918, so use a plain `interface`. The entry ID is `import.meta.url + '#ComponentName'`. The `on` handler goes in setup scope (inside the `return () => {` closure) so it has stable references. For form submission, create the form programmatically in the handler, or use `fetch()` + `handle.frame.reload()` (server-rendered submit buttons are the default; current examples are `app/actions/client/public/grid-refresh-button.tsx` and `app/actions/lists/public/list-name-edit.tsx` — app re-checked 2026-11-13).

##### Where to Mount Global clientEntry Behaviors

A `clientEntry` that registers global event listeners (e.g., theme toggle, analytics, keyboard shortcuts) must mount in the **root `<Document>` wrapper**, not `<Layout>`. Pages rendered directly through `<Document>` (standalone landing pages) never mount `<Layout>`, so the `clientEntry` never hydrates and the feature silently breaks.

Mount it once in `app/ui/document.tsx` (`Document`, the single root wrapper every page renders — standalone pages skip `<Layout>`, so a `<Layout>` mount silently never hydrates; the shell's persistent entries mount at `:214–216`, re-checked 2026-12-15). Remove duplicate mounts; the `clientEntry`'s `initialized` flag prevents double hydration.

Use when the `on` mixin compiles but the handler doesn't fire (suspect missing `clientEntry`), adding `confirm()` dialogs to admin action buttons, or mounting a global behavior `clientEntry` so it hydrates on every page (Document, not Layout).

### HTML5 Drag and Drop in clientEntry

**Context:** Implementing drag-and-drop reordering of list items in a `clientEntry` component.

Three points matter for HTML5 drag and drop in a `clientEntry`; the first is no longer a type problem:

1. **`on()` accepts drag events at the current pin** — `on('dragstart', handler)` typechecks on an HTML element (`EventMap<HTMLElement>` includes `HTMLElementEventMap`). Use `on()` for per-element handlers; use one delegated listener on a container when rows are created/reordered. The app's lists use delegation, not a type workaround.
2. **A render per `dragover` is a performance trap, not a runtime error** — `dragover` fires per mouse movement; calling `handle.update()` on every event re-renders the list continuously. The cascade guard only errors after one component updates more than 50 times in a single event-loop turn. Mutate the drag indicator/transform directly and defer or throttle the render.
3. **Stale closures after key-based reorder** — after a successful drop, `handle.update()` re-renders the list. Key-based reconciliation reuses DOM elements, so `ref()` callbacks **don't re-fire**. Event listener closures keep the **old** `index` value, corrupting subsequent drag operations.

##### 1. Use `ref()` + `addEventListener` for delegation and per-gesture cleanup

Attach delegated drag listeners on the container via `ref()` with an `AbortController` for cleanup:

```ts
export const MyList = clientEntry(import.meta.url + '#MyList', (handle) => {
  let items = [...]
  return () => (
    <div>
      {items.map((item, index) => (
        <div key={item.id} draggable="true" data-index={index}
          mix={ref((el) => {
            let ac = new AbortController()
            for (let type of ['dragstart', 'dragover', 'drop', 'dragend'] as const) {
              el.addEventListener(type, (e) => {
                let idx = parseInt((e.currentTarget as HTMLElement).dataset.index || '0', 10)
                onDrag(type, e as DragEvent, idx) // dispatch to the handlers below
              }, { signal: ac.signal })
            }
            return () => ac.abort()
          })}
        >...</div>
      ))}
    </div>
  )
})
```

##### 2. Don't render per `dragover` — mutate the DOM directly

Visual feedback must use **direct DOM manipulation**:

```ts
let draggedEl: HTMLElement | null = null
let indicatorEl: HTMLElement | null = null

let handleDragStart = (e: DragEvent) => {
  draggedEl = e.currentTarget as HTMLElement
  draggedEl.style.opacity = '0.4'
}

let handleDragOver = (e: DragEvent) => {
  e.preventDefault()
  e.stopPropagation()
  if (indicatorEl) indicatorEl.style.borderTop = '2px solid blue'
}

let handleDrop = () => {
  items = reorderedItems
  handle.update() // only after the drop, never during dragover
}

let handleDragEnd = () => {
  if (draggedEl) draggedEl.style.opacity = ''
  if (indicatorEl) indicatorEl.style.borderTop = ''
  if (draggedEl || indicatorEl) handle.update()
}
```

##### 3. Read `data-index` live from the DOM, not from closure

```ts
// ✅ Correct: read live from DOM
el.addEventListener(
  'dragover',
  (e) => {
    let idx = parseInt((e.currentTarget as HTMLElement).dataset.index || '0', 10)
    handleDragOver(e as DragEvent, idx)
  },
  { signal: ac.signal },
)

// ❌ Wrong: captured in closure, stale after reorder
el.addEventListener('dragover', (e) => handleDragOver(e as DragEvent, index), { signal: ac.signal })
```

For container-level iteration, use `listRef.children[i]` (scoped, O(1)):

```ts
let listRef: HTMLDivElement | null = null

let elByIndex = (i: number): HTMLElement | null => {
  let child = listRef?.children[i]
  return child instanceof HTMLElement ? child : null
}
```

##### 4. Set `draggable="false"` on interactive children

```tsx
<div draggable="false" mix={css({ display: 'flex', gap: '8px' })}>
  <button>Edit</button>
  <button>Delete</button>
</div>
```

Use when implementing drag-and-drop reordering in a `clientEntry`, a drag handler renders on every `dragover` (performance/jank), drag works once then breaks after reordering, or you need one delegated container listener with per-gesture cleanup.

### Fragment Scrolling Inside Overflow Containers

**Context:** A Remix 3 chat page needed to scroll the message container to the bottom after POST+redirect, but inline `<script>` tags don't execute in frame navigation because content is fetched via `router.fetch()` and injected into the DOM.

Inline `<script>` tags in frame responses **do not execute**. This blocks client-side scroll-to-bottom patterns like `document.getElementById('chat-messages').scrollTop = ...`. `clientEntry` works but adds complexity (separate file, async hydration, lifecycle management).

Place a `<div id="your-target" />` **inside** the scrollable overflow container (`overflow-y: auto`), then navigate to the URL with `#your-target` hash. The browser's native fragment scrolling finds the **nearest scrollable ancestor** of the target element and scrolls THAT container.

```tsx
// ❌ inline <script> never executes in a frame response
<div id="chat-messages">{messages}</div>
<div id="chat-end" />

// ✅ anchor inside the scroller → native fragment scrolling
<div id="chat-messages" mix={conversationStyle}>
  {messages}
  <div id="chat-end" />
</div>
```

```ts
return redirect(routes.chat.index.href() + '?threadId=' + id + '#chat-end')
```

How it works: the browser parses the URL hash, finds the element with the matching `id`, walks up the DOM tree to the first ancestor with `overflow: auto` or `overflow: scroll`, and scrolls that ancestor to make the target visible (at the bottom if it's the last child). The container needs `overflow-y: auto` (or `scroll`).

Use when a chat/message page needs scroll-to-bottom after form submission, inline `<script>` tags don't work (frame navigation/content injection), you want scroll-to-bottom without a `clientEntry`, or fragment scrolling works at page level but fails inside scrollable divs.

### Programmatic value assignment bypasses the maxLength attribute

#### Problem
The HTML `maxLength` attribute only guards user typing/pasting. Assigning `element.value = x` in JS bypasses the cap, so a programmatic value can exceed the limit and be rejected server-side (400) with a confusing error — the counter shows "6000 / 5000" with no way to shorten it.

#### Solution
Clamp on assignment, sourcing the limit from the same constant the server validates against:

```ts
textarea.value = command.slice(0, MAX_MESSAGE_LENGTH)
```

- Keep one shared `MAX_MESSAGE_LENGTH` in an allowlisted util read by both the server validator and every composer, so the client cap can never drift from what the server accepts.
- After clamping, re-run any char-counter update and set the caret to the clamped length (`setSelectionRange(value.length, value.length)`).

#### When to Use
- Prefilling a field from a clickable example/chip/suggestion
- Autofill, URL-param prefill, or restoring a draft into a `maxLength`-bounded field
- A character counter shows a value above the max the user never typed

### Remix 3 No-JS Fallbacks That Survive Client Patching

**Updated:** 2026-11-02 (removed the retired settings-panel recipe; this is now a generic fallback).

A server-rendered element is hidden with the `hidden` attribute to avoid a first-paint flash and needs a CSS rule that re-reveals it when scripting is disabled.

#### Problem

Progressive-enhancement CSS that must apply **only when JS is off** cannot use the
two obvious mechanisms, because the client runtime mutates the DOM after hydration:

1. **`<noscript><style>` goes live.** After the first client-side patch (tab click,
   frame navigation) the runtime re-parses the noscript body into real elements.
   Observed in Chromium on the extraction build: the noscript `childElementCount` goes
   `0 → 1` and the reveal rule applies with scripting **enabled**, forcing every
   server-hidden panel back to `display:flex` (first click works, later clicks show everything).
2. **A JS-set `<html>` flag is wiped.** An inline head script that sets e.g.
   `document.documentElement.setAttribute('data-js','true')` works on first load,
   but the runtime reconciles the document element against the fresh server HTML on
   navigation and drops the attribute, so the override stops matching.

#### Solution

Scope the reveal rule to the CSS `scripting` media feature — evaluated by the
browser against the real scripting setting, immune to DOM patching:

```tsx
const NOJS_REVEAL_CSS =
  '@media (scripting: none) { [data-tabpanel][hidden] { display: flex !important; } }'
// rendered once in the page:
<style>{NOJS_REVEAL_CSS}</style>
```

Keep the server-side hide (`hidden={inactive || undefined}`) so there is no
first-paint flash; `!important` beats the panel descriptor's author-origin
`&[hidden]{display:none}`.

> **Current app state (2026-11-02):** `app/` has no `@media (scripting: none)` reveal,
> no `PANEL_REVEAL_CSS`, and no server-hidden tab panels — the settings tabs are
> server-rendered. Treat the snippet above as a generic recipe, not an app seam, and
> re-verify the noscript re-parse behaviour on the pinned build before relying on it.

#### Verification

- JS enabled: click each tab and assert `getComputedStyle(panel).display === 'none'`
  for every non-active panel — this catches the noscript regression.
- Playwright `browser.newContext({ javaScriptEnabled: false })`: assert every panel
  computes `display:flex`.

#### When to Use

- A server-rendered element is hidden to prevent FOUC and must reappear without JS.
- You are about to write `<noscript>` or a `<html data-*>` flag for a CSS fallback
  on a page that hydrates client entries.

### Persistent Live Regions for Swapped Status Messages

#### Problem

A `role="status"` live region created *together with its content* by a frame swap is a brand-new live region; screen readers do not announce its initial content. Adding `aria-live` to the swapped banner therefore does not fix success messages. `role="alert"` is announced on insertion, so errors can use it; using `alert` for success is too intrusive and double-announces with a persistent region.

#### Solution

1. **Persistent region in the document shell**, outside every frame: `[data-flash-status]` with `role="status" aria-live="polite" aria-atomic="true"` (`app/ui/document.tsx`). `GridStatusAnnouncer` does the same for the grid footer from `app/ui/layout.tsx`.
2. **A client entry mirrors text into it.** The initial scan after hydration catches a server-rendered message (PRG document load); a filtered `MutationObserver` catches frame swaps and text changes. Skip error messages — they own `role="alert"`.
3. **The visual success banner has no live role**; the persistent region is the announcement. Errors use `role="alert"` on the banner.
4. **Scope the observer to the swap container** (`[data-page-scroller]` here), not `document.body`: chat tokens and typing otherwise run the filter on every mutation. The initial scan covers chrome outside the scroller.
5. **Dedupe per element + text** (`WeakMap<Element, string>`): a repeated message in a new node should announce; a reused node with unchanged text should not.
6. **No-JS:** the region is never filled; success is visible but not announced (page load is the only cue). Errors still use `role="alert"`.

SSR is safe: the entry's setup runs in `handle.queueTask`, a no-op during SSR; the region div renders statically.

#### Testing

- **Browser test (direct render)** with a fixture swap container: initial server-rendered message, swap insertion, text change, error skip, and an unrelated mutation inside the container. See `app/ui/flash-announcer.test.browser.tsx`.
- **One e2e for hydration + the real swap**: direct render bypasses `clientEntry` marker resolution, so it cannot prove the entry hydrates. Drive a real in-frame PRG and assert the region text; see `app/actions/settings/settings-flash-announcement.test.e2e.ts` (page-size form → `[data-flash-status]`).
- **Server test** pins the markers (`data-flash-*`) and `role="alert"`; see `app/ui/layout.test.ts`.

#### App Applications

- `app/ui/flash-announcer.browser.tsx` + `app/ui/document.tsx` — PRG flash. Canonical flash ownership/vocabulary details: `references/remix3-frame-cliententry/frame-cliententry.md` §1c.
- `app/ui/grid-status-announcer.browser.tsx` + `app/ui/layout.tsx` — grid footer summary.

#### When to Use

- A success/status message is visible after a frame swap but a screen reader does not announce it.
- Adding a live-region announcer `clientEntry` (persistent status, toast, save result) in a frame/partial-swap app.
- A new announcer's browser test passes but the real page never announces: add the hydration e2e and scope the observer.

### Preserving Client-Owned Attributes Across Reloads

#### What This Covers

An attribute client code owns on an element the frame runtime reconciles — most commonly
a root theme like `data-theme` on `<html>` — reverts to the server-rendered value on every
frame/document reload. Read this when:

- A client-owned attribute flips back after a frame navigation or `handle.update()`
- The app theme follows `prefers-color-scheme` but jumps to light after any reload
- Adding an attribute to `<html>`/`<body>` (or any reconciled element) that client code mutates post-SSR

#### Problem

Frame DOM replacement reconciles the live element against the incoming server HTML
attribute-by-attribute (`diffElementAttributes` in `node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/diff-dom.ts`).
`open` (details/dialog), `checked`, `value`, `selected`, and `popover` are exempt
(`shouldPreserveLiveAttribute`). Any other client-set attribute the incoming HTML does not
carry is **removed**; one it carries with a different value is **overwritten**.

In this app the theme is client-owned: the `app/ui/document.tsx` head bootstrap and
`ThemeToggle` set/remove `data-theme` on `document.documentElement`. With no explicit
choice (OS `prefers-color-scheme`) no cookie is written, so the server renders `<html>`
**without** `data-theme` — and the next document/frame reconciliation removes the
client-set attribute, flipping the app back to light until a full page load re-runs the script.

#### Solution

Mark the client-owned attribute names on the server-rendered element with
`data-rmx-preserve-attrs` (space-separated). The list is read from the incoming HTML on
each reconcile: listed attributes keep their live value **or absence**; all others reconcile
normally. Works on `<html>` and `<body>`.

```tsx
// app/ui/document.tsx
<html lang="de" data-rmx-preserve-attrs="data-theme" data-theme={isDark ? 'dark' : undefined} ...>
```

Removing a name (or clearing the attribute) on the incoming HTML immediately returns that
attribute to normal reconciliation.

#### When to Use

- A theme / `open` / custom attribute is owned by client code on a reconciled element (root theme is canonical).
- Adding any attribute to `<html>`/`<body>` that client code mutates post-SSR.

#### Verification

Server test: fetch a full document and assert `<html ... data-rmx-preserve-attrs="data-theme">`
(`app/router.test.ts` "Document shell — client-owned theme attribute").

#### Vendor Reference

`node_modules/remix/src/component/README.md` (`data-rmx-preserve-attrs`) — since #11895/#11809; still documented on the current `remix` 3.5.0 pin

---

## clientEntry Lifecycle

### What This Covers

The mount, hydration, re-render, and disposal traps of a `clientEntry`. Read this when the task involves:

- A component that updates repeatedly in one turn (`handle.update()` cascade warning/error), or deciding between per-row entries and delegation
- Interaction that silently stops working after sort/paginate/filter in a frame
- Loading data when the enclosing frame navigates to a different URL
- Registering global `document`/`window` listeners from an entry
- SSR-safety, mixin placement, and asset-server import constraints for a new entry
- Server-rendering a `clientEntry` whose data used to come from an embedded JSON script (serializable props, props refresh on frame navigation, hydration-only values, SSR test recipe)

For the frame/forms contract, see the Frame Navigation section below. For CSS/DOM patterns, see the clientEntry DOM and Styling Patterns section above.

### clientEntry Cascade Limit

**Context:** A frame with many `clientEntry` components, or one component that calls `handle.update()` repeatedly from an event handler.

The runtime's cascade guard is **per component**, not per frame: `trackCascadingUpdate()` counts each component's updates within one event-loop turn (`vdom.ts:731-759`; total warning at `:743`, per-component throw check at `:748`). It logs a warning when the **total** reaches 50 and throws `handle.update() infinite loop detected in <name> after N cascading updates` only when **one component** exceeds 50 (both thresholds are the single `CASCADING_UPDATE_LIMIT` constant at `vdom.ts:669`). Many distinct entries that hydrate once each are not this bug. Avoiding per-row `clientEntry`s is still reasonable for no-JS, payload, and delegation reasons — not because 50 hydrations crash the frame.

> **Phase guard:** `handle.update()` during setup warns and skips; during render it throws `Cannot call handle.update() while <name> is running its <phase> function` (`vdom.ts:181-208`; setup warning at `:186-189`, render/before-first-commit throw at `:192-199`). Call it from an event handler or `handle.queueTask()`; event handlers themselves are supported. Avoid a render per `dragover`/scroll/resize for performance, not because the runtime rejects it.

**Server-rendered forms / delegation** remain the right shape for row actions (no-JS, smaller payload, one client entry). Server-rendered forms inside a Frame need `<CsrfTokenInput />`, `<input type="hidden" name="_method" value="DELETE" />` for method override, hidden inputs for offset/sort/order/filter state, `data-rmx-target="<frame-name>"` for frame-aware submission without full page navigation, and a redirect to the grid fragment URL (e.g., `/client/grid`) not the full page URL (`/client`).

Use when a frame logs the cascade warning/error, a single component updates repeatedly in one turn, or you are deciding between per-row `clientEntry`s and delegated/server-rendered row actions.

### mounted Guard After Frame Reload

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

##### Pattern A: `ref()` with per-insertion AbortSignal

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

##### Pattern B: Table-identity tracking with AbortController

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

##### Pattern C: Remove `mounted` guard from existing `ref()` callbacks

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

### Post-Navigation Data Loading in clientEntry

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

#### Keeping focus in a field that lives inside the reloaded frame

A GET form inside the frame can submit after a debounce (live search). Two separate problems decide whether the user can keep typing:

- **The runtime's post-navigation focus reset moves focus to `document.body`.** Mark the submitted form `data-rmx-reset-focus="manual"` — `resolveFormNavigation` maps it to the Navigation API's `focusReset: 'manual'` (`node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/navigation.ts`, `normalizeResetBehavior` at `:159`, confirmed at the installed pin 2026-12-21 / `9ab112e2`), so the runtime stops stealing focus after the transition.
- **A failed navigation keeps focus; successful ones still reset it.** Since #12208 (pin `500bb65e`, `keepFocusAfterFailure` in the same `navigation.ts`), a navigation whose handler throws restores focus to the element that was focused when it started, before the abort settles — the old page stays rendered, so the visitor keeps their place. `data-rmx-reset-focus="manual"` opts out of both the reset and the restore.
- **The attribute alone is not enough when the field itself is re-rendered.** A frame navigation replaces the fragment's DOM (including the `<input>`), so focus still drops even with `focusReset: 'manual'`; verified on `/admin/uploads`, where the attribute alone left `document.activeElement === body`. Re-focus in `reloadComplete` (the new input exists there), and only when *this* entry initiated the navigation, so an unrelated reload cannot pull focus back. Keep the restore flag in the factory closure and clear it once used.

First application: `app/ui/filter-autosubmit.browser.tsx` (shared by `/admin/uploads`, `/admin/messages`, `/admin/lists`, `/admin/offering-configs`, and `/admin/resources` via its `formSelector` prop) + `form[data-uploads-filter]` / `form[data-messages-filter]` / `form[data-lists-filter]` / `form[data-offering-configs-filter]` / `form[data-resources-filter]` in their controllers; e2e `uploads-ux.test.e2e.ts` and `messages-ux.test.e2e.ts` assert the field keeps focus after the filter navigation. Since the 2026-12-26 §07 audit it also reads the destination `handle.frame.src` on `reloadComplete` to adopt/clear the server filter (reused inputs keep their old live value across frame swaps); `report1-filter-autosubmit.browser.tsx` does the same from the form's `data-report1-state`, and `page-size-select-sync.browser.tsx` re-applies `data-current-page-size` after a frame PRG reset.

#### Gate live search off while a dirty-guarded inline panel shares the frame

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
server's inline errors own validation (see the Frame Navigation section below).

#### `reloadStart` — synchronous pre-reload hook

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

#### Frame-Only Navigation (replace `window.location.href`)

When you need to programmatically navigate the frame (e.g., after saving data), call `handle.frame.reload({ src: href })` instead of `window.location.href` (remix #11938). It sets and retains the frame source atomically.

```typescript
function navigateFrame(href: string) {
  handle.frame.reload({ src: href }).catch(() => {}) // returns Promise — suppress unhandled rejection
}
```

`reload()` also accepts `{ method, encType, body }` for imperative frame submissions without a history change: GET encodes the `FormData` into the source query, POST defaults to URL encoding, and `multipart/form-data`/`text/plain` are selectable via `encType`.

The `.catch(() => {})` is required because `handle.frame.reload()` returns a `Promise<AbortSignal>` and may reject on network errors.

#### Avoiding Race Conditions (AbortController)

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

### Server-Rendering a clientEntry That Read a DOM JSON Script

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

### Registering Global Document Listeners from a clientEntry

**Context:** A `clientEntry` needs a global `document`/`window` listener (e.g., a delegated `dragstart` handler for sidebar rows that live outside the entry's own JSX). This records the *timing* trap.

> Line references below revalidated 2026-11-25 against preview release `v0.0.20261125-main-24311e52` / source `24311e52` (#12429/#12435 merged `reconcile.ts` and the handle helpers into `runtime/vdom.ts`, moved vnode/host primitives to `runtime/vnode.ts`, and made the mixin runtime closure-backed; earlier `9e4da4d3`/`5af14d52`); the installed `@remix-run/component` source (`node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/`) is in sync for these files.

#### `ref()` does fire on hydration — the real trap is deferred hydration

A `document.addEventListener` inside a `ref()` on a stable root can *appear* never to register, but the cause is not SSR-vs-hydration insertion. Verified against the pinned vendor tree:

- `ref()` is driven by the mixin `insert` event (`@remix-run/component/src/runtime/mixins/ref-mixin.ts:14-17`).
- During hydration the reconciler adopts a matching SSR element and binds the mixin runtime with `reclaimed = false` (`aux.mix?.bind(committed, context, reclaimed, bindParent)` at `@remix-run/component/src/runtime/vdom.ts:2442`, with `reclaimed` computed at `:2212-2218`; `MixinRuntime.bind` at `runtime/mixins/mixin.ts:1168-1194` queues the bind and `flushCommitOp` dispatches `insert` at `:1226-1244`), so `insert` is dispatched on the client and `ref()` fires at hydration.
- The `reclaimed` variant, which dispatches `reclaimed` instead of `insert`, is selected when the mixin driver reclaims a persisted node (`vdom.ts:2212-2218` calls `driver.reclaim(...)`; `MixinDriver.reclaim` at `runtime/mixins/mixin.ts:694-699`) — not for plain hydration.

What actually breaks is **timing**. Client entries hydrate lazily (deferred import map, notably slow in Firefox — see `remix3-client-entries` (`references/remix3-client-entries/client-entries.md`)), so no listener exists until the entry's factory body and first render have run. A `setTimeout(0)` scheduled earlier in the page lifecycle, or a synthetic event dispatched as soon as the SSR-rendered markup appears, fires before that. The same applies to a *manual* check: dispatching events immediately after load proves nothing.

#### Solution

Register one-time global setup in `handle.queueTask()`, which is a no-op during SSR and runs after the client commit:

```typescript
handle.queueTask(() => {
  document.addEventListener('dragstart', onDocumentDragStart, { signal: handle.signal })
  document.addEventListener('dragend', onDocumentDragEnd, { signal: handle.signal })
})
```

A queued task runs after the next commit; `handle.signal` cleans the listeners up on disposal. If the listener owns a specific element, `ref()` on the stable root is equally valid. Do not use `typeof document` to guard listener registration — reserve it for render-time DOM reads with a server fallback.

#### Testing a clientEntry drag gesture (e2e)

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

#### Testing a re-attaching entry: wait for the hydration marker, not the markup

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

### HMR Entry Identity (timestamped hrefs)

**Dev-only.** Under HMR a frame response can carry a client-entry href newer than the live one (`getScriptEntry`/`getHref` retain the HMR timestamp, remix #11980). The runtime compares client-entry identity with exactly **one** 13-digit `t=` query segment ignored — `HMR_TIMESTAMP_QUERY_SEGMENT_PATTERN = /^t=\d{13}$/` at `@remix-run/component` `src/runtime/diff-dom.ts:19` (compiled to `dist/runtime/diff-dom.js`), applied by `getClientEntryComparisonUrl` at `:25-31` and stripped at `:28` — so the existing entry keeps its state instead of remounting. Two `t` segments means nothing is ignored and the entries are treated as different. Production hrefs are fingerprinted, not timestamped, so this never fires in a build.

### clientEntry Authoring Constraints (SSR-safe DOM, mixin placement, asset-server imports)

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

### Prefer `handle.queueTask()` over `requestAnimationFrame` for post-update DOM ops

**Source:** `remix3-queuetask-over-raf`, captured 2026-08-04. A frame clientEntry (`app/ui/appointment-grid.browser.tsx`) used `requestAnimationFrame` to focus an input after `handle.update()`; `queueTask` is the vendor-blessed, abortable replacement.

#### Rule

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

#### Why `queueTask`, not `requestAnimationFrame`

- `queueTask` is documented by the vendor as running "a task during the commit after the next
  update", for when "DOM measurement or another update must happen as part of that flush" (see
  Authority below). `rAF` is a paint-timing primitive that says nothing about whether the Frame's
  DOM mutation has flushed.
- `queueTask` is **abortable on re-render**: rapid `draft → cancel` in `appointment-grid` previously
  let the `rAF` callback fire and steal focus onto a now-removed input. With `queueTask` the task is
  cancelled when the component re-renders.

#### `ref` callback stays valid for self-focus-on-mount

If the element focuses *itself* the moment it mounts, a `ref` callback is the cleaner idiom and needs
no `queueTask`:

```typescript
<input mix={[ ref((el) => { if (el) { el.focus(); el.select() } }) ]} />
```

This is NOT the same as the rAF anti-pattern and should not be "fixed" into `queueTask`.

#### Where `queueTask` does NOT apply (avoid scope creep)

`queueTask` attaches to a Frame **render**. It cannot be used where there is no `handle.update()`:

- **Imperative DOM insertion** — `document.createElement('input')` + `cell.appendChild(input)` then
  `input.focus()` (e.g. `client-grid-inline-edit`, `list-name-edit`). The element is inserted
  synchronously; focus right after `appendChild` is correct. `queueTask` has no render to attach to.
- **Imperative class toggles** — `drawer.classList.toggle(...)` then `closeBtn.focus()`
  (`nav-toggle`). No Frame render; synchronous focus is correct.

#### Authority

Guide 05 §"DOM work with ref and queueTask" and the `Handle` type own the `queueTask` contract. The app rule is the phase guard: `handle.update()` is valid from an event handler or `handle.queueTask()`, never from setup or render.

#### App sites

`app/ui/appointment-grid.browser.tsx` uses `queueTask` for `startDraft`/`startEdit` focus. The `renameInputs.get(appt.id)` lookup inside `startEdit` stays valid because ref callbacks run during commit, before `queueTask`.

---

## Frame Layout, Targets, Flash, and Testing

**Consolidated:** 2026-12-17 from `frame-layout-and-testing.md`, `session-flash-frames.md`.

### What This Covers

Frame layout wiring and how to verify frame-rendered output. Read this when the task involves:

- Embedding a nested `<Frame>` panel inside a sidebar-layout page
- Registering frame targets as content-only vs full-shell
- A `<Frame>` reload ignoring a server-rendered `<input defaultValue>`
- Asserting on a frame-rendered fragment in a server test without a browser
- Timing an e2e click so it lands after the named frame is registered

For the navigation/forms contract, see the Frame Navigation section below. For the entry lifecycle, see the clientEntry Lifecycle section above.

**Re-validated:** 2026-12-15 at pin `v0.0.20261215-main-8c0f8106` (chapter 06 byte-identical md5 `c52b8f8b82413e447a0bee62c65286cf` across all retained installs; app drift: `AppointmentTitleAutocomplete` uncontrolled `defaultValue` fixed below). **2026-12-26 §07 re-audit:** `07-streaming-ui-with-frames.md` md5 `4ff1d4a55730911f8d250b104fe33e31` at `9ab112e2`; fixed stale reused `<input>`/`<select>` values on clear-link/reset frame navigation (`FilterAutoSubmit` uses `handle.frame.src`, report1 `data-report1-state`, `PageSizeSelectSync` resets select+cleared custom input) and restored `data-rmx-target` on report1/grid/dashboard/cancel/upload/page-size/breadcrumb controls.

### Frame Target Registration & Content-Only Panels

**Context:** Moving admin agent routes under `/admin` with a sidebar, embedding a nested "panel" frame that loads other admin pages. Two symptoms appeared in sequence: a duplicate MainNav navbar in the panel, then a duplicate sidebar.

A `<Frame name="X" src="/path">` fetches its content with `X-Remix-Target: X`. The sidebar layout (`createSidebarLayout`/`ShellOrFragment`) only renders a **fragment** when the incoming `X-Remix-Target` is in its registered set (`frameTarget` + `acceptFrameTargets`), or in `contentOnlyTargets` (which renders bare page content).

Three failure modes:

1. **Unregistered target → duplicate navbar**: Load `/admin/users` into a frame named `agent-events-panel`. The request carries `X-Remix-Target: agent-events-panel`, which isn't accepted → `isFrameRequest()` is false → `ShellOrFragment` renders `<Layout><Frame name={frameTarget} src={url}/></Layout>` (the frame target defaults to the top frame), so the full page (`Layout` with public `MainNav`) renders INSIDE the panel → a second navbar, because the URL re-enters the `admin-content` frame.
2. **Registered target → duplicate sidebar**: If you "fix" mode 1 by adding the panel name to `acceptFrameTargets`, the admin fragment includes the sidebar shell → the panel now shows a second sidebar (the host page already renders via `renderAdminPage` with the sidebar on the left).
3. **Frame-name collision**: `getNamedFrame(name)` resolves within the current document's runtime and falls back to the top frame. If a page living inside the `admin-content` frame embeds another frame ALSO named `admin-content`, sidebar `NavLink`s (target `admin-content`) resolve to the inner panel instead of the page frame.

#### Solution

##### Centralize frame names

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

##### Register panel targets as content-only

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

##### Every layout that can host a panel needs the target in its own set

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

##### Name no frame on a standalone page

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

##### Use unique names for nested panels

A frame nested inside the `admin-content` frame must have a DIFFERENT name than `admin-content`. Otherwise sidebar navigation (target `admin-content`) hits the inner panel frame.

##### Prefer panel navigation over whole-page navigation when streaming continues

If an action navigates the panel AND then continues streaming a workflow result into the same SSE connection, do NOT navigate the whole page — that tears down the connection and loses the result. Navigate the panel frame and let it reload on completion.

Use when embedding a nested `<Frame>` (panel) inside a page that already renders a sidebar layout, after changing a frame's `name`/`data-active-frame`/SSE navigate `target`, seeing a second navbar or second sidebar inside a frame, or sidebar navigation jumping into the wrong (inner) frame.

#### A nested `<Frame>` inside a fragment-hydrated frame never registers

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

### Frame Input Value Preservation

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

#### Why the input keeps its value

`frame.ts` installs frame HTML with `diffNodes` from `@remix-run/component` `src/runtime/diff-dom.ts`, whose `shouldPreserveLiveAttribute`/`shouldPreserveInputValue` keep a text input's live `.value` over the server's `value` attribute. Client-side re-renders go through `src/runtime/vdom.ts` + `src/runtime/vnode.ts` (re-checked at source `9ab112e2`: #12429/#12435 folded `reconcile.ts`/`core/props.ts` into `vdom.ts`; keyed children use `patchKeyedChildren` with an in-order fast path plus single-pass matching, then a host node of the same `kind`/`type` is reused; `patchHostProps` skips unchanged props and only sets the `defaultValue` *property* when it changes). **Net effect:** after a frame navigation that re-renders an uncontrolled `<input defaultValue={...}>` with a different value, the input keeps its old text. Verified empirically (`sameNode === true`, stale `value` attribute).

**Current app rule — keep the link/frame-targeted and re-apply the server value after reload (2026-12-26 §07 re-audit).** Every fragment control stays in its frame: never drop `data-rmx-target` on clear/reset links (a full document load tears down the surrounding page/agent panel). On `reloadComplete`, read the server's value from the destination URL/state, not from the reused input's live `.value`:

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

#### `@remix-run/ui/autocomplete` inside frame-reloaded content (audited 2026-12-15)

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

### Verifying Frame-Rendered HTML in Tests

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

### Hydration Ordering — Frames Register Before Client Entries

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

### Frame-shell page duplicates the top-level Layout's breadcrumb

#### Problem
A route that renders its own frame shell (a custom layout with a sidebar + a `<Breadcrumbs>` in the content pane) **also** gets a breadcrumb from the top-level `Layout`. `app/ui/layout.tsx` renders breadcrumbs for every path *except* the hardcoded `/admin` and `/ai` prefixes:

```tsx
{currentPath.startsWith('/admin') || currentPath.startsWith('/ai') ? null : (
  <Breadcrumbs items={getBreadcrumbs(currentPath)} />
)}
```

So on a **full GET** of such a page (e.g. `/lists`) the breadcrumb is emitted twice: once by the outer document `Layout`, once inside the shell's content. They stack, so the page name appears as two near-identical headings. (Count `aria-label="Breadcrumb"` in the rendered HTML to confirm — it should be `1` for a normal page and `2` for a duplicated shell page.)

The shells already hand-suppress `/admin` and `/ai` because those shells render their own breadcrumb; the list is not extensible, so any *new* frame-shell route silently duplicates.

#### Solution
Keep the shell's breadcrumb (it must persist across frame navigations), and register the new route in the top-level `Layout`'s suppression list:

```tsx
{currentPath.startsWith('/admin') ||
currentPath.startsWith('/ai') ||
currentPath.startsWith('/lists') ? null : (
  <Breadcrumbs items={getBreadcrumbs(currentPath)} />
)}
```

Do **not** fix it by deleting the shell's breadcrumb: `Layout` is the document shell and is not re-rendered on frame (`X-Remix-Target`) navigations, so the shell's breadcrumb is the only one that survives in-page navigation. Suppress the top-level one instead.

This is the mirror of the Frame Layout, Targets, Flash, and Testing section above: flash needs its own banner *in* the fragment because fragments bypass the top-level `Layout`; breadcrumb is rendered *by* the fragment, so the top-level `Layout` must be told not to also render it.

#### When to Use
- A frame-shell page (custom sidebar/layout, e.g. `/lists`, a new admin-like section) shows the page name twice on first load.
- Adding a new route that renders its own breadcrumb inside a frame shell — register it in `layout.tsx` pre-emptively.
- `aria-label="Breadcrumb"` appears twice in a full-GET render of a shell page.

---

### session.flash in Remix 3 Frame Apps

**Extracted:** 2026-08-24
**Updated:** 2026-11-17 — one owner per response (`FlashFragment`), typed `FLASH_KEYS` helpers + source guard, and the success live region (`FlashAnnouncer`).

#### Problem

`session.flash(key, value)` is the idiomatic one-shot message channel for a PRG form, but in a frame-based Remix 3 admin app two non-obvious things break it:

1. **The message is consumed but never displayed.** The banner lives in `app/ui/layout.tsx`'s top-level `Layout`. Admin and editor pages render as **frame fragments** — not the top-level `Layout` — so a flash set by a redirect is consumed on the next frame fetch and silently dropped unless the fragment renderer surfaces it. Two categories hit this: the **sidebar shell** (`app/ui/sidebar-layout.tsx`) and a **dual-render page's fragment branch** (e.g. `renderVerwaltungPage`'s `isFrame` branch, `SettingsView`'s `isFrame` branch, `renderAppointmentsNewPage`'s frame branch). A renderer that is added or rewired without the banner silently drops it again; the lists editor shell (`app/ui/lists-layout.tsx`) was one such gap long before its mutations used a flash.

2. **Tests read an empty session.** The session cookie value is a **signed** session id (`sessionCookie.serialize(sid)` → `session=<signed>`), not the raw id. `sessionStorage.read` expects the **raw** id, so `cookie.split('=')[1]` (which returns the signed value, truncating on any `=`) reads the wrong file → empty session → no flash. As of the session-middleware cookie-lifetime change (#11857), a cookie with a configured lifetime (`maxAge`/`expires` — this app's 30-day `sessionCookie`) stores a **signed JSON envelope** `{"value":"<sid>","expires":<ms>}`; the raw id is the envelope's `.value`, and a cookie without the envelope is treated as expired, starting a new session.

#### Solution

##### 1. One owner per response: `Layout` or `FlashFragment`

Surface `session.get('error' | 'success')` from exactly one component per response:

- **Document layout** (`app/ui/layout.tsx`): `<FlashBanner />`.
- **Every fragment renderer**: wrap the content in `FlashFragment` (`app/ui/flash-fragment.tsx`). It always renders one keyed slot `<div data-flash-slot data-rmx-key="flash" style="display: contents">` around the optional `<FlashBanner compact />`; the banner itself is rendered only when the request has an `X-Remix-Target` and is not an inlined SSR subrequest, so a document POST re-render (where the shell is embedded in `Layout`) renders no second banner. Keep the slot in **every** fragment render (including when no flash is pending): frame DOM reconciliation pairs unkeyed siblings positionally, and inserting a new leading banner div replaced the whole page subtree (lost nested scroll/focus/component DOM). Owners: the sidebar shell (including its content-only branch for agent-panel pages), the lists shell (`app/ui/lists-layout.tsx`), `renderVerwaltungPage`'s fragment branch, `SettingsView`'s `isFrame` branch, `renderAppointmentsNewPage`'s frame branch, and `AppointmentPage`'s `isFrame` branch.
- Do **not** render `<FlashBanner compact />` by hand at a new render path; use `FlashFragment`. The fragment paths are pinned by `app/frame-targets.test.ts` ("surfaces a session flash in every fragment render path exactly once" + keyed slot assertions in both flash and no-flash fragments) — an unwrapped renderer returns a fragment without the message.

##### 1a. An inlined (SSR-resolved) frame must not repeat the document flash

Since preview build `3273a048` (#12153) `render()` waits for the **shell** chunk before its middleware returns. The blocking self-relay `<Frame>` therefore resolves its internal subrequest *before* the outer session middleware saves — and clears — the flash, so the inlined fragment reads it too and a full-document GET rendered the banner twice: once in the document `Layout`, once inside the shell (`/admin/users`, `/appointments/new`).

The renderer marks its own frame subrequests with `X-Remix-Top-Frame-Src` (the enclosing document URL); a browser frame navigation sends `X-Remix-Frame`/`X-Remix-Target` but never that header. `FlashBanner` skips the banner when `currentRequestIsInlinedFrame()` (`app/utils/frame-target.ts`) is true, so exactly one banner survives per response regardless of stream timing: a document render (any method; blocking or streaming shell) surfaces it through the document `Layout` and keeps inlined fragments silent, while a browser frame navigation surfaces it through `FlashFragment`. `FlashFragment` also skips the banner when the request has no `X-Remix-Target`, which covers the document POST re-render where the shell is embedded in `Layout`.

Guards: `app/ui/sidebar-layout.test.ts` (full document exactly once; the renderer's internal header set renders no banner; POST re-render exactly once), `app/actions/appointments-new/controller.test.ts` (full document exactly once with a blocking page frame), and `app/frame-targets.test.ts` (a seeded flash renders exactly once for every PRG fragment path).

##### 1b. The in-frame PRG follow must run outside the session middleware

`frameRedirects()` re-fetches the redirect destination as a new request. If it sits **inside** `session()`, the session middleware has not persisted the flash yet (it saves when the outer response unwinds), so the follow re-reads the pre-redirect session and the flash is silently dropped. Put `frameRedirects()` before `session()` in the middleware stack (`app/middleware/root.ts`). The follow's own session read then finds the stored flash, and its response clears it.

The reorder also puts the follow **after** the redirect's session save, so it must inherit the redirect's `Set-Cookie`: carry those cookies into the follow request (session ids can rotate) and re-emit them on the final response, which replaces the 302. `app/middleware/frame-redirect.ts` does both.

The in-memory test store does **not** hide the ordering bug: `createMemorySessionStorage` snapshots `session.data` and returns a fresh `Session` on read, like the fs store. What hid it was tests that only inspected the saved flash after the request (e.g. `readSuccessFlash()`): the POST still saves the flash, so they pass even when the followed fragment never rendered it. Assert the followed fragment's HTML instead — `app/actions/settings/controller.test.ts` does.

##### 1c. Announce the flash to assistive technology

The two tones need different mechanisms:

- **Error**: the visual banner renders `role="alert"` + `aria-atomic="true"`. An alert is announced when it is inserted by a frame swap and (in practice) when it is parsed on a PRG document load.
- **Success**: no live role on the visual banner. A `role="status"` element created together with its content inside a frame swap is a *new* live region, which screen readers do not announce. Instead, `FlashAnnouncer` (`app/ui/flash-announcer.browser.tsx`) is mounted once in `app/ui/document.tsx`, renders a persistent `[data-flash-status]` `role="status" aria-live="polite" aria-atomic="true"` region outside every frame, and mirrors success banners into it: an initial scan after hydration (PRG document load) plus a filtered `MutationObserver` (frame swap, text change). It skips `data-flash-tone="error"` so the alert is not announced twice. The observer is scoped to `[data-page-scroller]` (where frame content renders, matching `GridStatusAnnouncer`), so chat/typing mutations stay off this path; the initial scan covers the document `Layout` banner outside the scroller.
- Do **not** give the success banner its own `role="status"`/`aria-live`; it double-announces with the persistent region. Do not drop the initial scan: a PRG destination with a success flash would otherwise never be announced.
- **No-JS tradeoff**: without JavaScript the persistent region is never filled, so a success flash is visible but not announced (the page load is the only cue); error banners still use `role="alert"`. A no-JS screen-reader requirement would need a separate fallback.
- Guards: `app/ui/flash-announcer.test.browser.tsx` (initial, frame-swap insertion, text change, error skip, unrelated mutation inside the scroller), `app/ui/layout.test.ts` pins `role="alert"`, `data-flash-tone`, and the `[data-flash-status]` region, and `app/actions/settings/settings-flash-announcement.test.e2e.ts` drives a real in-frame page-size PRG and asserts the region fills after hydration (the seam direct rendering cannot cover).

##### 1d. Single-source the flash vocabulary

`app/utils/flash.ts` owns `FLASH_KEYS` (`error`, `success`), `FlashTone`, `readFlash`, and the write helpers `flash`/`flashError`/`flashSuccess`. `app/middleware/session.ts` passes `FLASH_KEYS` to `mergeSessionWrites`, so the banner, the merge, and the write sites cannot disagree: a key outside the list is silently dropped by the merge (the old `reset`/`verified` bug), and a bespoke key never renders. `app/utils/flash.test.ts` has a source guard that fails if production code calls `session.flash()` directly — write through the typed helpers.

##### 1e. Addressed one-shot messages for sibling-frame races

Ordinary flash is a **broadcast** owned by the first response that renders `FlashFragment`. When several sibling frames load after a PRG (or a frame mutation targets one row's button while another frame reloads), the wrong frame can consume the message and the intended one never sees it. For item-specific feedback use the addressed mailbox rather than `session.flash()`:

- Writer: ``context.flashUntilRead.set('row-status:' + id, error)`` before redirecting (add the frame target to the key when a row can render in more than one frame).
- Consumer: read only in the target frame's **GET** render path — ``let error = s.parseSafe(schema, context.flashUntilRead.get('row-status:' + id))``. Never read it on the mutation response; `get()` consumes the value (`unset`).
- Values live under `flashUntilRead:`-prefixed **ordinary** session keys (`app/middleware/flash-until-read.ts`), not the session's flash maps. `flashUntilRead()` is wired right after `session()` in `app/middleware/root.ts` (also inside `exceptMetrics()`).
- **Prefetch GETs preserve addressed messages (2026-12-26).** A speculative `X-Remix-Prefetch: true` GET is a real request through the consumer's render path; `flashUntilRead()` builds a `preserve: true` reader so `get()` returns the waiting message without `unset()`ing it. When any preserved lookup found a message, the middleware wraps the response with `X-Remix-Prefetch-Flash: true` (same marker as pending broadcast flash), so `app/assets/frame-prefetch.browser.ts` discards the fragment and the real navigation re-fetches and consumes it. This is what makes admin lists/clients/wägen grids safe to prefetch their own GET paths while undo/focus mailboxes are pending. Guard: `app/middleware/flash-until-read.test.ts` §"preserves an addressed message across a speculative prefetch GET and discards that response".
- `mergeSessionWrites` takes `consumePrefixes: [FLASH_UNTIL_READ_PREFIX]`: an unrelated frame's save preserves the key, and a stale consumer's `unset` cannot erase a newer message written concurrently (same consumed-vs-newer rule as `flashKeys`). A message no consumer ever reads stays in the session until that consumer next renders, so key tightly (frame target + row id) and never build the prefixed key by hand; `app/utils/flash.test.ts` guards both `session.flash()` and raw prefixed keys.
- Guards: `app/middleware/flash-until-read.test.ts` (unit round-trip/consume/falsy values, missing-session throw, sibling-frame save + targeted consume, prefetch preservation + marked response, concurrent newer-write survival) and `app/utils/session-storage-merge.test.ts` (merge cases).

##### 2. Read the flash in tests via the parsed session id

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

#### When to Use

- A PRG form in a frame-based Remix 3 admin app where the error/success flash never appears after a redirect.
- One sibling frame's message vanishes or appears in the wrong frame after a PRG/parallel frame reload: use `context.flashUntilRead.set()/get()` keyed by frame target + row id; read only on the target's GET path.
- Adding a new fragment renderer or changing which component owns the flash: wrap the content in `FlashFragment`; never render `<FlashBanner compact />` by hand at a new path.
- You need a new flash tone/key: add it to `FLASH_KEYS` in `app/utils/flash.ts` and write through `flash`/`flashError`/`flashSuccess` (the source guard rejects a bare `session.flash()` call).
- Writing a test that asserts a `session.flash` value — unwrap the signed cookie with `readSessionId` first.
- Debugging an assertion like `flash error should be set` failing with `session.get('error') === undefined`.
- An in-frame PRG flash never renders after a redirect: check `frameRedirects()` sits outside `session()` (and that the follow inherits the redirect's `Set-Cookie`).
- A success flash is visible after an in-frame PRG but a screen reader does not announce it: check `FlashAnnouncer` is mounted in `app/ui/document.tsx` and the success banner carries `data-flash-tone="success"`; error banners must keep `role="alert"`.
- A full-document GET shows the flash twice (once in the page chrome, once inside a blocking shell): the fragment the renderer inlined must skip it — check `FlashFragment`'s `X-Remix-Target`/`currentRequestIsInlinedFrame()` gate and the document `Layout` ownership.

---

## Frame Navigation, Views, Forms, and Lazy Frames

**Consolidated:** 2026-12-17 from `frame-navigation.md`, `frame-form-action-get-route.md`, `frame-server-view-switching.md`, `lazy-frames.md`; 2026-12-23 absorbed `remix3-client-entries/frame-prefetch-cache.md`.

**Guide 06 re-audit:** 2026-12-17 at preview release `v0.0.20261217-main-9514c0df` / source `9514c0df`; top-frame reconciliation, `data-rmx-key`, and canonical `data-rmx-reset-scroll/focus="manual"` notes refreshed. 2026-12-26 at `9ab112e2`: chapter unchanged (md5 `2f0392ba974388fc239f2c5116071f75`); fixed four app drifts (stable keyed flash slot so a leading flash banner no longer shifts frame DOM matching, `data-rmx-key` on record-switching edit/create panels, `inPlaceFrameFormAttrs` on in-place mutation forms, and addressed `flashUntilRead` preservation during prefetch). 2026-12-27: absorbed `.claude/skills/remix3-frame-reconciliation` (the keyed-slot/`data-rmx-key`/manual-reset/reused-control rules above are the consolidated source).

**Guide 07 re-audit:** 2026-12-26 at `9ab112e2` (`07-streaming-ui-with-frames.md`, md5 `4ff1d4a55730911f8d250b104fe33e31`; byte-identical across all six retained 20261221 installs and differing from the 2026-12-15 audit's old chapter 06 only by #12578 prose tightening/warning promotion and #12585 renumbering). Fixed stale reused form controls (`FilterAutoSubmit` reads `handle.frame.src` on `reloadComplete`, report1 applies `data-report1-state`, `PageSizeSelectSync` re-applies `data-current-page-size`), restored missing `data-rmx-target` on fragment controls (report1 sort/row/pagination/clear, Verwaltung clear/cancel links, admin/Verwaltung dashboard cards, sidebar breadcrumbs, webhook composer, upload/uploadnew forms, page-size forms), added GET twins `appointmentsNew.destroyResolve` + admin/verwaltung/notifications `pageSizeResolve` (removing their route-contract exemptions) and `notificationsContent` to `IN_FRAME_REDIRECT_TARGETS`. Pass frame targets to browser-renderable components as server-controller props (`frameTarget`) instead of calling the server-only `getSelfFrameTarget()` inside them: hydrated SSR/client render differences would drop the attribute. Guards: `app/frame-navigation-targets.test.ts`, `app/actions/verwaltung/report1-filter-sync.test.e2e.ts`, `app/actions/admin/admin-page-size-sync.test.e2e.ts`, extended uploads/messages UX and filter-autosubmit browser tests.

**Chapter 14 cancellation revalidated (2026-12-27 at `9ab112e2`):** `attachFrameCommitToCachedResponse()` now binds a cached prefetched response body to the navigation `options.signal` through `cancelBodyOnAbort()` (`app/assets/frame-response.browser.tsx:226-239,307-324`). The prefetch cache stores a detached clone, so unlike the fetch-managed resolver path there is no fetch consumer whose abort tears the body down; without this binding a superseded/disposed navigation left the warmed stream undecanceled. Guards: `app/assets/frame-response.test.browser.ts` §"attachFrameCommitToCachedResponse cancellation", plus the existing prefetch-cache abort tests. Other frame-resolution cancellation seams are unchanged: discarded outcomes cancel the response body before replacing it, the request manager keeps a shared fetch alive while a consumer remains and aborts it when the last leaves, and server frame subrequests inherit the enclosing request signal.

### What This Covers

The frame-navigation contract and its escape hatches. Read this when the task involves:

- The always-loaded client runtime and what removing `entry.tsx` actually changes
- Rendering a route differently inside a frame to avoid a double-load crash
- Form submissions in frames on post-#11668 builds and the `data-rmx-*` form attributes
- The client `resolveFrame(src, options)` signature and building non-GET request bodies
- `data-rmx-document` escapes for binary downloads and cross-section links
- `data-rmx-history` push/replace control
- `data-rmx-key` container resets and manual reset attributes (guide 06)
- Nested-frame POST/redirect/GET and the `frameRedirects()` middleware

For the entry's mount lifecycle, see the clientEntry Lifecycle section above. For frame-target wiring, see the Frame Layout, Targets, Flash, and Testing section above.

### Client Runtime Is Always Loaded

`app/assets/entry.tsx` (which calls `run({ resolveFrame })`) is **not** user code you toggle per page — it is the framework client runtime, and `app/ui/document.tsx` injects its `<script>` on **every** `Document` page, including pages rendered through plain `Layout` (which also passes through `Document`). Consequences:

- The frame-navigation interception, DOM swap, and hydration/reconciliation engine are **always present** once any page loads — even if that page has zero `clientEntry` components. SSR renders the full HTML; the runtime merely enhances it.
- Removing `entry.tsx` (from a page or from the asset pipeline) does **not** make that page "more SSR" — it reverts it to a no-JS page where forms/links fall back to full-document navigations (native browser behavior). Only client enhancement is gone; the server render is unchanged.
- "SSR vs client" is therefore not a global toggle. SSR is the default render path for every request; `clientEntry`/frame-nav are opt-in enhancements layered on top. Reserve `clientEntry` for genuine UX gaps (live regions, drag, focus management after swap), not SPA-style rendering.
- For cross-boundary transitions where the frame runtime must NOT intercept (uploads, downloads, login, public booking, cross-section links), use `data-rmx-document` (below) — do not disable the runtime.

### Frame Direct Render — Avoid Double-Load Crash

**Context:** A route living inside a Remix 3 `<Frame>` must render differently depending on how it is reached, or it will produce a nested Frame shell that crashes the browser.

When a Remix 3 route is backed by a `<Frame>` (via `ShellOrFragment` in a sidebar layout), a full-page GET renders `<Frame src={url} />`. The Frame then fetches the same URL. On the second request, `ShellOrFragment` detects `X-Remix-Target` and returns just the content fragment. But this double-load (shell → Frame fetch) can crash the browser when the route has heavy rendering, inline scripts, or complex state — the outer shell loads resources, then the Frame loads duplicate resources.

Branch in the route's `index` action: detect whether the request is a frame fragment (has `X-Remix-Target`), and if not, render the full page directly without going through `ShellOrFragment`'s Frame wrapper.

```tsx
import { Layout } from '../../ui/layout.tsx'
import { AdminLayout, renderAdminPage } from '../../ui/admin-layout.tsx'
import { frames } from '../../routes.ts'

async index(context) {
  // ... load data ...

  let isFrameRequest = context.request.headers.get('X-Remix-Target') === frames.adminContent
  if (isFrameRequest) {
    // Fragment mode: just the content (sidebar + page) — used by data-rmx-target navigation
    return renderAdminPage(context.render, 'support',
      <MastraChatPage messages={chatMessages} threadId={threadId} error={error} />
    )
  }
  // Full page mode: no Frame wrapper — avoids double-load crash
  return context.render(
    <Layout>
      <AdminLayout activeItem="support">
        <MastraChatPage messages={chatMessages} threadId={threadId} error={error} />
      </AdminLayout>
    </Layout>,
  )
}
```

Use when a route rendered inside a `<Frame>` with `data-rmx-target` navigation crashes/slows or duplicates resources on full-page navigation.

### Form Submissions in Frames (post-#11668)

**Context:** Migrating a render-on-error CRUD form into the admin sidebar Frame. Historically, form validation errors caused 404 GETs because the 400 HTML response created a `<Frame>` that fetched the POST URL.

**Version alert:** As of `fa6e26f90` (#11668, merged to upstream main 2026-08-12), POST forms are **intercepted by the Frame runtime like links** when `run({ resolveFrame })` is active. Make the server-rendered form frame-aware; no client-side code is needed.

```tsx
// Non-GET form: reloads the referenced frame with the submitted data
<form method="post" action="/resource" data-rmx-target="lists-content">
  <CsrfTokenInput />
  <input type="hidden" name="_method" value="DELETE" />
  {/* ... fields ... */}
  <button type="submit">Delete</button>
</form>

// GET form (filter/search): behaves like a link — browser serializes
// successful controls into the destination URL, frame reloads natively
<form method="get" action="/list" data-rmx-target="lists-content">
  <input name="q" />
  <button type="submit">Search</button>
</form>
```

Key facts (post-#11668):

- `data-rmx-document` opts the form back out to a normal document navigation.
- **Every same-section link/form rendered inside a fragment needs `data-rmx-target`**; without it the runtime falls back to the top frame and replaces the whole document. Use `getSelfFrameTarget()` in server-only UI, or pass `frameTarget` from the controller into browser-renderable components (`AdminDashboardContent`, `VerwaltungDashboardContent`, `PageSizeControl`, `WebhookComposer`) — calling the server-only helper inside a clientEntry render makes SSR emit the attribute while browser hydration drops it. Covered by `app/frame-navigation-targets.test.ts` (dashboard cards, report1 sort/row/pagination/clear, Verwaltung clear/cancel, breadcrumbs, upload/uploadnew, page-size, webhook composer); deliberate exceptions are the appointment sidebar's cross-section nav links and native logout form.
- `data-rmx-src="/frame"` overrides the URL resolved into the frame while the form `action` stays the navigation destination.
- `data-rmx-reset-scroll="manual"` preserves scroll position on push/replace. Since #11989 it does not survive traversal (Back/Forward forces `after-transition`), and the runtime reset still only scrolls the document — see `references/remix3-css-and-layout/css-and-layout.md` for nested containers.
- `data-rmx-key` forces a container and its client-entry state to be replaced when the key changes instead of reconciled in place (guide 06 §"Client navigation"). `app/ui/appointment-sidebar.tsx` keys its picker form by `year-week-resource_id` so the target frame's `<select selected>` values refresh rather than keeping the preserved live input; `app/actions/appointment/controller.test.ts` pins the attribute. Give other record-switching containers a `data-rmx-key` when user-edited DOM state must reset across records; ordinary navigation preserves unrelated DOM, scroll, and client state by design. The 2026-12-26 §06 re-audit found the new shared edit/create panels were missing it: switching rows while a panel stayed open preserved typed drafts and validation state across records. Keys now sit on the panel wrappers in `app/actions/client/page.tsx`, `app/actions/client/service-page.tsx`, `app/ui/admin-users-page.tsx`, `app/ui/admin-lists-page.tsx`, `app/ui/admin-offerings-page.tsx`, `app/ui/admin-offering-configs-page.tsx`, `app/ui/admin-appointments-page.tsx`, `app/ui/admin-resources-page.tsx`, and both `app/ui/admin-webhook-requests-page.tsx` panels (`webhook-edit-<id>` / `webhook-view-<id>`). Remember a `data-rmx-key` inside a clientEntry boundary is not read for boundary matching — the boundary key is only module URL + export name: put it on the server-rendered wrapper around the entry. Reproduce transfer with two records: fill a dirty draft in record 1, click edit on record 2 (accepting the dirty-form dialog), and assert inputs show record 2's values and no `aria-invalid`. Guards: `admin-users-form.test.e2e.ts`, `client-edit-form.test.e2e.ts`, `lists-ux.test.e2e.ts`, and markup assertions in `admin-users.test.ts` / `admin-lists.test.ts`.
- **Frame DOM matching is positional for unkeyed siblings — keep a stable flash slot (2026-12-26 §06 re-audit).** `diff-dom.ts` matches unkeyed elements by tag/identity at the same cursor position; inserting a new leading sibling shifts every later sibling and replaces the page subtree (losing nested scroll, focus, and DOM identity). A frame response that gained a flash banner did exactly that, replacing `[data-grid-scroll]` and resetting a scrolled grid to 0 even with `data-rmx-reset-scroll="manual"`. `app/ui/flash-fragment.tsx` now always renders a keyed `<div data-flash-slot data-rmx-key="flash">` (`display: contents`) in every fragment render, with `<FlashBanner compact />` inside only when it applies. `app/frame-targets.test.ts` pins the slot in flash and no-flash fragments; `admin-grid-scroll.test.e2e.ts` pins preserved scroll on a frame row delete. The same mechanism is why `data-rmx-key` must also be used whenever record-switching siblings can change tag/position.
- **In-place mutation forms opt out of both resets through `inPlaceFrameFormAttrs`.** Guide 06 §"Client navigation" asks for `data-rmx-reset-scroll="manual"` and `data-rmx-reset-focus="manual"` on in-place forms (favorite toggles, row deletes, undo restores). `app/utils/frame-target.ts` exports `inPlaceFrameFormAttrs`; the 2026-12-26 audit applied it to every row/selection mutation form (client/service grids, admin users/lists/messages/offerings/offering-configs/appointments/resources/webhook-resend/chatlog/uploads/uploadnew deletes, the shared undo notice + inline undo notice forms, `/lists` sidebar copy/delete/restore, and the uploads bulk-delete form). Keep filter/search GET forms on the default reset; `app/ui/page-scroll-reset.browser.tsx` mirrors the runtime submitter→form lookup, so a form-level attribute covers its submit buttons.
- Submitter overrides (`formmethod`, `formenctype`, `formtarget`) take precedence.
- **Frame reconciliation preserves live form-control values.** Reused `<input>`/`<select>` nodes keep the previous user-visible value over the new response's `defaultValue`/`selected`; a frame-targeted clear/reset link or URL change must re-apply the server value in `reloadComplete` (read `handle.frame.src` or a server-emitted state attribute, never trust `input.value`) — see the Frame Layout, Targets, Flash, and Testing section above. `FilterAutoSubmit`, `Report1FilterAutoSubmit`, and `PageSizeSelectSync` own the current app seams.
- **Mutation paths that become a frame `src` need a same-path GET twin** (`*Resolve`) and route-contract cover; `/appointments/new/:id` (`appointmentsNew.destroyResolve`) and the admin/verwaltung/notifications `page-size` routes are the latest. `frameRedirects()` follows same-section PRGs for the six targets plus `notificationsContent`.
- The `resolveFrame` client resolver must forward `formData`/`method`/`encType` (see the next section).
- The server action must return a frame fragment (or redirect) so the targeted frame renders correctly.

#### Detached submitters: #11987 + #12391

#11987 ("resolve form navigation when submitter is detached before navigate fires"; installable build `48b54a55`) indexes pending submissions by form **and** submitter, so `getSourceForm` can resolve a button whose `.form` is `null` once it has been detached. The submitter index is populated inside `onFormData`, which must ignore `formdata` snapshots taken by user submit handlers while accepting the native post-dispatch snapshot. Since #12391 the guard checks the submit event's `currentTarget` rather than its `eventPhase`: `if (event.currentTarget !== null || event.defaultPrevented) return` (`frame.ts:2773` at `d0a8767a`), because Firefox could retain a nonzero `eventPhase` after native submit dispatch ended. This preserves form, submitter, native `FormData`, and submitter overrides even when the submitter is removed before `navigate`.

Probe history: Firefox (Playwright build 142, 2026-10-15) previously fired native `formdata` while the submit event was still at **AT_TARGET (eventPhase 2)**, so the old `eventPhase` guard discarded the snapshot and a detached-submitter GET form fell through to a full document navigation. #12391 fixes that path; `app/actions/admin/frame-form-detached-submitter.test.e2e.ts` now asserts the in-frame reload on both Chromium and Firefox instead of keeping a Firefox smoke-only branch.

### Client resolveFrame Signature (ResolveFrameOptions)

**Context:** The `entry.tsx` client asset implements `resolveFrame` (passed via `run({ resolveFrame })`) so the Frame runtime can fetch frame content on the client. This signature is version-pinned and breaking — upgrading the pinned Remix build to post-#11668 requires the options-object form or `npm run typecheck` fails.

**Since the `b4a0aa9a` pin the app delegates request construction to `defaultResolveFrame` (remix #12249).** `app/assets/frame-response.browser.tsx` calls `defaultResolveFrame(url.href, options, { fetch })`; the vendor default owns form encoding, `Accept`, `X-Remix-Frame`/`X-Remix-Target`, `Content-Type`, `same-origin` mode, hash stripping, and 5xx/non-HTML-3xx/4xx rejection. The app-only policy lives in the `fetch` override (one-shot `X-Agent-Prefill`, `cache: 'no-store'`) and in the exported `classifyFrameResponse(response, { target, mode })`, which is total over every response:

| Response | Navigation outcome | Prefetch outcome |
| --- | --- | --- |
| `redirected` + target | `document-navigation` (`window.location.assign(response.url)`) | `navigated` (no side effect) |
| `401` (any body) | `login` | `navigated` |
| `5xx` (any body) | `recovery-card` | `navigated` (never warmed) |
| HTML `3xx`/`4xx` | `render` | `render` (validation fragments are warmable) |
| 2xx non-HTML, or non-HTML `3xx`/`4xx` | `non-html-error` (console report + card) | `navigated` |
| 2xx HTML / missing Content-Type | `render` | `render` |

Key facts:

- **`defaultResolveFrame` rejects before the app policy can see the response.** It throws a plain `Error` for every `5xx` and every non-HTML `3xx`/`4xx`, carrying only status/statusText. The app's `fetch` override keeps a reference to the response it returned, and the `catch` calls `classifyFrameResponse` on that captured response. Fixing this by parsing the error message would be fragile; keep the capture.
- **Deliberate in-frame error pages must not return 5xx.** `classifyFrameResponse` discards every 5xx body in favor of the recovery card before the frame can render it. A controller that renders a real inline error state (upstream unavailable, form-level upstream failure) must use a non-5xx HTML status for frame-targeted requests, e.g. `status >= 500 && isFrameTargeted(context.request, frames.adminContent) ? 200 : status`, while keeping 502 on the full document. Regression: `/admin/clients-service` in `app/actions/client/service-controller.tsx`, `service-controller.test.ts`, and `service-unavailable.test.e2e.ts`.
- **A rejecting response is already fetched but not consumed.** Returning the recovery card or error card discards it; do not return that `Response` as frame content.
- **Prefill consumption stays app-owned.** The header is injected in the `fetch` override (base64 JSON). It is deleted after an accepted `response.ok` navigation only; a prefetch and every 4xx/5xx keep it for the real navigation.
- **Cross-origin *sources* still document-navigate** via `isSameOriginFrameSource` before delegation. Cross-origin *redirects* are now rejected by the vendor's `same-origin` fetch mode (a network error surfaced on the runtime error channel) instead of being followed when CORS allowed it. No app route redirects a frame cross-origin; the redirects that matter (`/auth/login`, cross-section PRG) stay same-origin and still hit the `response.redirected` bail.
- `ResolveFrameOptions` exposes `target`, `formData`, `method`, `encType`, `signal`, `navigationType`, and `from` — no positional args. Since #12306 the old `transition` field is gone: `navigationType` is the effective history behavior (`push`/`replace`/`traverse`/`reload`), `from` is the original `NavigationHistoryEntry`, and both are absent for independent loads and reloads.
- The runtime does **not** decode `_method`; the `methodOverride()` middleware in `app/middleware/root.ts` stays responsible for that. (Since upstream #11607 the app's hand-rolled `app/middleware/render.tsx` was replaced by the conventional `render({ assets })` from `remix/middleware/render`.)
- Returning a `Response` directly (instead of a `FrameContent` fragment) remains the supported path for streaming SSE/agent frames; the error-card outcomes still return `FrameContent`.
- Since #11607 the server `resolveFrame` lives in the conventional render middleware (`@remix-run/render-middleware/dist/lib/render-ui.js`): it forwards `X-Remix-Frame`/`X-Remix-Target`/`X-Remix-Top-Frame-Src`, strips hop-by-hop and `sec-fetch-*` headers, and always re-fetches the frame src with **GET** — `formData`/`method`/`encType` remain client-side `ResolveFrameOptions` concerns only.

Tests: `app/assets/frame-response.test.browser.ts` covers delegation (headers/mode/URL), encoding parity, the 401/5xx/4xx/prefetch table on `classifyFrameResponse`, prefill injection/consumption, and the never-settling navigated outcomes.

Use when `npm run typecheck` reports `ResolveFrame`-related errors after bumping the pinned `remix` build, writing a custom client `resolveFrame`, debugging missing request bodies on non-GET frame navigations (urlencoded forms silently losing data), or when the resolver's encoding drifts from the runtime default after a pin bump.

### Same-Document View Transitions Around Frame Commits — `defaultResolveFrame` Commit Hook

**Context:** Wrapping a frame swap (`frame.reload()`, link/form navigation) in `document.startViewTransition()` so changed rows/cards cross-fade or move. Checked 2026-11-17 (`@remix-run/component` 1.2.0); re-pinned 2026-12-05 at `v0.0.20261210-main-d0a8767a` (source `d0a8767a`; `@remix-run/component` 1.4.0 is byte-identical to 1.3.0, with no commit-hook API change).

The public `FrameHandle` surface still exposes only `src`, `reload()`, `replace()`, and two lifecycle events (`remix/src/component/README.md` § Frame Handles):

- `reloadStart` — a `FrameReloadStartEvent` (request details plus a `finished` promise) dispatched when a direct reload begins, before the fetch (`notifyReloadStart` called at `@remix-run/component/src/runtime/frame.ts:878`; definition at `:767`); inherited reloads start at `startInheritedReload` (`:912`) and dispatch at `:945`.
- `reloadComplete` — dispatched when the active reload settles, including cancellation/failure (`:976` via `finishReload` at `:970`/`completeInheritedReload` at `:965`). Since #12183 a superseded direct reload finishes aborted without a `reloadComplete`; each direct reload gets its own `reloadStart`, and the newest one receives the completion.

Initial lazy-frame viewport loads and viewport retries do **not** dispatch a `reloadStart`/`reloadComplete` pair; only explicit and ancestor-driven reloads do (see `references/remix3-frame-cliententry/frame-cliententry.md`).

Lifecycle events still cannot bracket the DOM commit, but since **#12249** there is a supported commit hook — on `defaultResolveFrame`, not on `FrameHandle`/`reload()`:

- `defaultResolveFrame(src, options?, overrides?)` is exported from `remix/component`; `overrides.commit(commitFrame, { to, response, signal })` wraps rendering. `commitFrame()` starts the default commit once and resolves after the update, including history URL, scroll, focus, and followed redirects. Wrap it in `document.startViewTransition(commitFrame)` for a same-document transition.
- `to` is the resolved destination after redirects; `options.navigationType`/`options.from` still describe the original navigation (redirects preserve the original entry). The callback's `signal` covers cancellation/supersession; a callback that returns or throws without calling `commitFrame()` falls back to the default commit, and callback errors reach the runtime's error channel.
- Return the response directly from the resolver: the callback is keyed by that `Response` identity, so cloning or replacing it loses the callback. The body stays streamed; navigation may finish while the wrapper awaits an animation.
- Starting the transition on `reloadStart` is still wrong (the snapshot predates the response), and `startViewTransition(async () => { await frame.reload() })` still holds the update phase for the whole request.
- A `MutationObserver` around the frame subtree remains rejected: it re-enters for unrelated mutations, has no ordering guarantee against reconcile, and produces duplicate/partial snapshots.

**App implementation (since the `b4a0aa9a` pin; page fade added 2026-12-25):** `app/assets/frame-response.browser.tsx` now delegates to `defaultResolveFrame(..., { fetch, commit })`, so the commit hook is live, and exposes `attachFrameCommitToCachedResponse()` so a prefetched response claimed by `app/assets/entry.tsx` passes through `defaultResolveFrame` with a cached-response `fetch` override — without it, prefetched/link-hover navigations bypass the commit callback entirely (the callback is keyed by the response identity). That helper also binds the cached body to the navigation signal and cancels it if the navigation aborts before rendering. `app/assets/frame-transition.browser.ts` owns the commit policy (`createFrameCommit`):

- **Priority:** `createFrameCommit(options)` runs specific transitions before the page fade: admin-lists region morph, then client-edit type morph, then page-level sequential fade. A source URL that makes a specific commit truthy but not applicable (e.g. leaving `/admin/clients` or `/admin/lists` for another admin page) falls through to the page fade instead of committing plainly.
- **Admin-lists candidate:** admin lists grid ⇄ edit/create panel (`/admin/lists`, target `admin-content`). The URL toggles an `editing`/`creating` parameter, so `shouldAnimateAdminListsPanel(options, to)` compares `options.from.url` with `to` and needs `options.navigationType` to be a real navigation (absent for reloads). Pagination, filter/search, reload, form saves (same panel parameter), other frame targets, and independent reloads stay instant. `createAdminListsPanelCommit` only attaches the callback for a navigation-driven `admin-content` load.
- **Page-level fade candidate:** `shouldAnimatePageTransition(options, to)` requires a real push/replace/traverse navigation, GET with no formData, a same-origin `from`, and a pathname change between `from` and `to` (query-only updates such as pagination/filter/panel toggles stay instant). Allowed targets are `undefined` (top-level shell) and `adminContent`/`listsContent`; redirect responses (`response.redirected` or `X-Remix-Redirect-To`) commit plainly. `app/ui/layout.tsx`, `legal-pages.tsx`, and `scaffold-home-page.tsx` mark `<main>` with `data-frame-transition-page="document"`; `sidebar-layout.tsx` and `lists-layout.tsx` mark their content `<section>` with `="content"`. The commit names exactly one marker (`app-page-content`), re-applies it in the new snapshot, and cleans every marker name on settle. `app/ui/document.tsx` implements the sequential fade (`80ms` old fade out, `160ms` new fade in after an `80ms` delay, `fill-mode: both`, `mix-blend-mode: normal`; group animation off; explicit reduced-motion override on the named pseudo-elements because named selectors outrank `*`).
- **Scoping:** `app/ui/admin-lists-page.tsx` marks both root branches with `data-frame-transition-region="admin-lists"` (constant contract in `app/utils/frame-transition.ts`; it is server HTML, so it exists in both snapshots). The callback sets `view-transition-name: admin-lists-content` on the one region immediately before `startViewTransition()` and re-applies it inside the update callback after `commitFrame()` (the new root is a re-created node). It removes the name when the transition settles, guarded by an `activeTransition` token so a superseded transition cannot clear a newer one's name.
- **Scoped root:** `app/ui/document.tsx` hides `::view-transition-old(root)`/`new(root)` only under `html[data-frame-transition]`, which the callback sets immediately before starting and removes when settled. Without it the whole viewport cross-fades; with it the unchanged header/sidebar keep painting. The attribute is set only after the `prefersReducedMotion()` and API checks, so reduced-motion users never see a partially applied gate.
- **No stall:** the update callback starts `commitFrame()` first, then awaits it before the new snapshot; the callback's trailing `await viewTransition.finished` is post-commit work the runtime does not wait for (`commitFrameResponse` races `started`). `signal` abort calls `skipTransition()`; `ready` is observed to avoid an unhandled rejection. A missing or ambiguous region (not exactly one) and a refused `startViewTransition` both fall back to a plain commit exactly once.
- **Feature gate is the API, not the engine.** Playwright Firefox 162 reports `document.startViewTransition` and `CSS.supports('view-transition-name: root')`, and supports cross-document `@view-transition` too. Do not engine-gate the commit hook.

Tests: `app/assets/frame-transition.test.browser.ts` (decision matrix, every fallback, name cleanup, re-applying the name after a swapped page marker, no-stall with a never-resolving `finished`), `app/ui/view-transitions.test.e2e.ts` (real runtime: prefetched login→register page navigation starts one page transition, names the page region, settles/cleans up), and `app/actions/admin/lists/lists-frame-transition.test.e2e.ts` (real runtime: one transition per grid ⇄ editor swap, no document load, cleanup after settle).

Never reach into the internal `onCommit` option (`frame.ts:373`, invoked at `:544`/`:609`), which is not exported; use the exported commit override.

Status: admin-lists panel region swap, client-edit row ⇄ badge morph, and page-level sequential fades are animated. Query-only updates, form submits, reloads, redirects, and nested panel/step frames stay instant by design.

### data-rmx-document: Binary Downloads & Cross-Section Links

**Context:** Links inside Frame contexts to binary download endpoints or to a different Frame-relay section crash or freeze the browser when the frame router intercepts them.

Remix's frame router intercepts `<a>` clicks, fetches the URL with `Accept: text/html` + `X-Remix-Frame: true`, and parses the response as a component tree. Two failure modes:

1. **Binary download → DOM crash**: Clicking a link to a PDF/CSV/ZIP endpoint makes the router try to mount the binary response as HTML, producing `Node.insertBefore: Cannot insert a Text as a child of a Document`. The same URL works on reload because full-page navigation skips the frame router.
2. **Cross-section link → 100% CPU loop**: A plain `<a>` navigating to a different Frame-relay section triggers a frame-resolution loop (destination returns another `<Frame>`, which resolves to another...). Symptoms: server returns 200 for all requests, the tab pegs at 100% CPU and freezes, clientEntry data fetches never fire.

The `data-rmx-document` attribute tells the Remix navigation runtime to skip frame interception for that link (`navigation.ts: if (linkElement.hasAttribute('data-rmx-document')) return`), forcing a normal document-level navigation:

```tsx
<a href={routes.export.pdf.index.href()} data-rmx-document>PDF herunterladen</a>

<a href={`/lists?load=${row.id}`} target="_top" data-rmx-document>{row.description}</a>
```

#### Guard the controller against frame requests

If the URL is reached directly while inside a frame, the request still carries `X-Remix-Frame: true` — **do not bare-redirect to the same URL**. `fetch()` preserves custom headers across same-origin redirects, so the frame fetch re-requests with `X-Remix-Frame: true` and the controller 302s again: the chain loops until the browser aborts (~20 hops → `NetworkError when attempting to fetch resource`), with the `frameRedirects()` middleware depth-follow stacking ~10 more server-side requests per browser hop. Seen in production 2026-08-30 on `/verwaltung/users-export`; `users-pdf` still ships the latent loop.

The client bail (`frame-response.browser.tsx`: `if (response.redirected && options?.target) window.location.assign(response.url)`) only fires when the frame fetch has an `X-Remix-Target`. Top-frame resolutions (links/forms without `data-rmx-target`) never bail — they render whatever HTML the fetch returns.

Safe shim: redirect once to a **marker URL** whose handler renders HTML when framed (terminating the chain) and the binary when not:

```tsx
const MARKER = 'frameDownload'
async index(context) {
  let url = new URL(context.url)
  if (hasDownloadParams(url)) {
    if (context.request.headers.get('X-Remix-Frame') === 'true') {
      if (url.searchParams.get(MARKER) === '1') {
        return renderPageFragment(...)          // terminates the chain
      }
      url.searchParams.set(MARKER, '1')
      return redirect(url.href)                 // one hop only
    }
    return downloadPdf(context, url.searchParams)
  }
  return renderPageFragment(...)
}
```

Target-ful frame clients then bail to a full-page navigation of the marker URL (no frame headers → binary downloads); target-less fetches degrade to rendering the page fragment. For the download trigger itself, prefer `data-rmx-document` **on the form** (as of #11668 forms are intercepted like links): native navigation hands the attachment to the browser's download manager without leaving the page — no shim needed on the happy path.

**Since #11940** the browser navigation listener also steps aside when `event.downloadRequest != null` and for hash-only changes (`event.hashChange` with no pending frame reload) (`@remix-run/component` `src/runtime/navigation.ts`, `startNavigationListener`). A link carrying the native `download` attribute therefore needs no `data-rmx-document`; the escape is still required for an attachment endpoint reached by a plain link or form with no `download` attribute. Also, a hash-only change no longer triggers a frame reload, so in-frame `#fragment` deep links are handled entirely by the browser.

#### Conditionally apply `data-rmx-document` in shared navigation

For components rendered across sections (e.g., MainNav), apply `data-rmx-document` only when the destination section differs from the current section. This preserves fast frame-based navigation within the same section:

```typescript
let currentPath = new URL(getContext().request.url).pathname

let isCrossSection = (href: string) => {
  if (!currentPath || !href || href === '/') return false
  let linkSection = href.split('/')[1] || ''
  let currentSection = currentPath.split('/')[1] || ''
  return linkSection !== currentSection
}
```

```tsx
<a href={item.href} {...(item.href && isCrossSection(item.href) ? { 'data-rmx-document': '' } : {})}>
  {item.label}
</a>
```

### data-rmx-history Attribute — push vs replace

**Context:** Controlling how a Frame or form navigation updates the browser's history entry, added in `b23ecbed2` (#11670, merged upstream 2026-08-12).

`data-rmx-history="push" | "replace"` on `<a>`/`<form>` overrides the runtime's default history behavior. Resolution order lives in `navigation.ts` `getReplaceHistory`:

- `data-rmx-history="replace"` → `replaceHistory = true`
- `data-rmx-history="push"` → `replaceHistory = false`
- **No attribute** → the runtime default:
  - Links: `false` (push)
  - Non-GET forms whose destination equals the current URL: `true` (replace — avoids a duplicate entry); if a form submission targets a different URL it pushes
  - GET forms behave like links (values live in the URL)

The `link` mixin exposes the same control as `link({ history: 'replace' })`, and the attribute is accepted on both anchors and forms in `dom.ts` (`PartialAnchorHTMLProps`/`FormHTMLProps`).

For a `<form method="post" data-rmx-target="...">` whose action equals the current frame URL, the runtime already replaces the history entry by default — a server 302 redirect loop (PRG) won't stack history entries. Use `data-rmx-history="push"` if you intentionally want the destination to occupy a new entry.

Verification: see `b23ecbed2` — `packages/ui/src/test/navigation.test.ts` asserts `replaceHistory` outcomes for both explicit and attribute-driven cases.

#### Interrupted pushes replace their unrendered entry (#12240)

**Since #12240** `startNavigationListener` records the key of a push entry that committed before its page rendered. When another navigation interrupts it — a second link click, form submit, or `navigate()` — the interrupting navigation replaces that entry instead of pushing a second one, so Back returns to the page the visitor actually saw. Without this, an interrupted push leaves a history entry for a URL that never rendered.

**Since #12248 / #12408** that bookkeeping lives inside the navigation listener in `run.ts` (`unrenderedEntry` at `:424`, set on an interrupted push at `:473`/`:586`, consumed by the `currententrychange` guard at `:532`); the standalone coordinator type was removed when the frame renderer was separated from the standalone navigation helpers. The guard fixes a reentrancy hole: a `currententrychange` listener that starts another navigation while Remix updates the current history entry no longer starts a stale frame reload. It also reuses an unrendered history slot across repeated interruptions and preserves a rendered page in history before its response stream finishes. App call sites are unchanged; `lists-frame-history.test.e2e.ts` covers the interrupted-push contract.

The same commit routes `data-rmx-history="replace"` links and GET forms through the Navigation API precommit path where it exists: `precommitHandler` calls `NavigationPrecommitController.redirect(url, { history: 'replace' })`, replacing the in-flight entry before commit. POST forms already did this; browsers without `NavigationPrecommitController` keep the `preventDefault()` + replace-`navigate()` fallback. With precommit the navigation is redirected rather than cancelled, so a replace-mode `navigate()` promise settles instead of rejecting solely because the entry was replaced.

App checks (re-checked 2026-12-15): the GET filter forms carrying `data-rmx-history="replace"` are admin lists/users/resources (via `GridFilterBar` `history="replace"`), messages, offering-configs, uploads, the client grid and service grid, the lists sidebar search, and settings; `app/actions/scroll-restoration/public/scroll-restoration.tsx` uses replace-mode `navigate()`. `app/actions/admin/lists/lists-frame-history.test.e2e.ts` holds an editor response open, interrupts it with a second row, and asserts no history entry for the first URL plus a Back return to the grid (Chromium).

### Post-Form PRG Redirects in Nested Frames — Bail vs. Stale src

**Context:** A grid CRUD form (e.g. activate/deactivate a user) posts inside a nested agent panel frame (agent-events-panel / support-agent-panel). The controller redirects (PRG). Two distinct failure modes.

#### Failure 1 — Redirect bail tears down the host

`resolveFrameResponse` (`app/assets/frame-response.browser.tsx`) does
`if (response.redirected && options?.target) window.location.assign(response.url)`.
A frame-targeted form POST's browser `fetch` follows the 302 → `response.redirected`,
so the client performs a **top-level** navigation to the redirect destination. When the
host page is `/admin/agent-events` and the destination is `/admin/users?…`, the whole
host "agent dialog" disappears.

**Fix:** wire a server-side `frameRedirects()` middleware into the router stack, scoped
to the frame targets that should follow in-frame (admin-content, lists-content,
agent-events-panel, support-agent-panel, settings-panel, appointments-new-content) and
only when the destination stays inside the request's top-level URL section. It
re-fetches a same-origin redirect destination as a GET `X-Remix-Frame`/`X-Remix-Target`
fragment and returns it, so the client never sees a 3xx → no bail. Cross-section
destinations (e.g. settings' delete-account → `/auth/login`), cross-origin targets, and
the redirect-depth limit return the redirect unchanged (the client bail handles them).

It must run **outside** `session()`: the session middleware persists a flash only when
the outer response unwinds, so a follow inside it re-reads the pre-redirect session and
drops every in-frame PRG flash. The memory test store does not mask this (it snapshots
`session.data`); tests that only inspect the saved flash did. Because the reorder puts the
follow after the redirect's session save, the follow must also inherit the redirect's
`Set-Cookie` (session ids can rotate) and re-emit it on the final response.

```ts
// app/middleware/root.ts — outside session()
createMiddleware(..., frameRedirects(), session(cookie, storage), ...)

// app/middleware/frame-redirect.ts
if (context.request.headers.get('X-Remix-Frame') !== 'true' || target == null) return response
if (!IN_FRAME_REDIRECT_TARGETS.has(target)) return response
if (!isRedirectResponse(response)) return response
if (!sameSection(context.url, destination)) return response
// re-fetch destination as a frame GET fragment → return it
```

#### Failure 2 — Stale frame src → 404 after the in-frame redirect

After the in-frame follow, `navigation.ts` sets `frame.src = state.src` — the **POST
action URL** (e.g. `/admin/users/2/toggle-disabled`). `redirectedTo` is only populated
when the response is marked `redirected` (it isn't — the middleware returned a 200
fragment), and the runtime only reconciles `frame.src` for the **top** frame
(`if (redirectedTo && frame === topFrame)`). So a nested subframe keeps the POST URL as
its `src`, and a later `frame.reload()` (e.g. the agent `workflow-finish` reload) does a
GET on a POST-only route → **404 / "Not Found"**.

**Fix:** the middleware reports the destination (`X-Remix-Redirect-To` header) and the
client `resolveFrame` (`app/assets/entry.tsx`) reads it and sets the target frame's
`src` to the destination:

```ts
// app/middleware/frame-redirect.ts — on the returned fragment
frameResponse.headers.set('X-Remix-Redirect-To', destination.href)

// app/assets/entry.tsx — inside run({ resolveFrame })
if (result instanceof Response) {
  let dest = result.headers.get('X-Remix-Redirect-To')
  if (dest && options?.target) {
    let frame = app.frames.get(options.target)
    if (frame) frame.src = dest
  }
}
```

#### Vendor constraints

- `data-rmx-src` does **not** fix this for POST forms: the resolver fetches `frame.src`
  (not the form `action`), so pointing it at the grid URL would send the POST to the
  wrong URL. It only works for links.
- The runtime only reconciles `frame.src` on redirect for the top frame; nested
  subframes must be reconciled by the app.
- Server-side grid tests do not send `X-Remix-Frame`/`X-Remix-Target`, so wiring
  `frameRedirects()` will not disturb them — only the browser frame path changes.
- Verify with a router-level test that the in-frame follow returns a `200` fragment (not
  a bare `302`) carrying `X-Remix-Redirect-To`, plus a browser e2e driving the
  confirm-gate → resume → reload path (no 404).

(Version-dependent: the top-frame-only `src` reconcile and the `resolveFrameResponse` redirect bail are remix/component runtime behavior — re-check against the pinned vendor source before relying on it.)

### Frame Failures, Complete-HTML Rendering, and Interception Limits

**Re-validated (2026-12-15 at `v0.0.20261215-main-8c0f8106`):** vendor anchors re-checked against the installed component/render-middleware from the current preview release (runtime sources unchanged since `d7c59639`; chapter 06 byte-identical across every retained install, md5 `c52b8f8b82413e447a0bee62c65286cf`). The 2026-12-15 §06 re-audit found one app drift on the server-cancellation side (the new clients-service HTTP adapter did not forward the frame request signal; fixed in `app/data/clients-service.ts` with `AbortSignal.any([timeout, callerSignal])` and controller forwarding) and one client-prop drift (`AppointmentTitleAutocomplete` uncontrolled `defaultValue`; see the Frame Layout, Targets, Flash, and Testing section above). Anchors at this build: `@remix-run/render-middleware` `dist/lib/render-ui.js:12` (`internalFrameRequests = new WeakSet()`), `:66` (`onError = internalFrameRequests.has(request) ? () => {} : options.onError`), `:92` (`await pendingShells.get(response.body)`), `:112` (`trackShell`), `:191` (`followFrameRedirects`), `:202` (`.add(request)`), and `:163`/`:200` (request signal). Component anchors: default `onError` at `dist/server/stream.js:178`, `defaultResolveFrame`'s throw at `:333`, the deferred-frame batch catch at `:1818–1846` (`:1828`, `:1846`), `renderToString` at `:1887`, and `renderToStream`'s abort plumbing at `:177`/`:185`. The #11941 suppression path is unchanged: only the renderer's own `followFrameRedirects` subrequests are silenced, so top-level and browser-initiated frame render failures still reach `onError`. Since #12153 `render()` awaits the shell before returning, so a root or blocking-render failure rejects `router.fetch()` (see the failure contract below). The app-side chapter-12 audit (2026-11-28) pinned that boundary in `app/utils/server-boundary.test.tsx` and made the fatal fade cancellation-safe; re-check both after a bump.

**Re-validated (2026-12-21, §14 review follow-up):** at pin `4d083615`, `fetchFrameResponse()` cancels every response body whose outcome is not `render` before swapping in a recovery card, login bail, or document navigation (`app/assets/frame-response.browser.tsx:190–197`, helper `:231–237`); `render({ onError: reportRenderError })` + `reportServerError()` dedupe pre-shell shell errors across the render and server hooks; and `server.bun.ts:96–100` uses the same deduping reporter. Anchors below re-pinned to the current tree.

#### Problem

The guide's failure contract has two reporting hooks and one decision point, but this app has replaced the sample resolver: HTTP failures become in-frame HTML rather than throws, so the browser `error` event only sees genuine runtime faults. Two other guide facts are easy to invert: a supplied `data-rmx-src` is always subject to the same-origin check regardless of target, and native constraint validation plus the native `submit` event run before Remix intercepts — which matters here because several admin forms set `novalidate`. Finally, a clientEntry keeps its setup state across a frame reload while `handle.props` refresh, so server-derived values cached in the factory closure silently freeze.

#### Solution

**Failure and cancellation contract (guide §"Render the response as a stream", §"Handle failures and cancellation")**

- Server hook: `render()`'s `onError`. This app calls `render({ assets: assetServer, onError: reportRenderError })` (`app/middleware/root.ts:252–255`) — the same `console.error` output as upstream's default `(error) => console.error(error)` (`component` `dist/server/stream.js:178`), made explicit so the hook is visible at the call site. `reportRenderError()` (`app/utils/render-errors.ts`) also marks the Error object; `reportServerError()`/`handleServerError()` consumes that marker, so a pre-shell failure produces one report while the boundary still returns the 500 card. Since remix #11941 the no-op suppression keys on **object identity, not the `X-Remix-Frame` header**: the renderer keeps an `internalFrameRequests` `WeakSet` (`render-middleware` `dist/lib/render-ui.js:12`) and only its own `followFrameRedirects` subrequests are added to it (`:202`), so `onError` is replaced by a no-op only for those (`:66`). Net effect here: top-level document render failures and render failures of **browser-initiated** frame requests both reach `console.error` (browser frame render failures were silent before #11941); only internal frame-redirect subrequests remain silent by design, and the frame `fallback` stays the in-slot visibility mechanism. Since #12153 (guide ch. 14 §"Report streaming render failures") `render()` awaits the shell before returning, so a root or blocking-render failure **rejects** `router.fetch()` instead of only reaching `onError`; only middleware that runs before `render()` sees that rejection. The app's server boundary already turns it into a 500 (`server.ts` `serve()`'s `onError` → `reportServerError()` → `renderServerError()`), pinned by `app/utils/server-boundary.test.tsx` (2026-11-28; dedupe guard added 2026-12-21).
- Browser hook: the `error` event on the app returned by `run()`. `app/assets/entry.tsx:81–118` reports the original `event.error` with `console.error` (the fatal card only shows the message), disposes the app, fades the body, and renders the fatal card (`app/assets/error-card.browser.tsx`); the `unhandledrejection` listener shares that path. `fadeOutBody()` swallows a canceled WAAPI fade and still clears the body, so the fallback cannot be blocked by a rejected `animation.finished` (audit 2026-11-28). This fires for genuine runtime faults, not for HTTP failures.
- The client runtime depends on the document-only asset entry: `loadAssetEntry` skips frame requests only for `X-Remix-Frame === 'true'`, and a failed `getScriptEntry` fails an HTML document loudly (thrown, so the server answers 500) while non-document responses are reported through the request logger and still served (`app/middleware/asset-entry.ts`). A document without the import map has no client runtime, so neither hydration nor the frame navigation listener starts; `app/middleware/asset-entry.test.ts` covers the document/frame split, the strict header check, the logged non-document failure, and the HTML failure.
- The resolver decides the non-success outcome (`app/assets/frame-response.browser.tsx`): a cross-origin src is never fetched and becomes a document navigation (`:141–145`); a 401 becomes the full-page login redirect (`:91–93`), whose matching 401 fragment is produced by `requireAuth` for sub-frame requests (`app/middleware/auth.ts:102–123`); a 4xx body is returned as frame content only when it is HTML, so a validation re-render or not-found page shows in the slot (`:101–123`); a 5xx becomes a bounded `ErrorCard` fragment and is reported with `console.error` (`:218–221`, `:247–252`); every non-`render` outcome first cancels the discarded response body (`:190–197`) so a 401/5xx/non-HTML/redirect response does not leak its stream. Unlike upstream's default resolver (`runtime/run.ts:170` throws for `status >= 500` or any `status >= 300` without a `text/html` content type; `dist/runtime/run.js:56`), the app keeps HTTP failures in-slot: a response with a declared non-HTML `Content-Type` is **not** reconciled as HTML, covering non-HTML 4xx (JSON/plain text — e.g. a frame pointed at an API) and non-HTML 2xx (a download or API endpoint). The resolver shows the bounded recovery card and logs `[frame] <status> <path> returned a non-HTML body` (`nonHtmlFrameError`, `:254–260`) or `[frame] <status> <path> failed; showing the reload card` (`reportRecoveryCard`, `:247–252`) for a 5xx; a 2xx without a `Content-Type` is still returned for header-less hand-built fragments. The guide's default would report it through the browser `error` event, but this app's error event is a fatal-page policy, so the in-slot card is the deliberate deviation; the console report keeps the failure visible without disposing the page. Only network/stream faults reject to the runtime `error` event — unlike the guide's sample resolver (§"Resolve frames in the browser"), which throws on any `!response.ok`; do not copy that sample verbatim into this app.
- A deferred frame that fails after its fallback chunk was sent cannot be replaced by an error response (guide §"Handle failures and cancellation"). Upstream catches the pending-frame rejection, reports it through `onError`, and leaves the already-streamed fallback in place (`component` `dist/server/stream.js:1954–1984`). The app's deferred fallbacks are a client entry, `FrameFallback` (`app/ui/frame-fallback.browser.tsx`): it renders the loading label immediately (plus a `<noscript>` hint), and after 10s (per-call overridable) offers „Erneut laden“, which reloads the named frame (`handle.frames.get(name)`), else the containing frame, else the page. It is used by the shell streaming opt-out (`app/ui/frame-shell.tsx`), the dashboard stats/activity frames (`app/ui/admin-page.tsx`), the dashboard's nested per-activity user-detail frames (`app/ui/admin-fragments/recent-activity-fragment.tsx`), the chatlog detail pane (`app/ui/admin-chatlog-page.tsx`), the appointment-types pane (`app/ui/appointment-page.tsx`), and the agent-events panel (`app/ui/agent-events-page.tsx`). The support-agent panel (`app/ui/support-agent-page.tsx`) is the one exception: its fallback is the real empty state (`SupportAgentEmptyState`) because the pane stays hidden until a preview navigation, so a retry control inside it would never be visible. Keep other new deferred fallbacks on `FrameFallback` instead of a static div.
- `request.signal` propagates from the outer request into frame work: the renderer passes it to `renderToStream` and the internal frame fetch (`stream.js` `renderToStream` signal plumbing at `:177`/`:185`; `render-ui.js:163`/`:200` and its `context.router.fetch`), this app's in-frame redirect follow forwards the outer signal to its re-fetch (`app/middleware/frame-redirect.ts:94–98`), and the browser resolver forwards `options.signal` to `fetch` via `frameRequestManager.fetch` (`app/assets/frame-request-manager.browser.ts:139–142`, combined at `:88`). Server frame work that makes its own outgoing HTTP call must do the same: the service-backed client route (`app/actions/client/service-controller.tsx` → `app/data/clients-service.ts`) combines `context.request.signal` with its 5s timeout through `AbortSignal.any`, lets the abort reason propagate instead of turning it into a 502 form error, and is pinned by `app/data/clients-service.test.ts` plus the controller's "forwards a request abort to the upstream service call" test. The Bun entrypoint suppresses logging for an error that is exactly the abort reason (`server.bun.ts:96–100`); the Node boundary (`serve()` + `handleServerError`) drops it before `onError`, pinned by `app/utils/server-boundary.test.tsx`.

**In-frame PRG for frame-targeted forms (guide §"Navigate a frame with a form")**

The guide asks an action to return the target frame's HTML when it receives a frame request, and to keep its ordinary document response/redirect only for unenhanced submissions. `frameRedirects()` (`app/middleware/frame-redirect.ts`) follows a same-origin redirect in-frame for six targets — admin-content, lists-content, agent-events-panel, support-agent-panel, settings-panel, appointments-new-content — provided the destination stays inside the request's top-level URL section. The section guard is what keeps settings' delete-account redirect to `/auth/login` a real document navigation; any remaining cross-section redirect is handled by the client resolver's `response.redirected && options?.target` bail (`app/assets/frame-response.browser.tsx:87–89`). The follow re-enters the router as a GET with the frame headers and stamps `X-Remix-Redirect-To` so the client reconciles a nested frame's `src`.

Two ordering rules the follow depends on:

- `frameRedirects()` must run **outside** `session()` (`app/middleware/root.ts`). The session middleware only persists a flash when the outer response unwinds; inside it, the follow re-reads the pre-redirect session and silently drops every in-frame PRG flash. The in-memory store does not hide this (`createMemorySessionStorage` snapshots `session.data`); tests that only inspect the saved flash did. The reorder also puts the follow after the redirect's session save, so it must inherit the redirect's `Set-Cookie` (rotation) and re-emit it — both handled in `app/middleware/frame-redirect.ts`.
- The destination fragment must render the flash itself (`FlashBanner`, `app/ui/flash-banner.tsx`), because the document `Layout` is not part of a fragment. Settings (`SettingsView`'s isFrame branch) and appointments-new (`renderAppointmentsNewPage`'s frame branch) do; the sidebar/verwaltung shells already did and now share the same component.

Verification: `app/actions/settings/controller.test.ts` asserts the page-size POST follows in-frame (200, `X-Remix-Redirect-To`, flash visible, display tab active); `app/actions/appointments-new/controller.test.ts` asserts the flash renders in the fragment and is consumed by the next request; `app/frame-targets.test.ts` asserts every named frame target answers a fragment with no `<html>` shell; `app/assets/frame-response.test.browser.ts` covers the 4xx/5xx/non-HTML policies and the 5xx `[frame]` report.

**Download endpoints must not redirect a framed request to the same URL.** A PDF/binary route that answers `X-Remix-Frame: true` with a redirect to its own URL loops: fetch follows the redirect and re-sends the header until the browser aborts, which rejects to the fatal `error` card. Use the one-shot `frameDownload=1` marker the other downloads already use and answer the marked request with a page (`app/actions/verwaltung/pdf/controller.tsx`, `users-pdf/controller.tsx`; `users-export` is the reference implementation). Native links use `data-rmx-document`, so this is a guard for a framed direct hit, not the normal path. `app/actions/verwaltung/pdf-frame-guard.test.ts` pins both routes.

**Security: returned frame HTML is not sanitized (guide §"Resolve frames in the browser")**

Remix reconciles returned frame HTML into the current document without sanitizing it, and same-origin user-generated HTML is not implicitly safe. This app re-implements the same-origin restriction rather than trusting the runtime: `isSameOriginFrameSource` (`app/assets/frame-response.browser.tsx:42–44`) compares against `window.location.origin` and falls back to a document navigation otherwise, and the redirect-follow middleware refuses a cross-origin `Location` (`app/middleware/frame-redirect.ts:59`). Frame HTML can select client-entry modules and contribute import maps, styles, and nested frames, so a route that echoes unescaped user input must be escaped/sanitized before it is pointed at; the CSP installed by `app/middleware/security-headers.ts` does not sanitize frame HTML.

**`renderToString()` for a complete HTML value (guide §"Render the response as a stream")**

`renderToString()` is exported from `remix/component/server`; it drains `renderToStream` to a string and rethrows through `onError` instead of reporting (`component` `dist/server/stream.js:2023`). It accepts no frame options, so any `<Frame>` in the tree reaches `defaultResolveFrame` and throws `No resolveFrame provided` (`stream.js:336`). Use it only for frame-free complete HTML — an email preview or an embedded fragment — never for normal page/fragment responses, which stream through `context.render` here. There is no production `renderToString` call in `app/` today — the only uses are frame-free SSR tests (`app/actions/lists/public/lists-search.test.tsx:15`, `app/actions/lists/public/lists-toolbar-ssr.test.tsx`, `app/actions/ui/admin-offering-configs-page.test.tsx`, `app/ui/appointments-new-step2-ssr.test.tsx`); frame fragments use `context.render(..., fragmentResponseInit())` (`app/utils/fragment-response.ts`).

**`renderWith()` for a different renderer or response type (guide §"Render the response as a stream")**

`remix/middleware/render` exports `renderWith` alongside `render`; `renderWith(createRenderer)` installs a per-request `context.render` (`render-middleware` `dist/lib/render.js:13`). This app uses the standard `render()` (`app/middleware/root.ts:252–255`) and emits non-HTML through its own `json()` middleware (`app/middleware/json-render.ts`, wired at `root.ts:242`), so it has no `renderWith` call site. Reach for `renderWith` only when a route family needs a genuinely different renderer, not to emit JSON.

**`data-rmx-src` must be a valid same-origin URL regardless of target (guide §"Target a frame from a link")**

`data-rmx-target` chooses a mounted named frame; `data-rmx-src` only chooses the request used to fill it. A supplied src must be a valid same-origin URL whatever the target — an invalid or cross-origin value disables interception and the browser performs the ordinary document navigation to `href`. With no target, `href` is used as the top frame's source so the frame stays in sync with the address bar. The app's only producer is `app/ui/nav-link.tsx:36–37`, which emits both attributes from relative route hrefs and does no origin check — the runtime is the sole guard. (For POST forms `data-rmx-src` does not substitute for `frame.src`; see the vendor constraints in `references/remix3-frame-cliententry/frame-cliententry.md`.) No current route passes `frameSrc`, so the `data-rmx-src` path is exercised only by the runtime's own tests.

**Native validation and `submit` run before interception (guide §"Navigate a frame with a form")**

A frame-targeted form is a normal document form until the runtime intercepts it: native constraint validation and the form's native `submit` event run first, so any `submit` listener the app registers fires before Remix's interception. That includes delegated listeners (the former `settings-enhance.browser.tsx` was deleted; the current capture-phase example is `app/ui/message-compose.browser.tsx:200–215`) and per-form ones under `app/assets/streams/public/`. This is event/validation ordering, not click or pointer pre-emption. Several admin CRUD forms disable constraint validation with `novalidate` (`admin-users-page.tsx`, `admin-lists-page.tsx`, `admin-resources-page.tsx`, `admin-offering-configs-page.tsx`, `admin-appointments-form.tsx`, `admin-offerings-create-page.tsx`, `admin-offerings-edit-page.tsx`, `appointments-new-step2.tsx`), so their `required` markers never gate a submission — the controller's own validation is first. **Trap when adding `required`/`minLength` to a panel that lacks `novalidate`:** native constraint validation then intercepts the submit with a browser-locale bubble, so the controller's localized `refine()` message (e.g. `Name muss mindestens 4 Zeichen lang sein`) never renders and `FormErrorFocus` never runs. `router.fetch` server tests bypass native validation and pass regardless — only a real-browser e2e that submits a too-short value and asserts the German inline text catches it (`app/actions/verwaltung/resources-ux.test.e2e.ts`). Keep `novalidate` on every server-validated CRUD panel.

**Client entries keep setup state and receive fresh server props after reload (guide §"Name and reload frames")**

On a frame reload the clientEntry factory closure is preserved (setup state survives) while the rendered output is rebuilt from the route's current HTML, and `handle.props` holds the fresh server props; fragments are also marked `no-store` (`app/utils/fragment-response.ts`), so a reload is a fresh request. Read changing server values from `handle.props` inside the render function — `app/ui/frame-fallback.browser.tsx:88` reads `handle.props.label` there for exactly this reason. Do not snapshot them into factory-scope `let`s. Passing fresh props to a vendor component that treats its prop as initial state is not enough: `@remix-run/ui/autocomplete`'s `defaultValue` is read once per instance, so a provider inside a frame must stay controlled and resync when the server prop changes (`FilterAutocomplete`, `AppointmentTitleAutocomplete`; see the Frame Layout, Targets, Flash, and Testing section above, § autocomplete, fixed in the 2026-12-15 §06 audit). `app/ui/connection-indicator.browser.tsx` used to do that (`let props = handle.props`); it now keeps only the EventSource URL (the connection is opened once per entry) and reads `reloadMode`/`skipReloadParams` from `handle.props` inside the `invalidate` handler, so a refreshed render can change the reload policy. For data that must be re-fetched when the frame's URL changes, use the `reloadComplete` / `handle.frame.src` path in `references/remix3-frame-cliententry/frame-cliententry.md`. `handle.frames.get(name)` still returns `undefined` for an unmounted frame (guide §"Name and reload frames"). A mutation that only changes a framed region should reload the frame, not the document: the appointment grid helpers take a reload callback wired to the content frame (`app/ui/appointment-grid-lib.ts`, `app/ui/appointment-grid.browser.tsx`) and the appointment page's SSE indicator uses the default frame mode (`app/ui/appointment-page.tsx`), so client state and scroll survive.

#### When to Use

- Deciding whether a non-2xx frame response should render in the slot, keep a login redirect, or reject to the app `error` event — or wondering why an internal frame-redirect subrequest failure produced no log.
- Reviewing whether returned frame HTML is safe, especially when the frame src or a `data-rmx-src` could be influenced by user input or cross-origin.
- Needing a complete HTML string (email preview or embedded fragment) and reaching for `renderToString`, or considering `renderWith` for a non-standard renderer.
- A `data-rmx-src`/`data-rmx-target` link or a frame form is not intercepted (invalid/cross-origin src, or native validation/submit ordering).
- A clientEntry shows stale server-derived values after a frame reload because props were cached in the factory closure.
- A frame-targeted form save unexpectedly reloads the whole document: check the target is in `IN_FRAME_REDIRECT_TARGETS`, that the redirect stays inside the same URL section, and that the destination fragment renders the flash.

#### Reference

| Guide section | Covered here |
| --- | --- |
| Stream a fallback first | fallback is loading UI, not an error boundary; deferred failure keeps it |
| Render the response as a stream | `onError`, `renderWith`, `renderToString`; signal threading |
| Resolve frames in the browser | app resolver choices; same-origin/security rule |
| Name and reload frames | setup state vs fresh `handle.props` after reload |
| Navigate a frame with a form | native validation/submit precede interception; `novalidate` forms; non-admin frame targets PRG via a document navigation |
| Target a frame from a link | `data-rmx-src` same-origin rule regardless of target |
| Handle failures and cancellation | two hooks, resolver choice, deferred failure, `request.signal` |

---

### form action must be a valid GET inside `<Frame>`

**Extracted:** 2026-08-25

**Re-validated:** 2026-12-15 — `app/route-contract.test.ts` still enforces the
same-path GET twin rule; the new `admin.clientsService` collection follows it
(`show` renders the grid/edit panel for the PUT/DELETE action path,
`toggleStatusResolve` renders the grid, and the controller test pins the
`admin-content` fragment + action-path GET). The 2026-11-29 pass re-checked the
resolver inventory and fixed four missing `verwaltung.offerings` twins.

#### Problem

A form lives inside a `<Frame>` and posts to a **method-only** param route:

```tsx
<RestfulForm method="PUT" action={routes.admin.widgets.update.href({ id: row.id })} data-rmx-target="admin-content">
```

When the frame runtime handles this form submission, it reuses the form's **action path** as the frame's address. From `@remix-run/component` `navigation.ts` `getSourceElementNavigation`:

```ts
state = {
  target: form.getAttribute('data-rmx-target') ?? undefined,
  src: form.getAttribute('data-rmx-src') ?? event.destination.url, // ← falls back to the ACTION url
  ...
}
```

So the frame address becomes `/widgets/12`. With `update: put('/:id')` and **no** `get('/:id')`, a GET of that address — on reload, on the SSE `invalidate` reload, or as the frame settles — returns **404**. Symptom: the update returns 300/302 and the data IS saved, but the frame then lands on `GET /resource/:id → 404` (you'll see `Not Found: /resource/12` from the router), and `window.location.assign(response.url)` races with the action-path address.

The remix README states the intended contract: **form action == frame src** — so the action URL must also resolve as a GET.

**Trap — do NOT "fix" it with `data-rmx-src`.** `reloadFrameForNavigation` fetches `frame.src` carrying the submission *method* and body, so `data-rmx-src` must itself handle the POST/PUT. Pointing `data-rmx-src` at the index (`?editing=N`) makes the runtime PUT to the index → 404. The action path must stay the action path; you must make it a valid GET instead.

#### Solution

Add a `get('/:id')` route that renders the same edit page as `?editing=N`, and a controller `show` action that loads the row and renders in edit mode:

```ts
// app/routes.ts
appointments: route('appointments', {
  index: get('/'),
  show: get('/:id'),
  create: post('/'),
  update: put('/:id'),
  destroy: del('/:id'),
  events: get('/events'),
})
```

```ts
// app/actions/.../controller.tsx — createController actions
async show(context) {
  let id = context.params.id
  let editRow = id ? (await fetchAppointmentEditRow(context.db, id)) ?? null : null
  if (!editRow) {
    return renderAppointmentsPage(context, await loadPageData(context, { error: 'Eintrag nicht gefunden.' }), { status: 404 })
  }
  return renderAppointmentsPage(context, await loadPageData(context, { editRow }))
}
```

For resource-helper routes, enable the generated `show` route instead of excluding it:

```ts
resources: resources('resources', { exclude: ['new', 'edit'] })   // was ['new','show','edit']
```

Static sibling routes are unaffected: a static `/events` still wins over `/:id` (route-pattern matcher prioritizes static segments), so `GET /resource/events` keeps hitting the SSE handler.

#### Variant — standalone pages crash instead of 404 (validated 2026-08-30)

The same missing-GET contract applies to **standalone (non-Frame) pages**, where the top frame *is* the document — but the failure is a hard crash, not a 404 page. Case: `/webhook-requests` resend form (`POST /webhook-requests/:id/resend`, 303 PRG) crashed Firefox with `Node.insertBefore: Cannot insert a Text as a child of a Document` (Chromium: silent 404 + URL stuck on the action path).

Chain (stack-verified):

1. Post-#11668 the runtime intercepts the form submission and commits `topFrame.src` = the **POST action path** before the response arrives (the precommit handler `controller.redirect(event.destination.url, {history:'replace'})` also puts the action path in the address bar).
2. The action handler broadcasts SSE `invalidate` **before** returning the 303, so `ConnectionIndicator` fires `window.location.reload()` while the POST navigation is still in flight.
3. The runtime intercepts that reload and re-fetches `topFrame.src` = the action path → `GET /webhook-requests/:id/resend` → **404** (POST-only route).
4. `resolveFrameResponse` returns any status < 500 as renderable, so the runtime diff-renders the 404 body as a **fragment** into the document container (`renderFrameStream` finds no `rmx:flush` marker → fragment path) → `diffNodes` inserts a Text node into `#document` → `HierarchyRequestError` → fatal error card.

Fix is the same contract — the action path must resolve as a GET. Two resolver shapes, both validated:

- **Render in place** (`GET /webhook-requests/:id` → renders the grid with the edit panel, mirroring `?editing=<id>`; unknown/invalid id → 303 to the grid). Used for the PUT commit path.
- **PRG to the grid** (`GET /webhook-requests/:id/resend` → 303 to the grid URL preserving the grid-state query). This one also cleans up the committed action-path URL: the client `fetch` follows the 303, `unwrapFrameResolution` sets `redirectedTo = response.url`, and the reload path runs `frame.src = redirectedTo` + `navigation.navigate(redirectedTo, {history:'replace'})`. After the fix both Firefox and Chromium land on `/webhook-requests?offset=…&sort=…` with zero page errors.

Full-suite note: adding the GET resolver to a `system`-style route map means new `system.webhookRequest*` entries in `app/routes.ts` + `router.get(...)` wiring; static siblings (`/events`, `/create`) still outrank `/:id`.

#### When to Use

- After a frame-targeted create/update/DELETE form, the frame lands on `GET /resource/:id → 404` (or you see the router's generic `Not Found: /resource/12`).
- A `put('/:id')` / `del('/:id')` admin form inside `<Frame>` where `?editing=N` works but `/<id>` does not.
- Adding a new CRUD collection to this frame admin: give each `/:id` an edit-render GET so the frame action path resolves.
- Do NOT use when you can keep `frame.src == form action` by making the action itself the frame src (then both GET and POST already resolve).

#### Resolver shapes found in this app (re-checked 2026-12-15)

The contract is the same for every frame-targeted write; the shape can vary:

- **Render in place** — `verwaltung.appointments.show` (`GET /:id` renders the edit panel), the chatlog/messages/uploads `*Resolve` routes (render the grid/list), `admin.toggleDisabledResolve` and `admin.clientsService.toggleStatusResolve` (render the grid), and `admin.clientsService.show` (renders the grid/edit panel for the PUT/DELETE action path).
- **Redirect to the canonical page** — `admin.users.show` and `admin.lists.show` (`GET /admin/{users,lists}/:id`) and `lists.copyResolve`/`destroyResolve` (`GET /lists/:id/{copy,delete}`) return `303` to the grid/edit-panel URL. A reload only needs the stale path to land somewhere valid; the extra hop is cheaper than duplicating the index's data loading. The delete and update forms share `/admin/:collection/:id`, so the panel must tolerate a missing row after a delete.
- **One-shot marker for a download** — a framed request to a PDF/binary endpoint must not redirect to the *same* URL while still carrying `X-Remix-Frame` (fetch re-sends it and loops). Add `?frameDownload=1` on the first pass and answer the marked request with a page; see `verwaltung/{pdf,users-pdf}/controller.tsx` (`verwaltung/users-export` uses the same marker).

#### Enforced by a fitness test (2026-11-29)

`app/route-contract.test.ts` now enforces this contract statically: every unsafe
route leaf needs a same-path GET twin or an entry in its transport-classified
exemption table (see `references/remix3-testing/testing.md`).
Run it before hand-auditing a new collection. The 2026-11-29 pass found
`verwaltung.offerings` missing four twins — `PUT`/`DELETE /:id` and
`POST /config` + `POST /week` — because the grid's row and panel forms all carry
`data-rmx-target={getSelfFrameTarget()}`. Fixed with `show` (→ `?editing=<id>`),
`configResolve`, and `weekResolve`; their handlers call the shared
`renderOfferingsIndex(context)` rather than repeating the index parsing.

---

### Server-rendered view switching inside a `<Frame>`

**Extracted:** 2026-10-04

**Context:** Replacing a page-wide tab `clientEntry` (four `hidden` panels +
`aria-selected` + hash deep-linking) with URL-addressable, frame-swapped sections.
Applied to `/settings`: the former `app/ui/settings-enhance.browser.tsx` (283 lines) and
its 376-line test were deleted, and `app/actions/settings/controller.tsx` gained the frame
branch. The controller's server-rendered `SettingsTabs` remains the reference implementation.

#### Problem

A page renders mutually exclusive sections (tabs/steps) and a `clientEntry` toggles
them. The client version carries a lot of code — `hidden` handling, hash ↔ server
reconciliation, roving tabindex, focus-banner ordering, `media (scripting: none)`.
If each section is server-renderable and URL-addressable, the whole thing can be a
blocking `<Frame>` plus `data-rmx-target` links, with no page `clientEntry`.

The obvious attempt fails non-obviously: **a frame's content is fetched by a separate
GET that never sees the POST action's state.** A validation error or success message
passed to the POST render is dropped, because the POST response's `<Frame src>`
resolves its own `index` action.

#### Solution

##### 1. Active view in the URL — query, not hash

Since remix #11940 a hash-only change does not reload a frame, so `#tab` cannot
drive one. Use `?tab=`/`?step=` and validate server-side.

##### 2. Blocking `<Frame>` (no `fallback`)

`@tsx
<Frame name={frames.settingsPanel} src=`${{routes.settings.index.href()}?tab=${{activeTab}`} />
`@

No `fallback` means the server waits and serializes the section into the initial
HTML, so first paint and no-JS both show the active section.

##### 3. Branch on `X-Remix-Target` — three render shapes

`@tsx
function SettingsView(handle: Handle<SettingsViewProps>) {
  return () => {
    let { isFrame, inline, ...props } = handle.props
    if (isFrame) return <SettingsTabs {...props} />       // frame GET → fragment only
    if (inline) {                                         // full-document POST
      return (
        <Layout title="Einstellungen">
          <PageSection title="Einstellungen" titleHidden description="…">
            <SettingsTabs {...props} />
            <PasswordToggle />
            <ConfirmDelete />
          </PageSection>
        </Layout>
      )
    }
    return <SettingsPage {...props} />                    // full GET → shell + Frame
  }
}
`@

- frame GET → fragment only, **no** `Layout` and **no** nested `<Frame>` (omitting
  this re-renders the shell inside the frame: the double-load/nesting failure);
- full GET → shell + `<Frame>`;
- full-document POST → section **inline**.

Set `isFrame` once per action from
`context.request.headers.get('X-Remix-Target')`; pass `inline` only on the POST
action's render sites.

##### 4. Links and forms

`@tsx
<a href=`${{routes.settings.index.href()}?tab=${{tab.id}`}
   aria-current={active ? 'page' : undefined}
   data-rmx-target={frames.settingsPanel}>…</a>

<form action={routes.settings.action.href()} method="POST"
      data-rmx-target={frames.settingsPanel}>…</form>
`@

##### 5. The trap: full-document POST must render inline

The POST action's `<Frame src="/settings?tab=password">` resolves a fresh
`GET /settings?tab=password` through `index`, which never got
`passwordError`/`passwordSuccess`/`deleteError`. Symptom: `POST /settings`
(no `X-Remix-Target`) returns 200 but the banner is absent; tests fail
(`should show success message`), and no-JS users lose validation entirely. Fix =
the `inline` branch. With the runtime the form targets the frame and the action's
`SettingsTabs` fragment carries the state; without it the inline branch does.

##### 6. What the deleted clientEntry did, and what replaces it

| Client responsibility | Replacement |
| --- | --- |
| Tab show/hide + URL | server `?tab=` + blocking frame + `data-rmx-target` |
| Live complexity / match | **server** validation + per-field errors; a static rules list is guidance — use neutral bullets (`•`), not `○` |
| Password eye toggles | inline `PasswordToggle` script (document-level, survives frame swaps) |
| Submit-busy / banner focus | dropped; `role="alert"` still announces |
| Delete confirmation | `ConfirmDelete` clientEntry remains (or rely on `required`) |

Server validation is authoritative; only *pre-submit* live feedback is lost.

##### 7. Accessibility

Without the keyboard JS you cannot implement the APG tabs pattern (roving
`tabindex`, Arrow/Home/End). Prefer `<nav>` + `aria-current="page"` over
`role="tab"`. See `remix3-client-entries` → `references/remix3-client-entries/client-entries.md` for the
clientEntry version this replaces.

#### Profitability — a conversion only *reduces* code if it deletes a `clientEntry`

**Context:** `/appointments/new`, 2026-10-04. A follow-up framed the
period/status/sort/pagination controls, then the create/delete panel + wizard.
Net result: production **+95**, tests **+430**, client **+14** (`AppointmentsNewStep2Live`
hardening), and **no** `.browser.*`/`clientEntry` file deleted.

Cause: the controls were already server-rendered `<a href>`/`<form>` elements —
there was no URL-building/toggling JS left to delete. The pattern's cost
(`data-rmx-target` attributes, `isFrame`/`inline` render branches, tests) has
nothing to offset it.

**Rule before starting:** the reduction in this pattern is the deleted
`clientEntry` (the settings case removed 283 production + 376 test lines). If the
candidate is already a server link/form, the conversion is **capability, not
reduction** — it removes full-document navigations, it does not shrink code.

1. Check whether a `clientEntry`/`.browser.*` file will actually be deleted. No
   deletion ⇒ expect a net LOC increase; say so before starting.
2. Estimate: added `data-rmx-target` attributes + controller `isFrame`/`inline`
   branches + server/browser/e2e tests **vs** the deleted client entry + its tests.
3. Genuine client code (live filter, pre-submit feedback, scroll lock/reveal) stays:
   converting it adds server code *and* keeps the enhancement, so it is never a reduction.
4. For a smaller client bundle, the real levers are deleting the enhancement
   (server-rendered confirm may already cover its value) or making the filter a
   server GET form — not wrapping an already-server page in a frame.

**Report wording:** distinguish "moved view state into the URL + Frame" from
"reduced client-side code". They are not the same claim.

#### When to Use

- Two or more mutually exclusive sections, each server-renderable and
  URL-addressable, currently toggled by a `clientEntry` over `hidden` panels.
- You want tabs/steps to survive no-JS and add no page `clientEntry`.
- A frame-swapped section's POST validation/success message "disappears".

Do **not** use for transient DOM (expand/collapse), drag/drop, autosave editors,
streaming, dropdowns/modals that do not change the URL, or latency-free switches.

#### Verification

- Fragment: `router.fetch(url, { headers: { 'X-Remix-Target': frames.x } })` returns
  the section with no document shell (`!html.includes('<html')`).
- Full GET: tab links with `aria-current` on exactly the active one; only the active
  panel.
- Full-document POST (no frame header): contains the error/success message.
- Switching/keyboard need a browser check; server tests only see HTML.

#### Validated

- 2026-10-04 in `/home/lucky/remix3test`: `/settings` frame tabs, 19 server tests
  green, full suite 2136 tests / 0 fail. The trap appeared as 7 failing tests
  (`should show success message`) and was fixed by the `inline` branch.

#### Frame editor: persist an unsaved "create new" draft

##### Problem
A brand-new record in a Remix 3 frame editor has no id, so the common
"flush on unload" trick cannot work:

- `flushWithKeepalive` (the `beforeunload`/`reloadStart` best-effort handler using
  `fetch(..., { keepalive: true })`) bails out immediately when there's no id —
  there is nothing to PUT to (`lists-client.tsx:1782: if (loadedListId === null) return`,
  re-checked 2026-12-15).
- Relying on `beforeunload`'s confirm dialog to stop navigation is unreliable for
  Remix 3 `<Frame>` navigations: clicking a `NavLink target={frameTarget}`
  navigates the inner frame, and browsers generally suppress the "leave site?"
  dialog for sub-frame navigations.

Net effect: the user types a half-finished new list, clicks another list in the
sidebar, and the content is lost with no warning.

##### Solution
Persist a session-scoped draft in `sessionStorage` as the user types, and restore
it the next time the editor renders the "create new" (no initial-state) branch.
The draft lives only for the tab session and is cleared the moment the record is
saved (an id exists) or the user explicitly discards it.

In practice (`lists-client.tsx`):
- Keep one `DRAFT_KEY`. On every mutation of the new record, write
  `sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...fields }))` — but only
  while there is no id yet, so it never touches the saved-record path.
- Call the save-draft helper from the same `setDirty`-style dirty tracker, and
  run it **before** the dirty early-return, so reverting the draft back to clean
  clears the stored draft instead of leaving it stale.
- In the reload/restore handler, the "no initial state: start new" branch should
  first check `loadDraft()`; if a draft exists, hydrate from it, mark it dirty,
  and show a "restored draft" banner with a discard button.
- Clear the draft when the save succeeds (new id assigned) or via the discard
  button (`clearDraft()`).

```ts
const DRAFT_KEY = 'lists:draft:new'

let loadDraft = (): ListInitialState | null => {
  if (typeof sessionStorage === 'undefined') return null
  try {
    let raw = sessionStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    let data = JSON.parse(raw)
    if (data && typeof data === 'object') {
      return { id: 0, title: data.title, description: data.description,
               items: Array.isArray(data.items) ? data.items : [], updated_at: 0 }
    }
  } catch { /* ignore corrupt draft */ }
  return null
}
let clearDraft = () => {
  if (typeof sessionStorage === 'undefined') return
  try { sessionStorage.removeItem(DRAFT_KEY) } catch {}
  draftRestored = false
}
let saveDraft = () => {
  if (loadedListId !== null) return        // only the "create new" path
  if (typeof sessionStorage === 'undefined') return
  if (!isDirty()) { clearDraft(); return } // revert to clean clears the draft
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ title, description, items })) } catch {}
}
let setDirty = () => {
  saveDraft()                              // run before the dirty early-return
  if (!isDirty()) return
  // ... status pill + scheduleAutosave
}
```

##### When to Use
- A Remix 3 `clientEntry` editor has both a "create new" (no id) and an
  "edit existing" (has id) mode, and the save mechanism is id-based
  (PUT /:id), so it can't run without an id.
- You are tempted to use a `beforeunload` confirm or a `keepalive` fetch to guard
  unsaved new content.
- Navigating away within a `<Frame target=...>` would otherwise discard the draft.

##### Notes
- Guard every `sessionStorage` access with `typeof sessionStorage === 'undefined'`
  and wrap in try/catch — storage can be unavailable or in private mode.
- `sessionStorage` is per-tab, so drafts don't leak across tabs; use
  `localStorage` only if you want cross-tab persistence (the wrong default for a
  draft).
- Validate the parsed value defensively (guard against a corrupt/`{}` value).

---

### Deferring Frames Until They Are Visible (Lazy Frames)

#### What This Covers

Read this when a Remix 3 page resolves frames for content the user cannot see yet — rows inside collapsed `<details>`, sections below the fold, a pane hidden until a selection exists — or when asked to make frames load lazily. The default remains the runtime's built-in `Frame loading="lazy"` (since #12229). On 2026-12-08 a scoped app-owned `LazyFrame` client entry was reintroduced from `~/remix/demos/lazy-frames` for the recent-activity fan-out (many frames nested inside collapsed disclosures); it is not a general replacement for the built-in.

#### Which Frames Are Deferred (verified, pin `9ab112e2`)

Built-in lazy frames server-render only their fallback and frame metadata; `run()` resolves them when the fallback nears the viewport. The loaded content stays mounted, so scrolling back or reopening a disclosure never refetches.

General rule before adding one: a frame may be deferred only when nothing needs its content before it is on screen. Keep it eager if it is a navigation/form target, if an entry or SSE stream addresses it and expects initial content, if its first paint is the no-JS UI, or if it is a blocking frame with no fallback.

Since #12374 (source `8c0f8106`) the component README states the no-JS contract explicitly: with `renderToStream()`, a non-blocking frame's resolved HTML arrives in a `<template>` and the browser runtime swaps it in, so the fallback stays visible when JavaScript cannot run; render content that must appear without scripts directly in the page or in a blocking frame. **Audit 2026-12-15 at pin `8c0f8106`:** every app non-blocking frame either renders a `FrameFallback`/noscript placeholder (admin dashboard stats/recent-activity cards, chatlog detail pane, appointment-types sidebar panel, agent-events pipeline panel, recent-activity user-detail placeholders), is a hidden preview pane whose interactive content is JS-only (support-agent preview), or has a server-rendered static fallback (support-agent empty state); all essential no-JS content stays direct or in a blocking frame (`FrameShell` defaults `blocking = true`). No app frame required a change.

Verified adoption points:

- **`/admin` section cards** (`app/ui/admin-page.tsx`): `admin-stats` and `admin-recent-activity` sit below the admin page scroller's fold at 1280×720. A fresh render ships reserved-height (15.5rem) `FrameFallback` slots; scrolling `System & Aktivität` into view requests each fragment exactly once, and further scrolling requests nothing more. `app/actions/admin/fragments/lazy-frames.test.e2e.ts` counts both routes — 0 before the scroll, 1 each afterwards. Trade-off: these two cards are JS-only; without JS they show the fallback's noscript copy.
- **`/admin` recent-activity user details** (`app/ui/admin-fragments/recent-activity-fragment.tsx`): one nested frame per activity inside a collapsed `<details>`, now mounted through the scoped `LazyFrame`. The collapsed disclosure ships only a `[data-lazy-frame]` placeholder — no Frame instance, no `FrameFallback` entry — and opening one mounts the Frame, requests exactly one user-detail fragment, and retains it on reopen. The activity list shares one observer across its rows. This was the first lazy adoption: every dashboard render used to resolve six of them — six `requireAuth`/`requireAdmin` passes, six `db.find(users, …)` session lookups, six renders — and inlined content hidden behind a collapsed disclosure.
- **`/admin/chatlog` detail pane** (`app/ui/admin-chatlog-page.tsx`): hidden (`display: none`) until a row is selected, so the empty `none` transcript is no longer resolved into every page render (nor fetched by the browser). Selecting a row still loads the transcript in place through `handle.frames.get(DETAIL_FRAME)`, the post-reload remembered selection is restored the same way, and a server-rendered `?detail=` document carries `data-chatlog-selected-id` so the entry keeps that pane open instead of collapsing it for empty sessionStorage. `app/actions/admin/chatlog/chatlog-detail-frame.test.e2e.ts` asserts one request per selection, a stable `/admin/chatlog` URL, a list that stays mounted, and the direct `?detail=` load; `app/actions/admin/admin-chatlog.test.ts` pins the server side (fallback shipped, no inlined transcript, no nested `<template>`).

Must stay eager:

- `agentEventsPanel` / `supportAgentPanel` — SSE streams and targeted navigation.
- settings panel, appointment content/appointments-new, and the `FrameShell` self-relay frames — blocking frames (no fallback) whose first paint and no-JS UI are the resolved content; the settings POST validation state also lives in that render.
- `appointTypes` sidebar frame (`app/ui/appointment-page.tsx`) — measured visible at 1280×720 and 1440×900 (content at y≈432; page scroller 61–699/879) and nothing addresses it by name. Re-measure before changing the target viewports.
- any blocking frame with no fallback, and any frame whose first-load UI depends on `reloadStart`/`reloadComplete` (initial lazy loads and viewport retries do not emit them).

#### Proving a Named Frame Before Deferring It

`createFrame` registers `name` with the runtime's named-frame registry before `hydrateInitial()` can defer the load (`frame.ts:382` createFrame, `:462` `init.registry.register` in the installed `@remix-run/component`, source `9ab112e2`), so `handle.frames.get(name)` resolves while the frame is still pending. Two guards keep that honest:

- `app/ui/frame-fallback.test.browser.tsx` covers both fallback states. A hidden lazy frame makes zero requests and offers no retry (a deferred slot is not a stalled one); a visible lazy frame starts loading, shows the retry once it stays pending, and the click reloads the *named* frame (`/deferred`, not the containing `/`) before the response replaces the fallback.
- The chatlog e2e reloads the document with a remembered selection. `restoreSelection()` runs from the entry's `queueTask` before the lazy frame has loaded and still resolves the handle to reopen the transcript — the app-level check of the same ordering.

`FrameFallback`'s retry wait starts when the slot first intersects the viewport, not when it mounts. That is deliberately a one-shot visibility gate for the retry copy only; it is not a second lazy loader, and it must be removed if the frame runtime ever exposes "load started" to the fallback.

#### Built-in `loading="lazy"` behavior (pin `9ab112e2`)

- Eager is the default. `loading="lazy"` requires a fallback that renders at least one DOM element; a text-only or empty fallback logs a warning and loads immediately (the runtime does not insert a placeholder).
- Lazy loading requires `run()` in the browser: without it the fallback stays and the frame never resolves. With `run()` but no `IntersectionObserver`, it loads immediately. Deferred frames do not delay `app.ready()` or ancestor navigation completion.
- The loading boundary extends one viewport in each direction and updates on resize; there is no custom `rootMargin`.
- Initial lazy viewport loads and viewport retries do **not** dispatch `reloadStart`/`reloadComplete`. Only explicit `frame.reload()`/`replace()`, targeted navigations, and ancestor reloads do.
- Ancestor reloads refresh loaded lazy frames in the background while keeping their content visible; changing `loading` to `'eager'` starts a deferred load immediately.
- An unresolved lazy load cancelled by navigation resumes viewport observation; the fallback stays mounted until replacement content starts rendering.

The built-in `loading="lazy"` stays the default for a handful of section cards and panes. The scoped `app/ui/lazy-frame.browser.tsx` exists only for the fan-out case where a list would otherwise mount a Frame **and** a `FrameFallback` entry per row before the user opens any of them: it renders its server `children` until the host intersects, then mounts the Frame and forwards `name`/`fallback`. **The vendor already pools observers** — `frame.ts` keeps one module-level `frameLoadPool` with a one-viewport `rootMargin` and re-creates it on resize — so pool sharing is not a reason to add this component. Its distinct value is deferring the Frame/fallback mount, a tighter custom `rootMargin` (320px default), and `pauseAnimationsWhenInactive`; it unobserves/disconnects on unmount. Do not use it for named section targets, blocking/no-JS content, or navigation/form targets — those stay on the built-in or eager path. Ported from `~/remix/demos/lazy-frames/app/ui/public/lazy-frame.tsx`.

**Testing a clientEntry IntersectionObserver.** `app/ui/lazy-frame.test.browser.tsx` replaces `window.IntersectionObserver` with a fake that records instances and observed nodes, renders the entry through `remix/component/test`, and calls the recorded callback inside `result.act(...)`. Assert no Frame/request before intersection, one instance per `rootMargin`, retention after `isIntersecting: false`, disconnect on `cleanup()`, and computed `animationPlayState` (`paused` → `running`) instead of searching generated CSS text. `exactOptionalPropertyTypes` rejects `name={undefined}` / `fallback={undefined}` on `<Frame>`; spread only defined props. `handle.update()` returns a promise, so `no-floating-promises` requires `void handle.update()` in the observer callbacks.

#### Trap: `name` Is Load-Bearing For Auth Failure

`name` makes the frame request carry `X-Remix-Target`, which decides how an expired session fails:

- **with `name`**: `requireAuth` takes its sub-frame branch (`X-Remix-Frame: true` plus non-null `X-Remix-Target`) and returns a 401 fragment; `resolveFrameResponse` sees 401 and does a full-page login redirect.
- **without `name`**: the route 302s, `fetch` follows it, and `response.redirected && options?.target` is false — so the login **document** is returned as frame content and injected into the page.

Nothing else addresses these names, so `name` reads as removable. Comment it.

#### Client-Entry Boundary

The built-in lazy fallback is server-rendered and never crosses a client-entry props boundary, so a `css()` mixin on it hydrates normally. The scoped `LazyFrame` is itself a client entry: its `children` and `fallback` are serialized client-entry props. Elements carrying `css()` mixins (including mix arrays) hydrate since #12125; do not pass `on`/`ref`/custom mixins or nest another client entry that cannot cross. The general clientEntry serialization rules live in `references/remix3-frame-cliententry/frame-cliententry.md` constraint 5.

#### Measuring Frame Fan-Out Server-Side

Prove the eager cost without a browser: fetch the fragment through the shared test router (`app/test-router.ts`) with an admin cookie and count what the server resolved — frame markers, the nested route's srcs, and inlined payload text. The server log shows the parent fragment request immediately followed by the nested ones. Expect several `user-detail/*` requests for one recent-activity request before the change, and none after.

That same fetch is the regression test: assert the fragment ships placeholders and none of the resolved payload. Assert on the payload the controller owns, not on frame-marker internals, or the guard passes vacuously when the runtime renames them.

#### Verifying Browser Behavior

`app/actions/admin/fragments/lazy-frames.test.e2e.ts` covers both layers. It counts the `/admin/fragments/stats` and `/admin/fragments/recent-activity` requests: 0 while the dashboard is at the top of its scroller, 1 each after `System & Aktivität` is scrolled into view, and still 1 after scrolling to the bottom and back. It also counts user-detail requests per disclosure: 0 while collapsed (and no loaded content in the DOM), exactly 1 after opening, still 1 after closing and reopening — retention, because the loaded frame is not remounted.

The dashboard test waits for the notification bell's `/notifications/unread-count` response as a real shell-hydration signal (a fixed delay would let slow hydration make the zero-request assertion vacuous), then asserts the stats fallback's box starts below the scroller's clip. That geometry check is the premise: if a copy or font change brings the card into view, lazy loading is supposed to start and the test must be re-based.

Scroll the app's page scroller, not the window: `[data-page-scroller]` (`app/ui/layout.tsx`) is the overflow container, and it clips the observed fallback. A frame just below that scroller's fold therefore stays deferred even though its rect is within one viewport of the window; `element.scrollIntoView({ block: 'start' })` on the section heading moves the right container. Pin the viewport in the test (1280×720) so the section stays below the fold and the zero-request assertion is not project-default dependent.

`app/actions/admin/chatlog/chatlog-detail-frame.test.e2e.ts` drives a seeded chatlog through the test fixtures: it asserts no transcript request while the pane is closed, exactly one after a row click, a list that stays mounted, an unchanged `/admin/chatlog` URL, a remembered selection that reopens after a document reload, and a direct `?detail=` document that keeps its server-opened pane and loads exactly one transcript.

The built-in lazy-loading behavior itself is covered by the vendor `@remix-run/component` frame tests. The scoped `LazyFrame` has its own browser suite (`app/ui/lazy-frame.test.browser.tsx`) for the app-owned observer/mounting contract; the recent-activity e2e also asserts the collapsed disclosure ships exactly one `[data-lazy-frame]` host.

#### Checked-in HTML Artifacts In The Gallery

`app/actions/ui/controller.tsx` streams checked-in fragments through `openLazyFile()` + `createFileResponse()` at `/ui/html/:name`, and their stylesheets at `/ui/css/:name`. Do not put a `<style>` block in the static HTML: the CSP is nonce-gated (`style-src-elem 'self'` plus the request nonce), and a static file has no request nonce, so the browser blocks the style and posts a violation. Link the sibling CSS file instead. Since `@remix-run/fs` #12507 (source `5651744e`) the descriptor opens on the first `pull()` and `cancel()` destroys the read stream and waits for `close`, so an aborted or replaced response no longer leaks a file descriptor; the route's range/conditional tests remain the app-level guard.

`app/ui/lazy-frame.demo.tsx` mounts `static-frame.html` with `Frame loading="lazy"` inside its own `overflow-y: auto` scroller. The clip matters: the built-in loading boundary is one viewport, so a frame merely below the page fold still loads; the scroll container keeps the fallback clipped until the user scrolls. `app/actions/ui/gallery-lazy-frame.test.e2e.ts` pins the zero-request state before scrolling and the single request after.

#### Cost

A server-only fragment avoids a client entry, import map, and per-row serialized props. The server sends only the fallback plus frame metadata; nested user-detail work starts when the disclosure opens. The built-in fallback is server-rendered too: `/admin` ships two reserved-height slots instead of two resolved cards, and `/admin/chatlog` ships a hidden pane whose fallback is never observed until the pane opens. Keep the fallback element large enough to represent the pending content and avoid layout shifts.

---

### Frame Prefetching and the One-Shot Response Cache

**Extracted:** 2026-10-23 · **Updated:** 2026-12-17 · **Pin checked:** 2026-12-17 at remix 3.5.0 (preview release `v0.0.20261217-main-9514c0df` / source `9514c0df`; `@remix-run/component` 1.5.0)
**Vendor:** `@remix-run/component/src/runtime/prefetch.ts` (`defaultPrefetch`, `createDefaultPrefetch`, `startPrefetching`, `startViewportPrefetching`, `getIntentAnchor`), `run.ts` (`prefetch` option), installed guide `node_modules/remix/guides/06-navigation.md` §"Prefetch links before navigation".

#### Why the default prefetcher is not enough here

- `app/assets/entry.tsx` replaces the runtime default with `run({ resolveFrame })`: every frame request adds `X-Remix-Frame`/`X-Remix-Target`, a one-shot `X-Agent-Prefill` payload, `cache: 'no-store'`, and the 4xx-renders / 5xx-`ErrorCard` / 401-redirect policy, then reconciles `X-Remix-Redirect-To` into `frame.src`.
- The stock default prefetcher (`createDefaultPrefetch`) fetches HTML on its own and discards it; the navigation resolves again, so the app pays a second SSR per hovered link. Its request also lacks the app's prefill and stores nothing a navigation can claim.
- **Since #12277 the strategy itself is extensible**, so the app no longer shadows it: `app/assets/frame-prefetch.browser.ts` calls `defaultPrefetch(src, options, { fetch, processFrame })` and keeps only the app policy. Remix owns request sharing/dedupe by source+target, cancellation when every caller is gone, same-origin/hash normalization, idle-deferred parsing, and the `X-Remix-Prefetch: true` GET.
- **Since #12249 the resolver delegates to `defaultResolveFrame`**, so request construction is shared too; see § Frame Navigation, Views, and Forms above.
- **Since #12384** links with an explicit `referrerpolicy` or `rel="noreferrer"` use native document navigation and are excluded from anchor-based prefetching (the browser must apply their referrer policy). The app's prefetch links set neither attribute. **#12408** reduced the JavaScript loaded by standalone `defaultPrefetch()` calls; the `defaultPrefetch(src, options, { fetch, processFrame })` contract is unchanged.
- **Since #12552** the prefetch listeners track a link's current destination instead of a one-shot "already prefetched" bit, re-evaluate visible `data-rmx-prefetch="viewport"` links when a named target frame registers/unregisters, and abort the named-frame caller when its target unmounts. `defaultPrefetch()` also records nested frames as visited entries: a frame completed in one traversal is no longer rejoined to an unrelated later fetch for the same source/target. These are listener/traversal fixes; the app hook signature and cache policy are unchanged.
- **Guide 06 now documents the vendor prefetch cache model (source `9514c0df`):** Remix ships no proprietary client prefetch cache; destination HTML reuse is driven by `Cache-Control` and asset reuse by the asset server's fingerprint/cache settings, with built-in `Save-Data`, slow-connection, and background-tab safeguards. The app intentionally keeps its one-shot in-memory cache because `securityHeaders()` marks HTML `private, no-store` and frame requests send `cache: 'no-store'`; the guide's HTTP-cache reuse path therefore cannot carry the app's prefill-bearing HTML. This is a deliberate app delta, not drift.
- **Since #12557** default prefetch hints only `<link>` declarations: stylesheets, `modulepreload` links, and declared `script`/`style`/`image`/`font` preloads. `<script src>` elements are excluded from `ProcessFrameContext.assets` and generate no hint because a frame navigation parses fetched HTML inertly and never runs those scripts; scripts the destination loads another way must be declared with `<link rel="modulepreload">` or `<link rel="preload" as="script">` (a custom `processFrame` hook can still select a script from `fragment`). The app's `processFrame` gets link-only `context.assets`; its standalone non-`ok` fallback `prefetchFrameAssets` now parses only `link[href]`/`<template>` (also skipping `<script src>`), while `prefetchFrameAssetElements` keeps explicit script support for a custom hook and existing-document dedupe.

#### Wiring

- `app/assets/frame-prefetch.browser.ts` — the one-shot cache:
  - `prefetchFrame(src, options)` is the `PrefetchFrame` hook and now a thin wrapper over `defaultPrefetch`. It forwards `options` unchanged (including the automatic trigger's `element` and the caller signal, so the vendor owns caller attribution and cancellation). Its `fetch` override adds `X-Agent-Prefill` + `cache: 'no-store'`, deletes `init.signal` (see below), classifies the response with `classifyFrameResponse(..., { mode: 'prefetch' })`, and stores a **clone** only when a real navigation would render it. The original goes back to the vendor parser.
  - `processFrame(_prefetchReferences, context)` ignores the vendor discovery and feeds the already-parsed, link-only `context.assets` (#12557) into `prefetchFrameAssetElements`, so the HTML is parsed once. It only runs asset hints for responses this warm actually cached.
  - `claimPrefetchedFrame(url, target, signal)` returns a stored entry **or awaits the in-flight store** (not the vendor's idle parse), honoring the navigation signal. `takePrefetchedFrame` is the sync claim; `clearPrefetchedFrames()` bumps the generation and drops every entry.
  - Key is `target + ' ' + absolute href` with the hash stripped (the vendor fetch URL has no fragment); entries are single use, TTL 10 s, max 8, and consuming one clears the rest.
- `app/assets/frame-asset-prefetch.browser.ts` — `prefetchFrameAssetElements(elements, baseUrl)` is the production hint creator (it still accepts an explicitly selected script, though production passes only vendor links); `prefetchFrameAssets(response, sourceUrl)` is the standalone response-based path used by tests and for the rare non-`ok` fragment (see below), and its `collectElements` mirrors #12557 by skipping `<script src>`; `frameFragmentBaseUrl(fragment, responseUrl)` resolves the first `<base href>`. `clearPrefetchedAssets()` is the test-only pending-hint cleanup.
- `app/assets/frame-response.browser.tsx` — one navigation request path through `defaultResolveFrame`; `classifyFrameResponse` is total over the vendor's rejected responses and is reused by the prefetcher.
- `app/assets/entry.tsx` — `run({ prefetch })`; `resolveFrame` **awaits** `claimPrefetchedFrame` for a plain GET (method `get`/undefined, no `formData`), deletes the prefill entry on a hit, reconciles the redirect header for both cached and fetched responses, and only clears + fetches when the claim misses.

#### Navigation request coalescing (2026-12-08)

The prefetch cache above is for one-shot warms. A separate manager coalesces
**real navigations**: `app/assets/frame-request-manager.browser.ts` keys a
pending GET by URL + `X-Remix-Target` + the request variant (headers,
credentials, mode, cache, redirect, referrer, referrerPolicy, integrity),
runs one fetch, and replays its body into each caller's own `ReadableStream`.
`frame-response.browser.tsx` routes its `defaultResolveFrame` fetch override
through it, so two frames navigating to the same source at once share one SSR
while each still receives an unconsumed `Response` (and its own commit
callback). Invariants:

- **One fetch per variant; callers own their body.** A canceled caller leaves
  the shared fetch alive until the last consumer aborts; the body prefix is
  retained only while a new caller can still join. `FrameResponse` preserves
  `url`/`redirected`/`type` and `clone()`, because `defaultResolveFrame`
  attaches the frame commit to the returned response object.
- **Resolve the default fetch at call time.** `createFrameRequestManager`
  must default to `(url, init) => globalThis.fetch(url, init)`, not capture
  `globalThis.fetch` at module load. Browser tests replace `window.fetch`
  after import; a module-load capture silently bypasses the stub and hits the
  network, which surfaces as undefined request assertions.
- **Drain a non-GET stub response.** Mutations bypass the manager's stream
  replay, so a test `TransformStream` writer blocks with no reader. Start
  `response.text()` before writing/closing the stub body, or the test hangs
  until the runner's file-progress timeout.
- **A mutation invalidates.** Any non-GET clears pending entries and clears
  again after it settles, so a GET that starts during a mutation cannot join
  pre-mutation data; `invalidate()` drops the current set explicitly.
- **Tear down with the document.** `entry.tsx` drops pending entries on
  `pagehide` (without aborting the owner, so a bfcache restore can coalesce
  again) and aborts the owner before the fatal card disposes the runtime, so a
  bfcache restore cannot inherit a half-read shared response.
- Tests: `app/assets/frame-request-manager.test.browser.ts` covers target
  isolation, mutation invalidation, one-caller abort vs. survivor, all-callers
  abort, and `invalidate()`. The resolver suites
  (`frame-response.test.browser.ts`, `frame-prefetch.test.browser.ts`) still
  cover the surrounding request policy.

#### Invariants

- **A prefetch must never navigate the document.** `classifyFrameResponse(..., { mode: 'prefetch' })` never yields a navigation action; redirect-with-`target`, 401, 5xx, and non-HTML bodies are simply not cached. Only navigation mode calls `window.location.assign`.
- **Never consume `agentPrefillMap` during a prefetch.** The warmed HTML already contains the prefilled content; deleting the one-shot entry would starve a later navigation that misses the cache. The hit path deletes it; the real fetch keeps deleting on `response.ok`.
- **A prefetch GET must not consume one-shot session flash (2026-12-25; extended to addressed messages 2026-12-26).** Prefetch requests are real GETs through `session()`; the session save clears pending `session.flash` values on any request. `app/middleware/prefetch-flash.ts` (`preserveFlashOnPrefetch()`, wired after `session()`/`flashUntilRead()` in `app/middleware/root.ts`) marks the session with `preserveSessionFlash()` for GETs carrying `X-Remix-Prefetch: true` while `FLASH_KEYS` are pending, so `mergeSessionWrites` keeps the pending flash (a newer concurrent flash still wins) instead of consuming it, and marks the response `X-Remix-Prefetch-Flash: true`. `app/middleware/flash-until-read.ts` now detects the same prefetch GET, constructs `FlashUntilRead(session, { preserve: true })` so `get()` returns the waiting message without `unset()`ing it and records `preservedRead`; the middleware then wraps the response with the same `X-Remix-Prefetch-Flash: true` header, so the client cache discards the fragment and the real navigation fetches fresh HTML that renders and consumes it. `app/assets/frame-prefetch.browser.ts` skips caching and asset hints for a marked response; `frameRedirects()` forwards `X-Remix-Prefetch` on its internal follow. Shared header constant lives in browser-safe `app/utils/prefetch-flash.ts` (listed in `remix.json` `allowFiles`). Tests: `app/middleware/prefetch-flash.test.ts`, `app/middleware/flash-until-read.test.ts`, `app/utils/session-storage-merge.test.ts`, `app/assets/frame-prefetch.test.browser.ts`, `app/middleware/frame-redirect.test.ts`. This mirrors the demo's rule to exclude Login from prefetch because rendering it consumes session flash. Admin lists/clients/messages/verwaltung grids can now safely prefetch their own GET path while an undo/focus mailbox is pending; the real navigation still consumes the message once.
- **A click that beats the warm must await it, not refetch.** The runtime starts the prefetch on `pointerdown`, tens of ms before the click navigation. `claimPrefetchedFrame` awaits the **store** promise (resolved in the `fetch` override as soon as the response is cached), not the whole `defaultPrefetch` promise, so it does not wait for the vendor's idle parse and asset discovery. `clearPrefetchedFrames()` only runs after the claim misses. Do not reorder this into a sync `take` + clear.
- **The prefetch caller's `options.signal` must not reach the shared fetch.** Since #12277 the hook receives a per-caller signal that aborts when the anchor loses eligibility or is removed — and for links inside the navigating frame (the appointment week arrows, `app/ui/appointment-sidebar.tsx`) the commit that consumes the warm is exactly what removes the anchor. Forwarding that signal to `fetch` errors the cached response body while the frame runtime is still reading it, which surfaces as the app's fatal `"signal is aborted without reason"` card after the URL has already advanced. `prefetchFrame` only checks `signal.aborted` before starting and deletes `init.signal` before the request; the shared request stays independent, mirroring the vendor default (abort only when every owner is gone; page unload cancels it). Guarded by `frame-prefetch.test.browser.ts` §"keeps a warmed response readable after its prefetch caller aborts".
- **An aborted caller must not populate the cache.** The `fetch` override checks the outer caller signal before storing; a caller that aborts while the response is in flight leaves no entry. Guarded by §"does not store a response for a caller that aborts before it arrives".
- **Only plain GETs are warmable.** Cache lookups are gated on `isPlainGet`; `frame.reload({ method, body })` POSTs and form-data GETs bypass the cache entirely (the key does not encode method or body). The prefetch hook itself is GET-only.
- **Safari traversal scroll with warmed frames.** Since #12274, when a traversal renders from content that is already available (including a response claimed from this cache), WebKit restores the destination scroll after the frames render instead of keeping the page-being-left's position. Warmed back/forward navigation therefore no longer lands at the wrong offset. The app's `scroll-restoration` e2e guards the window-scroll case; nested `[data-page-scroller]`/`[data-grid-scroll]` reset remains app-owned (`app/ui/page-scroll-reset.browser.tsx`).
- **5xx is never cached.** The recovery card is a client-side component, not a reusable fragment; 4xx validation fragments are cached because a real navigation renders them.
- **CSP nonces.** Frame fragments carry the nonce of the response that rendered them. Reuse is same-document and short-lived; the app's frame content has inert JSON scripts plus import maps that the runtime appends with the installed map's nonce. Do not introduce executable `nonce={getCspNonce()}` inline scripts into frame fragments — a warmed copy would carry a stale nonce.
- **Warm requests are `priority: 'low'` and `cache: 'no-store'`**, matching the old app warmer, so a hover warm does not compete with the navigation it accelerates and nothing lands in the HTTP cache; navigation requests keep the browser default. The vendor also sends `X-Remix-Prefetch: true`.
- **`rel=prefetch` is feature-gated per engine.** WebKit (Playwright 27.2) reports `link.relList.supports('prefetch') === false`, while Chromium and Firefox report `true`. `prefetchAsset()` skips hint creation on WebKit, so a warm still serves the frame HTML but destination assets start cold; do not remove the guard. The opt-in WebKit browser suite asserts the no-op path.
- **Asset hints are part of the warm.** `defaultPrefetch` parses the HTML once; `processFrame` passes its link-only `context.assets` (#12557) to `prefetchFrameAssetElements`, which honors `<base href>`, skips assets the document already has, dedupes by `href`/`as`/`crossorigin`/`integrity`/`referrerpolicy`, and removes each hint on `load`/`error`. Since #12557 destination `<script src>` tags are inert and never hinted; declare scripts with `<link rel="modulepreload">` or `<link rel="preload" as="script">`, or let a custom hook select them from `context.fragment`. Hints are independent of the one-shot HTML cache: `clearPrefetchedFrames()` does not remove them, because a destination entry module or stylesheet stays useful after the one-shot fragment is invalidated. Do not run scripts from the parsed HTML or inject its nonce-bearing nodes.
- **A 4xx fragment is cached but is not vendor-parsed with `ok`.** `defaultPrefetch` only calls `processFrame` for `ok` HTML, so the `fetch` override runs `prefetchFrameAssets(copy, url)` for a stored non-`ok` fragment — the old warmer discovered its assets too. Rare path; the fragment is parsed twice only there, and standalone discovery follows the same #12557 link-only rule (so `<script src>` is skipped there as well).
- **Targeted warms resolve against the most recent `run()`.** Since #12245 the named-frame registry is per runtime; the module-level `prefetch(href, { target })` lookup (`prefetch.ts` → `getNamedFrame`) reads the frames published by the most recently started `run()`. The app starts one runtime in `app/assets/entry.tsx`, so the target lookup is unaffected; a second `run()` in the same document would redirect targeted warms to its own frames.
- **Head reconciliation is not vendor-identical.** The app-owned hints are outside the vendor's internal `pendingPrefetchLinks` WeakSet, which `frame.ts`'s head diff preserves. A top-level frame navigation can therefore remove an in-flight app hint without firing `load`/`error`. `prefetchAsset()` treats a disconnected pending hint as stale and re-creates it, and a 15 s fallback timer clears a hint that never settles; without both, the pending promise would suppress that asset for the rest of the document's lifetime. (`prefetchFrameAssetElements` deliberately does **not** call the vendor's `prefetchReferences()`, which would register the hints in that WeakSet but drop the app's stale-hint rules.)
- **Viewport prefetch uses the same override.** `startPrefetching(signal, prefetch)` installs the app's hook and still starts `startViewportPrefetching()`; the observer calls the active `prefetchFrame`, so `data-rmx-prefetch="viewport"` warms through the app's one-shot cache. Since #12256 a link that enters view during a scroll — including in a nested scroller, because the listener is capturing on `document` — waits 150 ms after the last scroll and is prefetched only if still visible; links already in view without a scroll prefetch immediately. Since #12286 pending viewport warms pause while `document.hidden` and recheck intersections/eligibility on `visibilitychange`, and disposal clears the timer/queue. The vendor's idle-deferred parse now applies to the app hook too; the cache store still happens at the fetch, so a fast click is not delayed by it. The #12552 destination-mutation path is guarded end-to-end by `app/actions/admin/admin-nav-prefetch.test.e2e.ts` §"warms a changed destination after the hover intent completed": after a completed hover warm, the test mutates the anchor href and dispatches pointerdown, then asserts the runtime issues a prefetch for the new URL.

#### Adoption points

Intent anchors: admin-lists filter tabs (Alle/Mit Elementen/Leer) and numbered page links, admin-users filter tabs, the appointment-sidebar week arrows, the admin sidebar's frame-navigation section links (via `NavLink`'s `prefetch` prop; document links and the active item stay unmarked), and the `/lists` sidebar's prev/next pager (always visible, so `intent`, not `viewport`). Every admin/client grid pager's prev/next uses `data-rmx-prefetch="viewport"` — lists, users, appointments, messages, offerings, offering configs, resources, uploads, webhook requests, chatlog, and the clients grid. These links enter view only at the grid footer, so the runtime's scroll settle avoids warming links passed on the way; the numbered page links stay intent-only so a visible pager does not warm every page in its window. The runtime reads intent anchors **on the anchor itself** (`getIntentAnchor` → `a[href][data-rmx-prefetch="intent"]`) and viewport anchors through the observer's `getRequest` (`data-rmx-prefetch === 'viewport'`), so add the attribute per link. Prefer same-origin GET anchors that already carry `data-rmx-target`; skip `data-rmx-document` links (runtime filters them), downloads, and JS-triggered reloads (a reload with no anchor never prefetches). Do not mark grid rows or filter tabs viewport: they are visible on load, so each would start a full SSR warm immediately.

#### Measuring whether a warm pays

Two questions need separate answers: *does the click claim the warm?* and *is the warm worth its SSR?* A navigation-only test answers neither reliably.

1. **Request-count guard (correctness).** In the e2e, attach the request listener before `goto`, hover/focus the marked anchor, wait for the `x-remix-frame: true` response, assert one request, click, and assert the count is still one. Start intent listeners before `hover()`; for viewport anchors attach before `goto` because an already-visible pager warms on load. A claim miss still navigates, so a URL-only assertion hides the duplicate SSR this guards.
2. **Cold/warm wall-clock probe (benefit).** Alternate cold and warm runs from a fresh document (a reload resets the one-shot cache):
   - cold: remove `data-rmx-prefetch` in the DOM, then click normally (keeps the real hit-test/navigation path);
   - warm: hover, wait for the prefetch response, then click;
   - measure click → URL + destination marker visible, alternate the order, and take medians.
   - **Re-arm the pointer before every hover:** `await page.mouse.move(2, 2)` after `goto`. If the pointer is still at the link's old coordinates after a reload, Firefox may not emit a new `pointerover`, so the intent timer never starts and the "warm" run silently measures a cold click.
   - Local test-DB results (2026-11-24): admin sidebar ~99/89 ms saved (Chromium/Firefox), `/lists` pager ~41/65 ms. Production RTT adds to the win, but the click still pays reconcile/hydration and every hovered anchor costs one authenticated SSR. Treat this as a benefit/regression signal, not production telemetry; use the vendor's `X-Remix-Prefetch: true` header to measure real hit rates.

#### Tests

- `app/assets/frame-prefetch.test.browser.ts` — single use, concurrent dedupe, in-flight claim (one request), abort-while-waiting, target keying, cross-origin skip, sibling invalidation, refused responses, plus the vendor request policy (`X-Remix-Prefetch`, low priority, no-store, prefill header), 4xx caching/readability, clone-vs-original, the aborted-in-flight regression, and the non-cacheable 5xx/401/non-HTML matrix.
- `app/assets/frame-asset-prefetch.test.browser.ts` — stylesheets/modulepreloads and declared script/image/font preloads, the #12557 omission of `<script src>` through both standalone discovery and `prefetchFrame()` wiring, explicit script selection for a custom hook, `<base>` resolution, nested templates, document dedupe, `imagesrcset`/media skips, non-HTML/partial responses, and re-creation after a disconnected hint. Uses a `MutationObserver` plus a bounded `waitFor` poll because hints disappear on the first 404; do not assert on the live DOM after a fixed sleep.
- `app/actions/admin/admin-nav-prefetch.test.e2e.ts` — the admin sidebar: hover "Benutzer", assert one `admin-content` fragment request, click, assert the URL moved to `/admin/users` with the count still 1. It also asserts the rendered link carries `data-rmx-prefetch="intent"` and `data-rmx-target="admin-content"`, while the active "Dashboard" link is unmarked. Passes on Chromium and Firefox.
- `app/actions/lists/lists-sidebar-prefetch.test.e2e.ts` — the `/lists` sidebar pager: seed 20 lists for a dedicated customer, hover "Nächste Seite", assert one `lists-content` request, click, assert `offset=15` with the count still 1. Passes on Chromium and Firefox. Cold/warm numbers are in § Measuring whether a warm pays.
- `app/actions/admin/admin-lists-prefetch.test.e2e.ts` — the real runtime. Intent: hover the marked "Leer" tab, assert one fragment request, click, assert the count stays 1 and the URL moves to `status=empty`. Viewport: seed 11 lists under a unique filter, open the filtered grid, scroll the pager's "Nächste Seite" link into view, assert one fragment request, click, assert the URL moves to `offset=10` and the count stays 1. Both pass on Chromium and Firefox.
- `app/actions/client/clients-prefetch.test.e2e.ts` — the separate `app/actions/client/grid-page.tsx` pager against the seeded 200 clients: scroll "Weiter" into view, assert one fragment request, click, assert `offset=15` and the count stays 1. Passes on Chromium and Firefox.
- Attach the request listener and `waitForRequest` **before** `goto` in both e2e tests: a pager already in view prefetches on load, so attaching after the grid appears misses the warm. Match on path + `offset` + `x-remix-frame: true`, then assert the count is still 1 after the click.
- `app/assets/frame-asset-prefetch.test.browser.ts` § WebKit — when `relList.supports('prefetch')` is false, the suite awaits `prefetchFrameAssets()` and asserts zero hint elements; the hint-shape assertions remain on Chromium/Firefox.
- `app/assets/frame-response.test.browser.ts` § `classifyFrameResponse` — the prefetch-mode decisions (5xx/401/redirect/non-HTML yield no cacheable render, 4xx HTML renders) and the navigation-mode policy; prefill is consumed only on a navigation.
