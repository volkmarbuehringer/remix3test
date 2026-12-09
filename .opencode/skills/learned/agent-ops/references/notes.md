# Agent Ops Notes

Consolidated from: `action-buttons.md`, `output-formatting.md`, `context-budget-and-boundary.md`, `parallel-session-disjoint-artifacts.md`, `drift-causes-and-example.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Question Options as Action Buttons

**Source:** `agent-ask-user-action-buttons`

### Problem

When an agent asks a question with a small set of single-select options (e.g., "Lock user 5?" with options `["Confirm"]` or `["Lock user 5", "Cancel"]`), rendering them as radio buttons + a separate "Confirm" button requires two clicks and extra visual noise. The "Confirm" button itself is superfluous — each option is already meaningful. If the user just wants to proceed without selecting an action, the text input is always available.

### Solution

When the question uses single-select mode and has 6 or fewer options, render each option as a direct inline action button. Clicking a button immediately submits that option's value without requiring a separate confirmation click.

```typescript
let useButtons = !isMulti && optionList.length <= 6

if (useButtons) {
  let btnGroup = document.createElement('div')
  btnGroup.style.display = 'flex'
  btnGroup.style.flexWrap = 'wrap'
  btnGroup.style.gap = '6px'

  for (let opt of optionList) {
    let optBtn = document.createElement('button')
    optBtn.textContent = opt.label
    optBtn.onclick = () => {
      btnGroup.querySelectorAll('button').forEach((b) => (b.disabled = true))
      handleAnswer(opt.label)
    }
    if (opt.description) {
      optBtn.title = opt.description
    }
    btnGroup.appendChild(optBtn)
  }
  el.appendChild(btnGroup)
} else {
  // Fall back to radio/checkboxes + Confirm button
  // for multi-select or large option sets (>6)
}
```

**Result:**

```
Before:                         After (≤6 single-select options):
┌──────────────────┐           ┌──────────────────────────┐
│ Lock user 5?     │           │ Lock user 5?             │
│ ◉ Lock user 5    │           │ [Lock user 5] [Cancel]   │
│ ◉ Cancel         │           └──────────────────────────┘
│ [Confirm]        │
└──────────────────┘
```

### Key details

- **Threshold**: ≤6 options, single-select only. Beyond that or multi-select, keep the checkbox + confirm pattern since selecting multiple inline buttons is awkward.
- **Double-submit guard**: Disable all buttons in the group on first click rather than clearing the bubble (which creates a jarring visual gap).
- **Descriptions**: Preserve option descriptions via `title` attribute on buttons.
- **Text input always remains**: The user can type a new message instead of clicking any button — the text input below the chat is never removed.

## Agent Instructions Need Explicit Output Formatting

**Source:** `agent-instruction-output-formatting`

### Problem

When an LLM agent's instructions say "Report the results" or "Present the findings" without specifying the exact format, the agent often:

- Summarizes generically ("No issues found", "All good") even when the tool returned specific data
- Omits individual items and only reports aggregate counts
- Invents plausible-sounding but factually incorrect summaries
- Places tool output data in the wrong conversational context

This is a failure of **instruction underspecificity** — the LLM optimizes for brevity/fluency over data fidelity when not explicitly constrained.

**Real-world example:** A Mastra workflow agent was told "Report the results" after a consistency check tool ran. Instead of presenting the actual user names and pending appointment counts from the tool output, the agent invented a generic German "alles in Ordnung" (everything's fine) message — silently discarding the data.

### Solution

In agent instructions, always specify:

1. **The exact output shape** of the tool (what fields are returned)
2. **A template** for how to present data in the response
3. **An anti-pattern to avoid** (explicit "do not" rule)

### Before (vague — agent invents generic response)

```
- consistency_check: Run checks. Returns results.
- Report the results.
```

The agent responds: "All consistency checks passed. Everything looks good." (even when the tool returned `{ users: [{name: "Max", pendingCount: 3}] }`)

### After (specific — agent uses actual data)

```
- consistency_check: Run checks.
  Returns { users: { id, name, email, pendingCount }[], total }.
  You MUST present the actual users and counts — never invent a generic message.

- When presenting results: if users is empty say "No users found."
  If users has entries, say "{name}: {pendingCount} pending" for each.
  Always include the total count.
```

The agent responds: "2 users found: Max (3 pending), Erika (1 pending). Total: 4 pending appointments."

### Pattern Template

```
- <tool_name>: <description>
  Returns <exact shape>
  You MUST <specific presentation rule>

- When presenting <check> results:
  If <condition>: "<exact template>"
  Always include <required field>.
