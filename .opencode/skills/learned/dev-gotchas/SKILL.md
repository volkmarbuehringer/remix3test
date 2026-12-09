---
name: dev-gotchas
description: "Use when a TypeScript/JavaScript pattern behaves unexpectedly (async function returning void resolving early, a re-entrancy guard claimed after await, TS7 recursive assignability flipping with module ordering, typeof import() rejected by consistent-type-imports, exactOptionalPropertyTypes TS23xx errors, spread Maximum call stack size exceeded, copy-pasted multi-line object blocks, process.env or matchMedia snapshots breaking test overrides, narrowing lost in nested functions, as-unknown-as bridges, opt-in lint rules like consistent-return), a rate limiter blocks unexpectedly (default maxAttempts=1 breaking multi-step flows, windowMs=0 silently blocking same-ms requests), a repo-wide format:fix (oxfmt/prettier/black/gofmt) rewrote files you never edited, a tools.write payload dies with a bare parse error or generated source lost a backslash, or a whole-file write persisted a harness line-truncated marker."
user-invocable: false
origin: consolidated
---

# Dev Gotchas: TypeScript, Rate Limiter, Format Triage & Agent Write Safety

Consolidated from 5 former learned skills (`typescript-gotchas`, `rate-limiter-pitfalls`, `format-fix-diff-triage`, `truncated-output-write-recovery`, `file-write-payload-escapes`). The TypeScript references are merged into five namespace digests; the rate-limiter traps are inline; the format-triage procedure is inline; the two write-safety skills share one digest under `references/agent-write-safety/`. Everything vendor-supplied (official TypeScript docs, the vendor `remix` / `mastra` skills, package READMEs) stays authoritative — sections below are deltas only.

## Load Only The Sections You Need

| You need... | Section | References |
| --- | --- | --- |
| A TS/JS pattern behaves unexpectedly — async void, re-entrancy, TS7 assignability, exactOptionalPropertyTypes, spread overflow, env snapshots, lost narrowing, lint rules | § TypeScript | `references/typescript-gotchas/` (5 digests) |
| A rate limiter blocks unexpectedly — maxAttempts=1 default, windowMs=0 same-ms trap | § Rate Limiter | this file |
| format:fix rewrote files you never edited — classify format-only vs content by whitespace-stripped hash before reverting | § Format Triage | this file |
| A generated write died with a parse error or lost a backslash, or a whole-file write persisted a display-truncation marker | § Agent Write Safety | `references/agent-write-safety/` |

## TypeScript

_(formerly `typescript-gotchas` — references live under `references/typescript-gotchas/`; 14 micro-references were merged into five digests on 2026-12-09)_

For the language and compiler APIs themselves, use the official TypeScript docs; for Remix-specific type wiring, use the vendor `remix` skill and the package READMEs this repo points at.

### Load Only The References You Need

| Symptom / task involves... | Start with |
| --- | --- |
| `await fn()` returns before the async work finishes; a retriggerable action sets `busy` after an `await`; a central config `const` or module-scope `matchMedia` snapshot ignores a runtime override | `references/typescript-gotchas/async-and-environment.md` |
| Identical code typechecks in one file but errors in another after a pin bump; oxlint rejects `typeof import()`; `exactOptionalPropertyTypes` TS2379/TS2375/TS2345/TS2322/TS2412/TS2769; a guarded `let` is still `T | undefined` in a nested function; an `opts?: any` cannot become `unknown` | `references/typescript-gotchas/type-system.md` |
| Tests cannot substitute a top-level import captured in a closure/map; a vendor helper now throws where a coercion defaulted; the same `as unknown as VendorInterface` repeats at 3+ call sites | `references/typescript-gotchas/testable-imports-and-adapters.md` |
| Spreading a large array throws `Maximum call stack size exceeded`; the same multi-line object block is copy-pasted across call sites; building a typed async-generator event pipeline; a vendor payload loses events through a strict zod schema | `references/typescript-gotchas/runtime-and-boundaries.md` |
| Enabling an opt-in oxlint rule that fires on many sites and every fix must be behavior-preserving (`consistent-return`, `no-array-sort`/`no-array-reverse`, `no-shadow`, `no-floating-promises`) | `references/typescript-gotchas/lint-rule-remediation.md` |

### Core Rules

