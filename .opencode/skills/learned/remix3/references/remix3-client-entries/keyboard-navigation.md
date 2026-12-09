# Keyboard Navigation (tabs and roving tabindex)

Consolidated from: `aria-tabs.md`, `roving-tabindex-keyboard-lists.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Remix 3 ARIA Tabs with Hash Deep-Linking

**Source:** `remix3-aria-tabs`  
**Extracted:** 2026-09-17  
**Context:** Converting a single app page (four stacked panels + an anchor "jump"

> **Server alternative:** if each section is URL-addressable and server-renderable,
> skip this `clientEntry` pattern entirely — see `remix3-frame-cliententry` →
> `references/remix3-frame-cliententry/frame-server-view-switching.md`.

nav) into real tabs in a React-free Remix 3 app: one panel visible at a time, the
URL hash selects the tab, and keyboard users can move between tabs. Verified
against the server-rendered HTML and a Chromium session.

### Problem

A Remix 3 page renders all sections in one document. Turning them into tabs in a
`clientEntry` hits five non-obvious traps:

1. **`hidden` doesn't hide.** The shared panel descriptor sets `display:flex`,
   which (author origin) beats the UA `[hidden]{display:none}` rule, so
   `panel.hidden = true` does nothing. See `remix3-css-and-layout` → `references/remix3-css-and-layout/element-resets.md`.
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

### Solution

#### Server: a tablist of anchors + `hidden`-capable panels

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

#### Server: keep the right tab after a POST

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

#### Client entry: switch, sync the hash, keyboard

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
`references/remix3-client-entries/keyboard-navigation.md`; the active-tab visual uses
`&[aria-selected="true"]` declared after `&:hover` in the same descriptor.

#### Tests

Server tests only see HTML: assert one `role="tab"`/`role="tabpanel"` per section
plus `href="#<id>"`/`aria-controls`, `data-settings-active-tab` after an error
POST, and `Location.endsWith('#<id>')` after a PRG redirect. Also assert the
no-flash contract directly: the active panel's opening tag carries no `hidden`
attribute, every inactive panel's tag does, and the `@media (scripting: none)`
reveal rule is present. Switching, keyboard, and deep-link behavior need a browser check.

## Keyboard-Navigable Lists (Roving Tabindex)

**Source:** `roving-tabindex-keyboard-lists`  
**Extracted:** 2026-08-04  
**Context:** Adding keyboard navigation + reordering to a rich item list that

already had mouse drag-and-drop, where rows contain nested interactive controls
(checkbox, edit textarea, action buttons).

### Problem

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

### Solution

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

## When to Use

- A Remix 3 page has two or more same-page sections that should show one at a time.
- An anchor "jump" nav should become real tabs that deep-link via the URL hash.
- You need keyboard (Arrow/Home/End) tab navigation with a no-JS stacked fallback.
- Building any keyboard-navigable list where rows contain buttons/inputs/checkboxes
- Adding a keyboard equivalent to a mouse drag-and-drop reorder
- Roving-tabindex lists that re-render on navigation and start accumulating