```

Apply this pattern to:
- Consistency/validation tools
- Data query tools (user lists, appointment lists, etc.)
- Any tool that returns structured data for the agent to relay

## Context budget, opener, and anti-patterns

Formerly part of `session-checkpoint-handoff` (now § Checkpoint Handoff in `agent-ops`).

### Context budget heuristic

Raw percent is a proxy, not the trigger. Decide by:

- **Distance to the next green checkpoint.** Small and known → continue. Open-ended exploration → bank the current checkpoint first.
- **Uncommitted tacit state.** High context + low tacit state → safe to push. High context + high tacit state → checkpoint now.

A fixed threshold (for example "stop near 50%") is a blanket proxy for "the remaining work is large and unknown". Keep it as a tripwire, not as the decision.

### Next-session opener

Prefer opening the new session by **reviewing the committed work** (fresh perspective, no anchoring to the author's reasoning), then continuing from the follow-up prompt. The review costs nothing extra and often catches what the author session rationalized away.

### Anti-patterns

- Starting a fresh session mid-work "to be safe".
- Exiting with an arbitrary open task instead of landing a checkpoint.
- Carrying a hard bug as memory rather than a failing test or a ruled-out note.
- Starting new features when context is already high.
- Doing an unrelated side task in the running session "because it came up".
- Committing or formatting from one session while a parallel session has uncommitted work in the same tree (`git add -A`, repo-wide `format:fix`).
- Writing a shared skill or `AGENTS.md` from the session that did not produce the lesson.
- Treating a fixed context percentage as the sole trigger.

## Parallel sessions keep artifacts disjoint

Formerly part of `session-checkpoint-handoff` (now § Checkpoint Handoff in `agent-ops`).

### Unrelated work opens a new session

A request that is not part of the current session's task does **not** belong here — not even a quick one. Fresh sessions are cheap (durable artifacts carry the state), so there is no reason to append unrelated work to a focused session:

- It contaminates the working tree and the eventual commit with changes that do not belong to this task.
- It forces the review/learn step to reason about two unrelated things at once.
- It spends the context budget this session needs to reach its checkpoint.

When an unrelated request arrives, do not "fit it in": open a new session and handle it there. The one exception is a true blocker of the current task — then it is related work by definition.

### Parallel sessions keep artifacts disjoint

A fresh session for unrelated work may run alongside another active session — that is allowed, but never create an artifact that mixes the two. Shared mutable state (the working tree, the index, generated files, shared skills) is the risk, and a checkpoint is exactly when it surfaces:

- **Commits:** stage explicit pathspecs (`git add <your files>`). Never `git add -A` or `git commit -a` while another session may have uncommitted work — that would capture their changes under your message. If both sessions edited the same file, serialize: coordinate before either commits.
- **Formatter / build / generated output:** a repo-wide `format:fix` or generator can rewrite the other session's files. Scope tooling to your own edit set; see the `dev-gotchas § Format Triage` skill for separating formatter noise from real content.
- **Skills, `AGENTS.md`, docs:** only the session whose work produced the lesson writes it. Never capture the parallel session's context into a shared skill.
- **Verification:** typecheck/tests can fail because of the other session's in-flight edits. Verify against your own change and report it, rather than "fixing" their work.
- **Branch / worktree:** prefer a separate branch or worktree per parallel session; at minimum keep every commit's pathspec to your own change.

## OpenSpec pre-sync: drift causes and worked example

**Context:** Self-service appointments page where implementation diverged from specs (removed Endzeit field, removed ID column, removed text search). Delta specs must be updated before syncing.

Formerly part of `openspec-presync-delta-reconciliation` (now § OpenSpec Pre-Sync in `agent-ops`).


### Problem

After implementing an OpenSpec change, the delta specs may no longer match the actual implementation. Syncing outdated delta specs to main specs creates inaccurate documentation that describes features, fields, or behaviors that don't exist. This leads to confusion in future sessions and erodes trust in the spec system.

Common causes of drift:

- Code review feedback removes/renames fields
- UX simplification removes UI elements (columns, filters, form fields)
- Technical constraints force a simpler approach than originally specified

### Example

**Before (outdated delta):**

```
#### Scenario: Create form has no user field
- **WHEN** user clicks "Neu"
- **THEN** the form panel shows fields: Ressource, Titel, Datum, Startzeit, Endzeit
```

**After (reconciled — Endzeit was removed, always 1 hour):**

```
- **THEN** the form panel shows fields: Ressource, Titel, Datum, Startzeit
- **THEN** the end time is always 1 hour after the start time (no end time selection)
```
