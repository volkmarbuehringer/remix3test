# clientEntry DOM and Styling Patterns

## What This Covers

DOM mutation and CSS patterns that live inside (or around) a `clientEntry`. Read this when the task involves:

- Styling children of a `clientEntry` component (`css()` mixins cross serialized props since #12125; `on()`/`ref()`/custom mixins do not)
- Building a joined button group with 2 or 3+ buttons
- Inline-editing server-rendered table cells with a single entry
- An `on(...)` handler that compiles but never fires
- HTML5 drag-and-drop reordering inside an entry
- Scroll-to-bottom of an overflow container without a client-side script

For event listeners re-attaching after frame reload, see `cliententry-lifecycle.md`. For frame/forms wiring, see `frame-navigation.md`.

## CSS Child Selectors for clientEntry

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

### Never nest a button inside a link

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

## Joining a Button Group with 3+ Buttons (per-button styles)

**Context:** Building a joined flat button group (edit | delete | move-up | move-down) on a direct child of a row in a `remix/component` app, mirroring the `/admin/lists` row-action group.

The container child-selector approach works for a **two**-button group (first = left radius, last = right radius). For **3+ direct buttons**, styling via a container rule is unreliable: the `button()` mixin's pill styles (`borderRadius: 999px`) can win the layer contest, leaving egg-shaped buttons with no shared vertical border.

Apply flat square styles **per button** instead. Only the first gets the left radius, only the last the right; middle buttons stay perfectly square. Mark contested borders `!important` (see the cascade pitfall below).

Reference implementation: `app/ui/mixins/segmented.ts` (`segmentedButton({ isFirst, isLast })`, 44 lines, re-checked 2026-12-15), with the `/admin/lists` icon variant in `app/actions/lists/public/lists-styles.ts:1141` (`iconActionStyle`). Mix order per button: base, then first/last/danger.

### Radius pitfall (double-rounded corners)

Only the **first** button gets the left radius and only the **last** gets the right radius; middle buttons must stay perfectly square (no radius). If you bake the left radius into every button (as a 2-button group would), a 3+ button group shows a rounded corner between each adjacent pair.

### Cascade pitfall: per-button styles can still lose on one button

"Per-button" is necessary but not always sufficient. Every `css()` class shares one `@layer rmx` block (`9ab112e2`), so inside `rmx` specificity decides first, then insertion order; when a button also carries the vendor `button()` mixin, the mixin's `border` shorthand can still win on whichever button matches the stronger selector. The visible symptom is one segment (usually the **active, primary-tone** one, whose own border is `0`) keeping a full border while its siblings are flattened.

The period/status switchers were fixed by marking the two contested declarations `!important` in the per-button class (`app/ui/mixins/segmented.ts`). Full mechanism, alternatives (re-render the markup with app styles, declare a later layer) and the CDP recipe: `remix3-css-and-layout` → `references/remix3-css-and-layout/css-overrides-and-resets.md`.

## Inline-Edit Server-Rendered Table Cells

**Context:** Adding an editable email column to a server-rendered admin table using one `clientEntry` component (not per-row).

A naive approach creates one `clientEntry` per row (`N` hydrations, `N` closured states), which is worth avoiding for no-JS and payload reasons — the runtime's cascade guard is per component, not a 50-hydration frame limit. Use a **single** `clientEntry` per page. Since the table is owned by the server component, the clientEntry cannot re-render individual cells via its render function. Instead, use **DOM manipulation** to replace cell content with an `<input>`.

#### Architecture

```
Single clientEntry
  ├── Click delegation on <table> (not per-cell listeners)
  ├── DOM: replace <td>.textContent with <input>
  ├── fetch PUT /resource/:id with JSON + CSRF
  ├── On success: handle.frame.reload()
  └── On error: append <div> error to the cell
```

#### Implementation shape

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

#### Server-Side Wiring

The server-rendered table needs:

1. **`data-inline-edit`** on editable cells
2. **`data-row-id`** on each `<tr>` (see `app/actions/client/grid-page.tsx:312`; re-checked 2026-12-15)
3. **CSRF token** embedded (e.g. `<script id="grid-state" ...>` or `<meta name="csrf-token">`)
4. **`tabindex={0}`, `role="button"`, `aria-label`** on editable cells for keyboard access
5. **Controller** must accept `Content-Type: application/json` bodies for partial updates

#### Pitfalls

| Pitfall                              | Symptom                                          | Fix                                          |
| ------------------------------------ | ------------------------------------------------ | -------------------------------------------- |
| Anonymous arrow in addEventListener  | removeEventListener silently fails → memory leak | Store handler in named variable              |
| Not guarding `saving` flag           | Race condition: two saves fire simultaneously    | `if (saving) return` at top of click handler |
| Not catching `handle.frame.reload()` | Unhandled promise rejection on network error     | `.catch(() => {})`                           |
| InnerHTML instead of textContent     | XSS vulnerability if cell contains user data     | Always use `.textContent`                    |

Use when adding inline editing to an existing server-rendered table, admin CRUD interfaces where one `clientEntry` should manage all rows, or any pattern where a `clientEntry` edits DOM it doesn't own.

## on Mixin Requires clientEntry

**Context:** Adding a "Vergangene löschen" button with a `confirm()` dialog to an admin offerings page in a Remix 3 project.

Using the `on` event mixin from `remix/component` in a server-rendered component (not wrapped in `clientEntry`) compiles without errors but the event handler **never fires** on the client. Raw HTML event attributes (`onsubmit`, `onclick`) as string props also fail with TypeScript errors. The `on` mixin's handler code only gets hydrated when the component is a `clientEntry` — otherwise the mixin output is static HTML with no client-side JS.

Wrap the interactive element in a `clientEntry` component. Props must be serializable (strings, numbers, booleans, null, plain objects/arrays of those, and `css()` mixins since #12125; `on()`/`ref()`/custom mixins cannot cross). `extends SerializableProps` is **not** required since #11918, so use a plain `interface`. The entry ID is `import.meta.url + '#ComponentName'`. The `on` handler goes in setup scope (inside the `return () => {` closure) so it has stable references. For form submission, create the form programmatically in the handler, or use `fetch()` + `handle.frame.reload()` (server-rendered submit buttons are the default; current examples are `app/actions/client/public/grid-refresh-button.tsx` and `app/actions/lists/public/list-name-edit.tsx` — app re-checked 2026-11-13).

#### Where to Mount Global clientEntry Behaviors

A `clientEntry` that registers global event listeners (e.g., theme toggle, analytics, keyboard shortcuts) must mount in the **root `<Document>` wrapper**, not `<Layout>`. Pages rendered directly through `<Document>` (standalone landing pages) never mount `<Layout>`, so the `clientEntry` never hydrates and the feature silently breaks.

Mount it once in `app/ui/document.tsx` (`Document`, the single root wrapper every page renders — standalone pages skip `<Layout>`, so a `<Layout>` mount silently never hydrates; the shell's persistent entries mount at `:214–216`, re-checked 2026-12-15). Remove duplicate mounts; the `clientEntry`'s `initialized` flag prevents double hydration.

Use when the `on` mixin compiles but the handler doesn't fire (suspect missing `clientEntry`), adding `confirm()` dialogs to admin action buttons, or mounting a global behavior `clientEntry` so it hydrates on every page (Document, not Layout).

## HTML5 Drag and Drop in clientEntry

**Context:** Implementing drag-and-drop reordering of list items in a `clientEntry` component.

Three points matter for HTML5 drag and drop in a `clientEntry`; the first is no longer a type problem:

1. **`on()` accepts drag events at the current pin** — `on('dragstart', handler)` typechecks on an HTML element (`EventMap<HTMLElement>` includes `HTMLElementEventMap`). Use `on()` for per-element handlers; use one delegated listener on a container when rows are created/reordered. The app's lists use delegation, not a type workaround.
2. **A render per `dragover` is a performance trap, not a runtime error** — `dragover` fires per mouse movement; calling `handle.update()` on every event re-renders the list continuously. The cascade guard only errors after one component updates more than 50 times in a single event-loop turn. Mutate the drag indicator/transform directly and defer or throttle the render.
3. **Stale closures after key-based reorder** — after a successful drop, `handle.update()` re-renders the list. Key-based reconciliation reuses DOM elements, so `ref()` callbacks **don't re-fire**. Event listener closures keep the **old** `index` value, corrupting subsequent drag operations.

#### 1. Use `ref()` + `addEventListener` for delegation and per-gesture cleanup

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

#### 2. Don't render per `dragover` — mutate the DOM directly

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

#### 3. Read `data-index` live from the DOM, not from closure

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

#### 4. Set `draggable="false"` on interactive children

```tsx
<div draggable="false" mix={css({ display: 'flex', gap: '8px' })}>
  <button>Edit</button>
  <button>Delete</button>
</div>
```

Use when implementing drag-and-drop reordering in a `clientEntry`, a drag handler renders on every `dragover` (performance/jank), drag works once then breaks after reordering, or you need one delegated container listener with per-gesture cleanup.

## Fragment Scrolling Inside Overflow Containers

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

## Programmatic value assignment bypasses the maxLength attribute

### Problem
The HTML `maxLength` attribute only guards user typing/pasting. Assigning `element.value = x` in JS bypasses the cap, so a programmatic value can exceed the limit and be rejected server-side (400) with a confusing error — the counter shows "6000 / 5000" with no way to shorten it.

### Solution
Clamp on assignment, sourcing the limit from the same constant the server validates against:

```ts
textarea.value = command.slice(0, MAX_MESSAGE_LENGTH)
```

- Keep one shared `MAX_MESSAGE_LENGTH` in an allowlisted util read by both the server validator and every composer, so the client cap can never drift from what the server accepts.
- After clamping, re-run any char-counter update and set the caret to the clamped length (`setSelectionRange(value.length, value.length)`).

### When to Use
- Prefilling a field from a clickable example/chip/suggestion
- Autofill, URL-param prefill, or restoring a draft into a `maxLength`-bounded field
- A character counter shows a value above the max the user never typed

## Remix 3 No-JS Fallbacks That Survive Client Patching

**Updated:** 2026-11-02 (removed the retired settings-panel recipe; this is now a generic fallback).

A server-rendered element is hidden with the `hidden` attribute to avoid a first-paint flash and needs a CSS rule that re-reveals it when scripting is disabled.

### Problem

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

### Solution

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

### Verification

- JS enabled: click each tab and assert `getComputedStyle(panel).display === 'none'`
  for every non-active panel — this catches the noscript regression.
- Playwright `browser.newContext({ javaScriptEnabled: false })`: assert every panel
  computes `display:flex`.

### When to Use

- A server-rendered element is hidden to prevent FOUC and must reappear without JS.
- You are about to write `<noscript>` or a `<html data-*>` flag for a CSS fallback
  on a page that hydrates client entries.

## Persistent Live Regions for Swapped Status Messages

### Problem

A `role="status"` live region created *together with its content* by a frame swap is a brand-new live region; screen readers do not announce its initial content. Adding `aria-live` to the swapped banner therefore does not fix success messages. `role="alert"` is announced on insertion, so errors can use it; using `alert` for success is too intrusive and double-announces with a persistent region.

### Solution

1. **Persistent region in the document shell**, outside every frame: `[data-flash-status]` with `role="status" aria-live="polite" aria-atomic="true"` (`app/ui/document.tsx`). `GridStatusAnnouncer` does the same for the grid footer from `app/ui/layout.tsx`.
2. **A client entry mirrors text into it.** The initial scan after hydration catches a server-rendered message (PRG document load); a filtered `MutationObserver` catches frame swaps and text changes. Skip error messages — they own `role="alert"`.
3. **The visual success banner has no live role**; the persistent region is the announcement. Errors use `role="alert"` on the banner.
4. **Scope the observer to the swap container** (`[data-page-scroller]` here), not `document.body`: chat tokens and typing otherwise run the filter on every mutation. The initial scan covers chrome outside the scroller.
5. **Dedupe per element + text** (`WeakMap<Element, string>`): a repeated message in a new node should announce; a reused node with unchanged text should not.
6. **No-JS:** the region is never filled; success is visible but not announced (page load is the only cue). Errors still use `role="alert"`.

SSR is safe: the entry's setup runs in `handle.queueTask`, a no-op during SSR; the region div renders statically.

### Testing

- **Browser test (direct render)** with a fixture swap container: initial server-rendered message, swap insertion, text change, error skip, and an unrelated mutation inside the container. See `app/ui/flash-announcer.test.browser.tsx`.
- **One e2e for hydration + the real swap**: direct render bypasses `clientEntry` marker resolution, so it cannot prove the entry hydrates. Drive a real in-frame PRG and assert the region text; see `app/actions/settings/settings-flash-announcement.test.e2e.ts` (page-size form → `[data-flash-status]`).
- **Server test** pins the markers (`data-flash-*`) and `role="alert"`; see `app/ui/layout.test.ts`.

### App Applications

- `app/ui/flash-announcer.browser.tsx` + `app/ui/document.tsx` — PRG flash. Canonical flash ownership/vocabulary details: `references/remix3-frame-cliententry/frame-layout-and-testing.md` §1c.
- `app/ui/grid-status-announcer.browser.tsx` + `app/ui/layout.tsx` — grid footer summary.

### When to Use

- A success/status message is visible after a frame swap but a screen reader does not announce it.
- Adding a live-region announcer `clientEntry` (persistent status, toast, save result) in a frame/partial-swap app.
- A new announcer's browser test passes but the real page never announces: add the hydration e2e and scope the observer.

## Preserving Client-Owned Attributes Across Reloads

### What This Covers

An attribute client code owns on an element the frame runtime reconciles — most commonly
a root theme like `data-theme` on `<html>` — reverts to the server-rendered value on every
frame/document reload. Read this when:

- A client-owned attribute flips back after a frame navigation or `handle.update()`
- The app theme follows `prefers-color-scheme` but jumps to light after any reload
- Adding an attribute to `<html>`/`<body>` (or any reconciled element) that client code mutates post-SSR

### Problem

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

### Solution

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

### When to Use

- A theme / `open` / custom attribute is owned by client code on a reconciled element (root theme is canonical).
- Adding any attribute to `<html>`/`<body>` that client code mutates post-SSR.

### Verification

Server test: fetch a full document and assert `<html ... data-rmx-preserve-attrs="data-theme">`
(`app/router.test.ts` "Document shell — client-owned theme attribute").

### Vendor Reference

`node_modules/remix/src/component/README.md` (`data-rmx-preserve-attrs`) — since #11895/#11809; still documented on the current `remix` 3.4.0 pin
