---
name: remix3-mix-array-listener-rebind
description: "Use when a Remix 3 on() handler signal is aborted after handle.update() or pending UI stays stuck after a retry — keep mix-array descriptor positions stable instead of conditionally inserting entries before on()/ref()"
metadata:
  origin: auto-extracted
---

# Keep Mix-Array Positions Stable Around `on()` Handlers

**Extracted:** 2026-12-25
**Context:** Remix 3 client entries using `mix={[..., on(...)]}` where state updates toggle style descriptors, especially submit/pending buttons awaiting `rmx:navigation`'s `event.finished`.

## Problem

Conditionally inserting or removing a descriptor before `on(...)`/`ref(...)` in a `mix` array can cause the runtime to rebind the listener during the state update triggered by its own handler. The in-flight handler's `signal` is then aborted. Any pending promise continuation that checks `signal.aborted` returns early, leaving UI state stuck (e.g. a submit button stays on `Senden…` forever after a retry).

Observed in `app/ui/pending-submit.browser.tsx`: a failed submission showed a transient failure style by inserting `failureFeedbackStyle` before `on('rmx:navigation', ...)`. Starting a retry toggled the failure state off, `handle.update()` removed that descriptor, and the retry handler's signal was aborted mid-await. When `event.finished` resolved, `if (signal.aborted) return` skipped clearing pending state.

A separate TypeScript trap: `cond && css(...)` plus `.filter(Boolean)` also widens the mix element type and breaks `on` event inference. The spread form fixes typing, but changing descriptor positions still risks this runtime rebind. Keep handler positions stable.

## Solution

Keep the element's `mix` array shape and descriptor positions stable for its lifetime. Gate state-dependent styles with an attribute selector on an always-present descriptor instead of inserting/removing a descriptor before `on()`/`ref()`:

```tsx
const failureFeedbackStyle = css({
  '&[data-submit-failed]': {
    animation: 'pending-submit-failure 400ms ease-in-out',
    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
  },
  '@keyframes pending-submit-failure': {
    '0%, 100%': { transform: 'translateX(0) scale(1)' },
    '20%, 60%': { transform: 'translateX(-3px) scale(1.04)' },
    '40%, 80%': { transform: 'translateX(3px) scale(1.04)' },
  },
})

<button
  data-submit-failed={showingFailure ? 'true' : undefined}
  mix={[
    button({ tone: showingFailure ? 'danger' : tone, size }),
    fullWidth ? fullWidthStyle : undefined, // prop is stable for the lifetime
    failureFeedbackStyle, // always present, selector-gated
    on('rmx:navigation', async (event, signal) => {
      let token = {}
      activeSubmission = token
      state = 'pending'
      void handle.update()
      try {
        await event.finished
      } catch {
        if (signal.aborted || activeSubmission !== token) return
        // show transient failure and schedule reset
      }
      if (signal.aborted || activeSubmission !== token) return
      activeSubmission = undefined
      state = 'idle'
      void handle.update()
    }),
    stretch ? table.spacer : undefined, // prop is stable for the lifetime
  ]}
/>
```

If a conditional descriptor is unavoidable, keep every descriptor before `on()`/`ref()` identical across renders and place conditional entries only after the handler mixins; prefer the attribute-gated form above. Keep a submission token so a superseded handler cannot clear or fail a newer submission.

Regression test pattern (`app/ui/pending-submit.test.browser.tsx`):

1. Dispatch `rmx:navigation` with a deferred `finished` promise and reject it; assert failed feedback.
2. Dispatch a retry with a fresh deferred promise; assert pending label.
3. Resolve the retry promise; assert the button returns to its resting label (with one microtask flush). Without the stable mix array this stays stuck on the pending label.

## When to Use

- A Remix 3 `clientEntry` handler awaits `event.finished`/a promise and updates state that changes the element's `mix` array.
- Pending UI or a spinner remains stuck after a retry, failure toggle, or second submission.
- A handler observes `signal.aborted === true` immediately after its own `handle.update()` re-render.
- Refactoring conditional classes/styles next to `on()`/`ref()` in a `mix` array.
