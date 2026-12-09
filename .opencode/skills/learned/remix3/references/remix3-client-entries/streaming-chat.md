# Streaming Chat Rendering

Consolidated from: `stream-controller-extraction.md`, `streamed-chat-markdown-finalize.md`, `streaming-chat-tool-results.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Extracting a Stream/Turn State Machine into a Delegate Controller

**Source:** session 2026-10-16 (support-agent / customer-chat / agent-events refactor)  
**Context:** `app/assets/streams/public/*.tsx` clientEntries of 449–983 lines mixed

fetch orchestration, retry state machines, thread adoption, and SSE event routing
with DOM rendering. Extracted into sibling `*-controller.ts` factories with a
formal delegate interface; a scoped review then reconciled three shared-shape
contract violations (see step 3). Verified by tsc + oxlint + 1745 server +
122 browser + 54 e2e tests (2 pre-existing skips).

### Problem

`client-entry-authoring.md`'s five buckets (styles / pure state / network api /
cohesive DOM subsystem / view) don't have a home for the **turn lifecycle** —
run/thread adoption anchors, `lastSubmission` retry, reconnect probes, suspend
gates, the `?new=1` fresh-marker rules, SSE event→UI routing. That logic is what
only browser tests could reach, and what regresses silently.

### Solution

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

#### Test mechanics that bit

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

### Related

- `client-entry-authoring.md` — the styles/state/api/drag/view buckets this
  extends; run styles/view extraction FIRST so the controller moves into a
  readable file
- `remix3-testing` — browser-side clientEntry test harnesses (the controller
  tests are *server*-type; the component keeps its browser tests unchanged)
- `typescript-gotchas` — `exactOptionalPropertyTypes`: copied optional props
  need explicit `| undefined` (TS2379); normalizing an optional signal for
  `fetch` needs `?? null`, not `?? undefined` (`RequestInit.signal` accepts
  `AbortSignal | null` — TS2769)

## Finalize-on-Complete Markdown for Streamed Chat Text

**Source:** `streamed-chat-markdown-finalize`  
**Extracted:** 2026-09-17  
**Context:** A client-side SSE/streaming chat (LLM agent replies, tool results) where assistant text arrives as text-delta events and the bubble is updated imperatively via `textContent`.

### Problem

Rendering markdown on every text delta re-parses and rebuilds the bubble's DOM per token: flicker, wasted work, scroll jank. The tempting alternative — stream plain text, then set `innerHTML` once — is an XSS hole when model output is treated as HTML. A third trap: a tool-result card or approval gate can be the "last element" when the final text arrives, so formatting the wrong node wipes the card.

### Solution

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

## Streaming Chat Tool Results: Display Policy and No-Text Turn Fallback

**Source:** session 2026-11-03 (adopted chatlog thread continued in `/admin/support-agent`)  
**Context:** An SSE agent chat emits `tool-result` frames while assistant text arrives as

`message` frames. The server transcript (`memory.recall` → `messageContentToText`) keeps only
`type: 'text'` parts.

### Problem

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

### Solution

#### 1. Classify the result before touching the DOM (pure, testable)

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

#### 2. DOM ordering: the card is content, not the text target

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

#### 3. Guarantee a readable end to the turn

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

#### 4. Give tool-discovery turns enough steps

`search_tools` plus several data calls can consume the shared `maxSteps` before the model
writes text. Make it a per-surface config and use a larger budget for the tool-discovery
surface (16 vs. 10 here) — see `app/utils/agent-chat.ts` `createAgentChat({ maxSteps })`.

#### 5. Debugging: live cards vs. stored transcript

When a user reports "raw JSON in the chat", first decide which surface it came from:

- Live-only cards are built from SSE `tool-result` frames; they never enter
  `mastra_messages`.
- Inspect the stored message's `content.parts`: only `type: 'text'` is visible to the
  transcript (`message-handling.md`). A textless assistant message is a tool-only turn and
  disappears from the server-rendered history.
- That mismatch is the signal to fix the display policy/fallback, not the memory layer.

### Related

- `streaming-chat.md` — finalize-on-complete markdown mechanics; this
  reference extends its "card can be the last element" warning.
- `mastra-deltas` → `mastra-deltas/references/mastra-agent/sse-streaming.md` — `tool-result` event
  forwarding and the client/server event contract.
- `mastra-deltas` → `mastra-deltas/references/mastra-agent/message-handling.md` — `content.parts`
  normalization and the text-only transcript.

## When to Use

- A `clientEntry`/`.browser.tsx` holds a fetch/SSE **turn state machine** the
- You need the state machine (not the DOM) unit-testable in the server suite.
- An SSE/streaming chat updates an assistant bubble via `textContent` deltas and you want bold/lists/code/links in the final reply.
- You need markdown formatting without an `innerHTML` XSS risk.
- A tool-result card or approval gate can be the last element when the final text arrives, so the formatter must target the right node.
- For the tool-result display policy itself (skip plumbing, no raw JSON, empty-card coalescing) and the no-text fallback, see `streaming-chat.md`.
- A chat shows raw JSON, `[object Object]`, internal tool-search payloads, or a wall of
- A turn ends with tool cards and no assistant answer, or text after a tool result is
- You are adding a new tool to an agent chat and the generic renderer has no branch for its
- A client-side fallback vanishes after a frame/panel reload.
