# ADR-007: Demo surfaces are labeled showcase features

**Status:** Accepted · **Date:** 2026-12-12

## Context

The 2026-11-29 architecture review (and its 2026-12-12 re-review) flagged an
unanswered question: is this app a product or a Remix showcase? The answer
decides the fate of the demo surfaces that ship in production URLs — the
`Client-Test` entry in the admin nav (`app/ui/navigation.ts`), the public
`/scroll-restoration` page, and the routed `/ui` component gallery. Treating them
as product features would mean gating or deleting them; treating them as
showcase features means keeping and labeling them.

## Decision

This app is a **Remix showcase**. The demo surfaces are intentional showcase
features, not production functionality to remove. They stay reachable, but must
be **clearly labeled as demos** so a visitor is not misled about what is product
behavior. The labeling work (a visible "Demo"/"Showcase" affordance on
`Client-Test`, `/scroll-restoration`, and `/ui`) is tracked as a WP5 follow-up;
this ADR records the decision that unblocks it. No demo surface is deleted or
hidden behind a production flag as a result of this decision.

## Alternatives considered

- **Product — gate demos out of production.** Rejected: the showcase mission is
  the point of these surfaces, and hiding them in production removes their value.
- **Product — delete demos.** Rejected for the same reason; deletion also throws
  away working reference implementations of frame/scroll/UI patterns.

## Consequences

**Positive:** the showcase surfaces keep their reference value; the decision is
explicit instead of an open review question; WP5 labeling has a clear mandate.

**Negative:** demo routes remain part of the production attack/maintenance
surface, so they stay subject to the same auth, validation, and rate-limit
guards as any other route — labeling is a UX affordance, not a security boundary.