- **Return a promise from async work that the caller awaits.** A `void` return (or a cancel function) makes `await fn()` resolve immediately; return `Promise<void>` and resolve on every exit path.
- **Claim an in-flight guard before the first `await`.** A guard assigned after the awaited I/O lets a double-click run a non-idempotent write twice; `If-Match`/ETag does not dedupe it.
- **Use call-time accessors for anything a test can override.** A module-load `const` freezes `process.env`/`matchMedia`; keep fixed flags as constants and expose `isProductionEnv()`-style reads.
- **Narrow into a fresh binding inside inline closures.** Captured `let` narrowing survives an arrow that never reassigns it, not a hoisted `function`; this repo bans local `const` (`prefer-let-locals`), so bind a never-reassigned `let` after the guard.
- **Replace a validating vendor helper only after auditing the cast boundaries.** A helper that throws turns a tampered `as`-cast field into a 500; fix the boundary once with a runtime whitelist and count call sites with `grep -rn … | wc -l`.
- **Route test seams through one resolver.** ES module namespaces are frozen, so a module-level mutable variable plus a setter is the test seam; a direct `getAgent`/import bypasses it silently.
- **Use `.nullish()` and per-field `.catch(undefined)` at vendor zod boundaries.** `.optional()` rejects the vendor's `null`, and one unexpected nested field otherwise drops the whole event.

### When to Use

- A TypeScript/JavaScript behavior is surprising: an await returns too early, a recursive type check flips with ordering, a type-import lint rule fights the annotation you need, a test cannot control an imported dependency, or a vendor helper now throws where a coercion used to default.
- You are writing or reviewing async "pump"/stream utilities, diagnosing flaky TS7 compile errors, or migrating a codebase to stricter type-import and runtime-validation rules.
- A user-triggerable async action can run twice and performs a non-idempotent write.
- A shallow call tree throws `Maximum call stack size exceeded` — suspect a large-array spread/`apply` before recursion depth.
- You enable a lint rule and need behavior-preserving fixes across many sites.

---

## Rate Limiter

_(formerly `rate-limiter-pitfalls` — the two references are inlined here)_

Covers two traps in `createRateLimiter` from `app/utils/rate-limiter.ts`:

- **`maxAttempts` defaults to `1`** — only one request per window. Size it from the request waterfall: count the expected requests (e.g. initial + answer + tool decision = at least 3; the worked example uses 5). Set `perKey: true` (per-IP) or `perUser: true` so one user cannot starve another.
- **`windowMs <= 0` silently blocks same-ms requests.** `entryCount` tests `Date.now() - entry.firstAt > windowMs`; with `windowMs=0` two same-millisecond requests give `diff = 0`, which is not `> 0`, so the entry never expires. Guard the disabled case with an early return before any window logic.
- **Detection signals:** sequential tests on the same rate-limited action fail non-deterministically; "Too many requests" appears in dev/test with `windowMs=0`; tests only pass with arbitrary `setTimeout(5)` workarounds.

### When to Use

- Adding a rate limiter to any endpoint that is part of a multi-step request flow.
- Debugging 429 responses that appear only sometimes during normal workflows.
- Setting `windowMs=0` in dev/test to disable rate limiting.

---

## Format Triage

_(formerly `format-fix-diff-triage` — content is inline below)_

**Extracted:** 2026-10-05

**Context:** A session ran the repo-blessed `npm run format:fix` to normalize its own edits. The formatter rewrote ~25 files the session never touched — the committed baseline itself was not formatter-clean — while the working tree simultaneously held the user's own uncommitted work (feature edits, a dependency bump). The goal: keep the session diff focused without reverting anyone else's changes.

### Problem

- `git status` cannot distinguish "dirtied by my formatter run" from "dirty before the session started" — there is no snapshot of session start.
- You must not blanket-revert unrelated files: some contain pre-existing content edits, and `git checkout --` would destroy work you did not do.
- `git diff -w` / `--ignore-all-space` misclassifies: re-wrapping changes line breaks, and the formatter often **adds trailing commas**, which are non-whitespace tokens — so real reformat-only files still show as content changes.

### Solution

Compare each unrelated file against HEAD with **all whitespace stripped** — reflow is then invisible; only token changes survive:

