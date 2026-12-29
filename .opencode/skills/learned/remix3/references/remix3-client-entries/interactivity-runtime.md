# Remix 3 Interactivity Runtime and Deferred-Navigation Guard

**Consolidated:** 2026-12-17 from `interactivity-runtime.md`, `dirty-navigation-guard.md`; 2026-12-27 absorbed `.claude/skills/remix3-mix-array-listener-rebind` into the pending-UI notes below.

**Source:** Installed guide `node_modules/remix/guides/05-interactivity.md` (remix 3.5.0; split at source `9514c0df` #12585, with client navigation, prefetch, enhanced forms, and optimistic UI now in `node_modules/remix/guides/06-navigation.md`). §section refs name the guide file when they are not in 05. App seams re-checked against `app/` on 2026-12-26 (§06 re-audit: stable flash slot, panel `data-rmx-key` resets, `inPlaceFrameFormAttrs`, prefetch `flashUntilRead` preservation, `MessageCompose` navigation-failure guard; prior 2026-12-25: inline undo entries listener/timer cleanup, shared form fields, pending-submit failure feedback, page-transition frame commit, nested-list stable keys).

**Extracted:** 2026-09-26
**Revalidated:** 2026-12-29 for the §14 re-audit at the same `9ab112e2` pin: `NotificationsLive`'s serialized `#enqueue` chain now skips queued reload/mutation tasks once `handle.signal` aborted and suppresses post-disposal error logs (`app/actions/notifications/public/notifications-live.tsx`, guards in `notifications-live.test.browser.tsx`); see the 2026-12-27 note below for the other component-lifetime fixes. Prior revalidation: 2026-12-27 for the §14 re-audit against the same `9ab112e2` pin: component-lifetime cleanup now also clears the undo entries' deferred focus timers/rAF and the upload dropzone's deferred submit-disable timer, `ListNameEdit` keeps its 409 flash timer alive across editor close, `DirtyFormGuard` rejects a shell-dialog decision once its ref signal aborted or its captured nodes detached, and `fetchSseStream()` propagates aborts while draining a non-2xx body so the support-agent controller cannot touch UI after disposal (below). 2026-12-25 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`@remix-run/component` 1.5.0). Chapter 05 is byte-identical across the retained 20261221 installs (`0b14d054`, `1e4551f6`, `4d083615`, `8d7c2682`, `9ab112e2`, `de73497a`; md5 `e08da20f48e44f951c8bc8de6dca5f73`) and last changed at `b6da231c` (#12597 intro tightening; content from `eaa28493` #12509 + `9514c0df` #12585 split). 2026-12-25 §05 re-audit covered app drift since 2026-12-22 (new inline undo entries, shared schema-backed client forms, `PendingSubmitButton` failure feedback, page-transition frame commits, prefetch-flash cache guard) and fixed one live key drift: nested list rows keyed by `id`-plus-index remounted on the new nested move actions (now stable `child.id`, index fallback only when id is absent; below). 2026-12-22 §05 re-audit fixed two app drifts: the last unguarded setup `handle.queueTask()` (`app/ui/theme-toggle.browser.tsx`) and `createAgentEventsStreamController` cancellation/reconnect races (below). Prior revalidation: 2026-12-17 against `a088fee0` (`@remix-run/component` 1.5.0; #12567 `toMixin`/`Mixable` now used by `ListsDragController`, `LazyFrame`, `FrameFallback`, `ToastHost`, the Lists picker/menu controllers, `RowContextMenuController`, `FrameRefreshButtonController`, `ListNameEditController`, `NotificationsLiveController`, `WebhookComposerController`, the appointments-new hidden-host controllers, and the stream UI delegates; 11 of 15 installed guides changed at #12578; chapter 05 last changed at `eaa28493`). Chapter 05 last changed at source `eaa28493` (#12509 guide correction pass; `rmx:navigation` / `NavigationEvent` pending guidance remains from `a5cc1ea2` #12306). At pin `9514c0df`, 2026-12-17, #12585 split guide 05 and #12582 shifted `vdom.ts` line anchors, which are refreshed below; the 2026-12-17 guide 05/06 split re-audit confirmed no app drift. Prior re-pin anchors: 2026-11-17 source `9cbc5144` (`@remix-run/component` 1.2.0; `renderComponent` `:1432-1453`), 2026-11-19 source `9e4da4d3` (`renderComponent` `:1441-1462`); current source anchors recorded below.

**Context:** Wiring browser interactivity in a Remix 3 `clientEntry`: a client-only root, the `run()` runtime lifecycle, custom event mixins, cancellation granularity, optimistic/pending ownership, `navigate`/`link`/`attrs`, list keys and input ownership, enhanced form submission, and the listener lifetime rules for `document`/`window`/`ref`. This reference points at the guide and records only the app-specific seams and disambiguations the guide cannot know.

## Problem

The guide covers the runtime and mixin APIs completely, but this app has its own client wiring (`app/assets/entry.tsx`, `app/assets/error-card.browser.tsx`) and its own shared handler conventions that diverge from the guide's examples in ways that are easy to misread: `createRoot` is used for a fatal-error takeover rather than a widget; `navigate` is used only by the scroll-restoration entry, while frame navigation uses `handle.frame.reload`; the existing form interception is the SSE/JSON stream path, not the guide's fetch-and-redirect enhancement; the app uses the `on(...)` second-arg signal only in `app/ui/pending-submit.browser.tsx` (for `rmx:navigation`, renamed from `rmx:submission` at #12306); and no app code uses `link()` or `attrs()`. Treating any of these as "already implemented like the guide" leads to wrong edits.

## Solution

**Client-only root — `createRoot(container)` (guide §"Mount client-only UI with createRoot")**

- The root owns its container. `root.render(node)` schedules a tree, `root.flush()` applies pending work synchronously, and `root.dispose()` removes the tree and runs cleanup; the guide's widget example disposes on `pagehide` with `{ once: true }` (§"Mount client-only UI with createRoot"). Reserve `createRoot` for UI with no server-rendered component to hydrate; normal page UI starts on the server via `clientEntry(...)` so users are not left waiting on JavaScript (§"Mount client-only UI with createRoot").
- App seam: the only `createRoot` in the app is the fatal-error takeover — `renderFatalError()` in `app/assets/error-card.browser.tsx:115-138` calls `createRoot(document.body).render(<ErrorCard .../>)`. It runs from `run()`'s error listener (`app/assets/entry.tsx:60-72`) **after** `app.dispose()` and after `fadeOutBody()` clears `document.body`, so the root replaces the whole document. It never registers the guide's `pagehide` dispose (the runtime it could outlive is already gone) and never calls `root.flush()`/`root.dispose()` itself. A future non-fatal client-only root (a widget in a page shell) is new behavior: copy the guide's `pagehide` dispose, not the error card's terminal pattern.

**Browser runtime lifecycle — `run()` (guide §"Booting the browser runtime with run")**

- `app.ready()` resolves after the initial client entries hydrate. `app.flush()` synchronously applies pending component updates — the supported way to observe the DOM immediately, scoped by the guide to tests and integrations. `app.dispose()` removes the runtime's components and listeners (§"Booting the browser runtime with run").
- App seam: `app/assets/entry.tsx:24-25` keeps the `run()` result in module `app`, and the entry never blocks top-level startup on `app.ready()` or calls `app.flush()`. `app.dispose()` runs in the fatal-error handler at `:98`, immediately before the error card mounts; `registerServerUpdateReload(app, import.meta.hot)` at `:131` consumes `app.ready()` inside `app/assets/server-update.ts:23-32` before reloading the top frame on `server:update`. Tests that need to wait for hydration create their own `run()` result (`app/ui/frame-reload-behavior.test.browser.tsx`), so they are not a production seam. The app relies on `app.addEventListener('error', ...)` (`:111`) and the `unhandledrejection` listener (`:120`) for failure handling, and `remix3-testing` owns how tests drive client DOM without `app.flush()`.

**Custom event mixin — `createMixin` + `handle.element` (guide §"When to create a custom event mixin")**

- Build the interaction from low-level events in setup scope, then dispatch one semantic typed event (`LongPressEvent extends Event` with `{ bubbles: true }`) that consumers attach with `on(...)`. `handle.addEventListener("insert"|"remove", ...)` is the **mixin handle's** own lifecycle events (not a DOM `addEventListener`): `insert` supplies `event.node`, `remove` is the cancel hook. The mixin returns `<handle.element mix={[...]} />`. Augment `HTMLElementEventMap` in a `declare global` block so the consumer's `on(longPressType, ...)` is typed, and namespace the name (`app:longpress`) to avoid collisions (§"When to create a custom event mixin").
- App seam: `app/actions/lists/public/lists-drag-mixin.ts` defines the browser-only `listsDragHost = createMixin<HTMLElement, [ListsDragController]>(..., { ssr: false })` descriptor returned by `ListsDragController[toMixin]()` in `lists-drag.ts`; since #12567 the stateful controller itself is the `Mixable<HTMLElement>` passed to the list container's `mix` prop; `app/ui/theme/button.ts` uses the same API for its host-type attribute default. No custom DOM *mixin* events are dispatched outside tests, which dispatch native `submit`/`input` (e.g. `app/assets/streams/streams.test.browser.tsx:91`); follow those two sites and the guide rather than inventing a new mixin event layer (`remix3 § UI > Client Entries` → `references/remix3-client-entries/interactivity-runtime.md`). App-level imperative bridges are a separate mechanism: document `CustomEvent`s (`app:confirm-request` in `app/ui/confirm-delete.browser.tsx`, `app:toast-request` in `app/ui/toast.ts`) consumed by a shell host; see `references/remix3-client-entries/overlays-and-dialogs.md`.

**Listener lifetime — `handle.signal` and the `ref` signal (guide §"Events with on", §"DOM work with ref and queueTask")**

- Listeners on `window`, `document`, or a media query belong to the component, not to the page: register them after the client commit (`handle.queueTask` in setup scope) with `{ signal: handle.signal }`; a hidden host marker may instead register its document listeners in `ref` and set a `data-*-ready` attribute after attaching (`app/ui/toast-host.browser.tsx`), so the ref signal owns their lifetime. Element-owned listeners go through `ref((node, signal) => …)` and use the ref's `signal`, which aborts when that node is removed. A module-scoped "registered once" flag is not a substitute: it keeps a listener alive after the entry that owns it is disposed, and any closure over `handle` then points at a dead runtime. The ref signal is also the right home for a pending timer/listener batch owned by that node.
- App seam (revalidated 2026-11-14, guard updated 2026-11-24, extended 2026-12-14 §04): `app/ui/report1-filter-autosubmit.browser.tsx` is the reference pattern (setup `handle.queueTask`, document listener with `handle.signal`). Fixed in the earlier audit: `app/ui/appointments-new-resource-search.browser.tsx`, `app/ui/appointments-new-step2.browser.tsx`, `app/ui/message-expand.browser.tsx`, and `app/ui/admin-chatlog-detail.browser.tsx` no longer use module-scoped once-guards; their document listeners are installed after commit with `handle.signal`, and the chatlog pane's `MutationObserver` is per entry and disconnected from `handle.signal`. The 2026-12-16 Mixable hidden-host conversion moved `admin-chatlog-detail`'s host-bound delegated click listener to the ref signal; its sessionStorage/`?detail=` restore and pane `MutationObserver` remain on `handle.signal`. The 2026-12-17 conversion moved `appointments-new-{resource-search,step2,create}` into Mixable hidden-host controllers (`ResourceSearchLiveController`, `AppointmentsNewStep2LiveController`, `CreatePanelScrollLiveController`); `message-expand` remains a queued hook-only entry. `app/ui/dirty-form-guard.browser.tsx` is the deferred-navigation guard (per-form `AbortController`, frame-swap re-bind, one-shot replay/unload flags); see `references/remix3-client-entries/interactivity-runtime.md`. `app/actions/lists/public/lists-search.tsx` / `lists-sidebar-keyboard.tsx` abort their element listeners and pending debounce from the ref signal. The 2026-12-14 §04 re-audit moved the remaining direct browser work behind `handle.queueTask`: `app/actions/lists/public/lists-search.tsx` registers its frame `reloadComplete` listener in setup `queueTask` (replacing the `typeof document` setup guard), `app/actions/lists/public/lists-client.tsx` reads `navigator.onLine` in the existing queued browser task, `app/ui/appointments-scroll-lock.browser.tsx` locks/registers `popstate` in a queued task instead of render, and `app/ui/overlay-root.tsx` resolves the overlay destination in a queued task instead of reading `document` during render. Regression tests: the disconnect cases in `appointments-new-resource-search.test.browser.tsx`, `appointments-new-step2.test.browser.tsx`, `message-expand.test.browser.tsx`, `admin-chatlog-detail.test.browser.tsx`, `dirty-form-guard.test.browser.tsx`, `lists-search.test.browser.tsx`, `lists-sidebar-keyboard.test.browser.tsx`, `appointments-scroll-lock.test.ts`, and `overlay-root.test.browser.tsx`; the deferred-navigation replay is covered end-to-end in `app/actions/admin/lists/lists-ux.test.e2e.ts`.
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

- `handle.update()` schedules work and its promise resolves to an `AbortSignal`, but the runtime **cannot** abort it between `await handle.update()` and the next synchronous statement — `input.focus()` needs no check. Capture the signal only when more async work follows: pass it to `fetch(href, { signal })` and re-check `signal.aborted` after each later `await` before touching state (§"Async work and cancellation", §"DOM work with ref and queueTask"). The second argument of an `on(type, (event, signal))` handler (§"Async work and cancellation") is the signal for work where the latest event should replace earlier work; it aborts on re-run **or** element removal. The `queueTask` and `handle.signal` aborts are already covered by `references/remix3-frame-cliententry/cliententry-lifecycle.md` and `remix3-frame-cliententry` and are not restated here.
- App seam: `app/ui/pending-submit.browser.tsx` uses the `on('rmx:navigation', async (event, signal) => …)` second-arg signal to tie its pending state to its own submission (#12306; the event was `rmx:submission` at #12183); everything else cancels async work with `handle.signal` on native listeners (e.g. `app/assets/streams/public/agent-events-stream.tsx:229,236-243`), a local `AbortController` (`ListNameEditController.#renameController` in `app/actions/lists/public/list-name-edit.tsx`), or the signal returned by `handle.frame.reload()` (`FrameRefreshButtonController.refresh` in `app/actions/client/public/grid-refresh-button.tsx`). When you attach with native `addEventListener` — because the target is outside the render tree or you are inside a `queueTask` — you do not get the per-handler signal; pass your own controller or `handle.signal`, as those sites do.
- App seam (second pass): the appointment grid binds `pointermove`/`pointerup`/`pointercancel` on `window` for the duration of a drag/resize (`app/ui/appointment-grid.browser.tsx` `bindWindowEvents`). They now live on one `AbortController` per gesture, aborted by `unbindWindowEvents` and by `handle.signal`; disposal also clears the gesture state and releases the shared `interactionState.active` flag (otherwise an SSE invalidate reload that disposed the entry mid-drag suppressed every later reload). The `endDrag`/`endResize` continuations re-check `handle.signal.aborted` after `await Promise.allSettled(saves)` before updating state or reloading. Regression: `appointment-grid-gestures.test.browser.tsx` §"unbinds window gesture listeners when the entry is disposed mid-drag".
- App seam (second pass): `createAgentEventsStreamController` now takes the entry's lifetime `signal` (`AgentEventsControllerOptions.signal`, passed from `agent-events-stream.tsx`) and aborts the in-flight SSE stream on disposal, matching `support-agent-controller`/`customer-chat-controller`. Regression: `agent-events-controller.test.ts` §"cancels an in-flight stream when the entry lifetime signal aborts".
- App seam (2026-12-15 §05 re-audit): the lists client request helpers (`app/actions/lists/public/lists-api.ts`) now accept an optional `AbortSignal` and forward it to every `fetch`; `lists-client.tsx` passes `handle.signal` into create/patch/copy/move/merge/insert requests, checks `handle.signal.aborted` after every awaited step before mutating state or updating, and gives the target-picker search a per-query `AbortController` combined with `handle.signal` via `AbortSignal.any` (superseding search aborts the older fetch; regression in `app/actions/lists/public/lists-bulk-actions.test.browser.tsx` §"aborts a superseded target search when the query changes"). `lists-drag.ts` passes `ctx.signal` into move/merge requests and re-checks it after each await; `app/ui/appointment-grid.browser.tsx` (title PATCH, block DELETE, drag save PATCH, draft POST) and `app/ui/appointtype-panel.browser.tsx` (create/rename/delete) pass `handle.signal` and check `handle.signal.aborted` before acting on responses. Regression: `lists-drag.test.browser.ts` §"ignores an in-flight merge after the entry is disposed".
- App seam (2026-12-22 §05 re-audit): `createAgentEventsStreamController` (`app/assets/streams/public/agent-events-controller.ts`) ignored `readEventStream()`'s `stopped` result, so a stream stopped by entry disposal/supersession still called `ui.setFormEnabled(true)`; its `finally` also nulled `abortController` even when a newer stream owned it, losing the new controller (entry disposal could no longer abort it and the reconnect guard stopped seeing it); `reconnect()` did not check `signal.aborted` after `fetch`/`res.json()`. It now returns on `stopped`/aborted reads before touching the composer, clears `abortController` only by identity, and re-checks the reconnect signal after both awaits, matching `support-agent-controller`/`customer-chat-controller`. Regression: `app/assets/streams/public/agent-events-controller.test.ts` §"does not re-enable the composer when a silent stream stops on disposal", §"keeps the newer stream live when a superseded stream unwinds", and §"reconnect ignores a response that settles after the entry aborts".

- App seam (2026-12-27 §14 re-audit): `ListNameEditController` now owns its 409 flash through `#flashError()`/`#clearErrorFlash()` instead of clearing the timer in `#cancelEdit()`, so closing the editor no longer kills its own feedback; `startEditing`/cleanup clear and reset the flashed span. `app/actions/admin/public/admin-uploads-dropzone.tsx` clears its deferred submit-disable timer from the attachment's abort signal and guards the callback on `signal.aborted`/`isConnected`. `app/ui/dirty-form-guard.browser.tsx` re-checks the ref signal and captured node connectivity before replaying a shell-dialog decision. The cached prefetched frame path is covered in `references/remix3-frame-cliententry/frame-navigation.md`. Guards: `list-name-edit.test.browser.tsx`, `admin-uploads-dropzone.test.browser.tsx`, `dirty-form-guard.test.browser.tsx`, and `admin-row-delete-undo.test.browser.tsx`/`lists-sidebar-undo.test.browser.tsx` disposal cases.
- App seam (2026-12-29 §14 re-audit): `NotificationsLive`'s serialized `#enqueue` chain keeps running after the entry unmounts because the queue itself is not aborted; it now checks `handle.signal.aborted` before starting each queued reload/mutation and suppresses post-disposal `console.error` logs, with start guards in `#reloadPanel`/`#submitMutation`. Guards: `notifications-live.test.browser.tsx` §"does not start a queued live reload after the entry unmounts" and §"does not start a queued mutation after the entry unmounts".

- **Render-queued `handle.queueTask` guidance (#12375 at source `9514c0df`):** a task queued from render receives a task `AbortSignal` that aborts on the next render or removal, so it fits post-commit DOM work and short tasks a newer render should supersede. For slower async work keyed by a prop, such as `fetch()`, keep an `AbortController` in setup scope and abort it when the prop changes or `handle.signal` aborts so unrelated parent renders don't cancel it (catch errors inside the task). App audit (2026-12-15): all `app/` `handle.queueTask` uses are synchronous post-commit DOM/focus/listener setup; no render-queued async fetch keyed by props was found. The same pass added `if (handle.signal.aborted) return` to setup tasks (and task-signal/handle-signal checks to render-queued DOM tasks such as `nav-toggle`, `appointments-new-create`, `appointments-new-resource-search`, `appointments-new-step2`, `message-expand`, `page-scroll-reset`, `webhook-composer`, `appointment-grid`, and `lists-row-actions`).

**Committed-DOM barrier for async browser APIs (guide §"DOM work with ref and queueTask")**

- `handle.update()`'s promise resolves **after the DOM commit**, not when the render is scheduled. `update()` queues a resolver in the component task list; `renderComponent` drains it through `scheduler.enqueueTasks(tasks)` *after* `diffVNodes`, and the scheduler flushes that queue in the post-commit phase (`@remix-run/component` source `9ab112e2`: `runtime/vdom.ts:181-208` (`#doUpdate`, the `update()` resolver), `runtime/vdom.ts:2588-2624` (`renderComponent`, with `scheduler.enqueueTasks(tasks)` at `:2623`), `runtime/vdom.ts` `flush()` at `:782`, `createScheduler` at `:706`; #12314 folded the former `scheduler.ts` into `vdom.ts`, and #12429/#12435 folded `reconcile.ts` and `component.ts`'s runtime helpers into `vdom.ts`). `await handle.update()` is therefore a supported "the DOM now reflects this state" barrier — call it from an event handler or the update callback, never during setup/render.
- Use it when an async browser API takes a callback and snapshots the DOM after that callback settles, where `queueTask` cannot help because fire-and-forget tasks have no awaitable completion: `document.startViewTransition(async () => { items = next; await handle.update() })`. The transition captures the **new** state only after the promise resolves; `startViewTransition(() => { items = next; void handle.update() })` returns before the render flushes and the new snapshot misses the change.
- Testing corollary: a View Transition's snapshot overlay suspends hover hit-testing until it clears, so a `:hover`-driven visibility assertion can read empty mid-transition even though the settled state is correct. Wait for the observable settled state (or `transition.finished`), never a fixed timeout. The `/lists` row-toolbar e2e hit exactly this after the reorder gained a transition.
- App seam: `app/actions/lists/public/lists-view-transition.ts` — row names applied before the old snapshot, re-applied after the update resolves for re-created nodes, cleared on `finished`, with feature/reduced-motion/instant fallbacks. Frame swaps have no equivalent pre-commit hook; see `remix3-frame-cliententry/references/remix3-frame-cliententry/frame-navigation.md` § Same-Document View Transitions Around Frame Reloads.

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

## When to Use

- You are adding a client-only mount point, custom DOM event, code-driven navigation, link-like non-anchor host, or form interception in a Remix 3 `clientEntry` and want to know which guide section owns it and whether the app already has a seam.
- You are about to copy `createRoot`, the `run()` lifecycle, `navigate`/`link`/`attrs`, `createMixin`/`handle.element`, the `on(...)` handler signal, or the guide's fetch-and-`navigate` form enhancement, and need the app's actual convention first.
- A list's DOM or component state pairs with the wrong row after an insert/reorder/sort, a controlled input fights `defaultValue`, or an enhanced submit must follow a controller redirect.

## §05 re-audit checklist (2026-12-25)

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

## Reference

- Guide: `node_modules/remix/guides/05-interactivity.md` — `run()` lifecycle (§"Booting the browser runtime with run"), `createRoot` (§"Mount client-only UI with createRoot"), `handle.update()` signal (§"DOM work with ref and queueTask", §"Async work and cancellation"), list keys (§"State and updates"), controlled/uncontrolled inputs (§"Controlled and uncontrolled inputs"), `mix`/`attrs` (§"Composing behavior with mix"), `on()` and listener cleanup (§"Events with on", §"DOM work with ref and queueTask"), cancellation table (§"Async work and cancellation"), custom event mixin (§"When to create a custom event mixin").
- Guide: `node_modules/remix/guides/06-navigation.md` — client navigation + `link`/`navigate` (§"Client navigation"), prefetch links (§"Prefetch links before navigation"), enhanced forms (§"Enhancing forms with fetch and navigation"), and pending/optimistic UI (§"Pending and optimistic UI").
- `node_modules/remix/src/component/README.md` — `remix/component` API overview and mixin list.
- `node_modules/.pnpm/@remix-run+component@*/node_modules/@remix-run/component/src/runtime/{component,reconcile,vdom}.ts` — `update()` resolver and post-commit task drain at source `9ab112e2`.
- App seams: `app/assets/entry.tsx`, `app/assets/error-card.browser.tsx`, `app/ui/appointment-sidebar.tsx`, `app/actions/lists/public/lists-sidebar-keyboard.tsx`, `app/actions/lists/public/lists-search.tsx`, `app/actions/lists/public/lists-client.tsx`, `app/actions/lists/public/lists-view-transition.ts`, `app/ui/dirty-form-guard.browser.tsx`, `app/ui/appointments-new-resource-search.browser.tsx`, `app/ui/appointments-new-step2.browser.tsx`, `app/ui/message-expand.browser.tsx`, `app/ui/admin-chatlog-detail.browser.tsx`, `app/assets/streams/public/{agent-events,support-agent,customer-chat}-stream.tsx`.

## Browser-only behavior mixin: per-element `ref()` wiring → delegated `createMixin(type, { ssr: false })`

**Source:** lists drag-and-drop extraction (session 2026-10-16, commit `868aa6c`); #12567 `toMixin` adoption (2026-12-16, source `9514c0df`). Re-checked 2026-11-23 at remix 3.3.0 / `@remix-run/component` 1.3.0: `createMixin(type, { ssr: false })` still skips server setup and render, and the vendor `on()` lifecycle below is unchanged.

`app/actions/lists/public/lists-view.tsx` wired drag-and-drop with two kinds of `ref()` mixins: per-row listeners (dragstart/dragover/drop/dragend on every `[role="listitem"]`, each re-created on every render) and a container `ref` mixing drag handlers with unrelated hover/focus wiring. The behavior contributes no server HTML, which is exactly the browser-only-mixin shape.

### The pattern (`app/actions/lists/public/lists-drag-mixin.ts`)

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

### Delegation changed the handler contract — `currentTarget` is the container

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

### Test harness drives the production wiring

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

### Stateful controller with built-in `ref`/`css` descriptors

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

### Multi-controller composition on one client-entry host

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

### Hidden-host imperative enhancers → stateful `Mixable` controllers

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

### Stateful client-entry closures → `Mixable` controllers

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

## Firefox: only one import map is honored

### Problem

Firefox allows **one** `<script type="importmap">` per document; any additional import maps are ignored (console warning: "Multiple import maps are not allowed."). Chromium merges multiple import maps.

The component runtime renders the initial document's combined map via the `<ImportMap>` component, but for **deferred client entries** discovered in a frame response it appends a **second** `data-rmx-import-map` script (`appendImportMapScript`: `@remix-run/component/src/runtime/frame.ts:3299` calls it, defined at `:3384`; #12314 folded `import-map-manager.ts` into `frame.ts`; re-pinned at source `9ab112e2`). The second map holds the deltas for those client entries' dependencies (e.g. `lists-keyboard`, `button`, `drop-zone`, `sidebar-sync`).

In Firefox the second map is ignored, so the affected client entries cannot resolve their bare-specifier imports. Symptoms:

- `[createFrame] Failed to load module for <hash>` (client entry module fails at execution — the fetch succeeds, so `requestfailed` stays empty)
- Client interactions driven by those entries stop working
- A textarea hydrated from server state renders empty (the client re-render wipes children content when the entry's state never hydrated)

Fresh-browser Chromium tests pass, so a "stale browser" diagnosis is wrong for Firefox — this is deterministic.

### Solution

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

#### CSP requirements

The polyfill's module graphs are evaluated from `blob:` URLs, but they inherit the request nonce from the native module graph that loaded the polyfill (vendor `multiple-import-maps-polyfill` README). The app therefore needs **no `blob:`** in `script-src`: keep the entry script and every `<link rel="modulepreload">` nonced. `app/ui/document.tsx` does this; `render()` inherits the nonce for generated import maps, module preloads, and CSS mixin styles. The polyfill imports `es-module-lexer/minimal/js`, a pure asm.js build, so `'unsafe-eval'`/`'wasm-unsafe-eval'` are not needed either.

Guards: `app/middleware/security-headers.test.ts` asserts `script-src` has no `blob:`/`'unsafe-eval'`/`'wasm-unsafe-eval'`, and that every authored modulepreload plus the generated import map carries the header nonce; `app/middleware/security-headers.test.e2e.ts` fails on any enforced `securitypolicyviolation` while the admin matrix hydrates in Chromium and Firefox (Firefox exercises the polyfill).

### How to verify

Reproduce in **Firefox**, not Chromium (Chromium merges the maps and masks the bug):

1. Load a page with deferred client entries (e.g. `/lists?load=<id>`)
2. Check the console for `Multiple import maps are not allowed.` and `[createFrame] Failed to load module`
3. Confirm two `data-rmx-import-map` scripts exist; the second holds the client-entry deltas
4. After the fix, the entry script imports `remix/multiple-import-maps-polyfill`, no `securitypolicyviolation` is reported, and client interactions work

### When to Use

- A page works in Chromium but client entries fail in Firefox with `Multiple import maps are not allowed.`
- `[createFrame] Failed to load module` errors with no `requestfailed` network failure
- After the import-map upgrade, Firefox-only regressions in client-entry-driven UI

---

## Deferred-Navigation Guard for Async Confirmation

**Extracted:** 2026-11-24 from `app/ui/dirty-form-guard.browser.tsx` and
`app/actions/admin/lists/lists-ux.test.e2e.ts`.
**Context:** A capture-phase click guard must ask before discarding unsaved edits,
but the confirmation is an async styled modal (`requestConfirmDecision`,
`@remix-run/ui/dialog`), not a synchronous `window.confirm`.

### Problem

A synchronous guard can call `window.confirm()` inside the click and only
`preventDefault()` when the answer is no. That does not work with a dialog:

- the dialog decides on a later task, so the browser would already have started
  the click's default navigation;
- cancelling after the fact is too late, and replaying from inside a `submit`
  listener is ignored while the form is already submitting;
- a persistent `discarding` flag that makes `isDirty()` false is dangerous: a
  frame swap can reuse the guard entry while replacing its form, leaving the
  guard dead for the new form.

### Solution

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

### Rules and pitfalls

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

### Tests

- Browser: no host mounted, stubbed `window.confirm` fallback; host mounted,
  `[data-confirm-dialog]` appears, accept replays exactly one submit/click,
  cancel does not.
- E2E: dirty the panel, click another row/edit link, accept, wait for the
  destination frame content (the URL commits before the frame swap), then repeat
  and cancel; assert the editor stays.
- App seams: `app/ui/dirty-form-guard.browser.tsx`,
  `app/ui/dirty-form-guard.test.browser.tsx`,
  `app/actions/admin/lists/lists-ux.test.e2e.ts`.

### Related

- `references/remix3-client-entries/overlays-and-dialogs.md` — native dialog
  lifecycle and platform-close rules.
- `references/remix3-client-entries/overlays-and-dialogs.md` — the imperative
  confirm host (`requestConfirm` / `requestConfirmDecision`).
- `references/remix3-frame-cliententry/cliententry-lifecycle.md` — frame swaps,
  guard click-only behavior, and live-search races.
- `references/remix3-frame-cliententry/frame-navigation.md` — why
  `beforeunload` is unreliable around frame navigation.