```bash
for f in $(git diff --name-only); do
  case "$f" in <files-you-actually-edited>) continue ;; esac
  a=$(git show "HEAD:$f" | tr -d '[:space:]' | md5sum | cut -d' ' -f1)
  b=$(tr -d '[:space:]' < "$f" | md5sum | cut -d' ' -f1)
  if [ "$a" = "$b" ]; then echo "FORMAT-ONLY: $f"; else echo "CONTENT:     $f"; fi
done
```

- **FORMAT-ONLY** → token content identical to HEAD → safe: `git checkout -- "$f"`.
- **CONTENT** → leave it. It either holds pre-existing edits *or* is formatting that added trailing commas/semicolons. The classifier has **no false negatives** (commas count as content), so its only error mode is keeping harmless noise — the safe direction. Never revert a CONTENT file to "clean up" a diff.
- Afterwards re-verify once (`npm run typecheck` / build): the reverted files are provably whitespace-identical, so one check settles it.

Prevention and companion traps:

- Prefer the scoped formatter over the repo-wide one once a dirty baseline is discovered: `npx oxfmt <your-files> --write` (or `npx prettier --write <files>`, `black <files>`, `gofmt -w <files>`). A repo-wide run only makes sense if the baseline is formatter-clean to begin with.
- If a new file you created is imported by your modified files, it shows as `??` in `git status`; `git add` of just the modified files yields a broken tree in CI. Stage every `??` file your change introduced together with the edits.
- Keep an explicit list of the files your session actually edited — it is the `case` allowlist above and the source of truth for what belongs in the commit message.

### When to Use

- After a repo-wide format run, `git status` lists files outside your edit set.
- Asked to "revert the formatter noise" on a tree that also contains someone's uncommitted work.
- Before committing from a shared/dirty working tree, to separate your change from the baseline.

---

## Agent Write Safety

_(formerly `file-write-payload-escapes` and `truncated-output-write-recovery` — one digest under `references/agent-write-safety/`)_

Two failure modes that leave a file which parses, formats, and type-checks: a `tools.write` payload is a program literal first (backticks and `${` can break or silently rewrite it), and a whole-file write built from `Read`/display output can persist a display-truncation marker. Both need read-back verification, not just `tsc`.

### Load Only The References You Need

| Task involves... | Start with |
| --- | --- |
| A `tools.write`/`run_code` payload dies with a bare parse error, or generated source lost a backslash (`/s+/` for `/\s+/`) | `references/agent-write-safety/write-payload-and-truncation.md` § Payload escapes |
| A file contains a literal `... (line truncated to N chars)` marker or dropped trailing sections after a whole-file write | `references/agent-write-safety/write-payload-and-truncation.md` § Truncation recovery |
| Deciding whether a scratch probe may stay in the tree before the typecheck/lint gate | `references/agent-write-safety/write-payload-and-truncation.md` § Keep scratch programs out of the checked-in tree |

### Core Rules

- **Pick the transport from the payload**: `String.raw` only when the payload has no backticks and no `${`; otherwise single-quoted lines, with `String.fromCharCode(96)` for backticks. Never "escape harder" inside one template literal.
- **A successful write is not a correct write**: read the file back and grep the high-risk lines (regexes, `\u`, backticks); `/s+/g` for `/\s+/g` is valid TypeScript.
- **Treat a truncation marker as corruption, never as content**: find the introducing commit with `git log -S`, restore from `<bad-commit>^`, and re-apply only the intended later edits.
- **Prefer `edit` over whole-file writes for existing files**, especially when the source came from `Read`/display output; regenerate large table rows from git/JSON/database.
- **Delete probes before the gate**: `tmp/` is gitignored but still typechecked, and an untracked root file still fails `oxlint`.

### When to Use

- A `run_code`/`tools.write` call dies with `Expected ',', got 'ident'` or `Expected a semicolon` while the payload looks correct.
- You are about to write TS/TSX/Markdown whose content contains backticks or `${`.
- Generated source compiles but behaves oddly — check for a lost backslash first.
- A file contains a literal line-truncation marker, or a whole-file rewrite was based on tool output.
- A scratch probe exists before the repo's verification gate.

### Related

- `dev-gotchas § Format Triage` — the adjacent tool-induced corruption: a repo-wide formatter rewrote files outside the session's edit set.
- `remix3 § Tooling > Testing` → `remix3/references/remix3-testing/testing-methodology.md` — `/tmp` is private to one command execution; scratch artifacts belong under the repo's gitignored `tmp/`.
