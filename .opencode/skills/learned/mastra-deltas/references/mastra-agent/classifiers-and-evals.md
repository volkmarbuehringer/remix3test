# Classifiers, Classification JSON, and Evals

Consolidated from: `evaluation-model-classifier.md`, `llm-classification-json-parsing.md`, `evals-gates.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Mastra Classifier / ClassifierProcessor Against a Non-AI-SDK Provider

**Source:** `app/actions/mastra/evaluation-model.ts`, `workflow-classifier.ts`, `agents/support-agent.ts`  
**Extracted:** 2026-10-03  
**Context:** Using `Classifier` / `ClassifierProcessor` when the app chat model is a

**Re-validated:** 2026-10-22 against `@mastra/core` 1.79.0 (provider state is now a parts array; classifier answers may be a `RefusalAnswer`; the adapter implements `doDecide` with a legacy `doEvaluate` alias)
custom OpenAI-compatible object rather than an AI SDK evaluation provider.

### Problem

- `Classifier`, `ClassifierProcessor` and `ModelSelectionProcessor` accept only
  `EvaluationModelV4 | MastraEvaluationModel`. A plain custom chat model is not
  one, and no `@ai-sdk` evaluation provider is installed.
- Even with an adapter, a `Classifier` answer is **choice / score / boolean**
  (or a `RefusalAnswer`) — it cannot return free text, so it cannot replace a
  structured-output extractor.
- A `ClassifierProcessor` abort surfaces as a `tripwire` chunk that a stream
  mapper can silently drop.

### Solution

#### 1. Implement `MastraDecisionModelInterface` directly (no new dependency)

```ts
import type { MastraDecisionModelInterface } from '@mastra/core/classifier'

export function createEvaluationModel(options = {}): MastraDecisionModelInterface {
  return {
    specificationVersion: 'v4',
    provider: 'opencode-go',
    modelId: 'deepseek-v4.1-flash',
    supportedQuestionTypes: ['choice', 'score', 'boolean'] as const,
    async doDecide({ state, questions, abortSignal }) {
      let httpResponse = await doFetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { /* bearer + provider headers */ },
        body: JSON.stringify({
          model: modelId,
          temperature: 0,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT }, // JSON-only instruction
            { role: 'user', content: JSON.stringify({ state: promptState(state), questions }) },
          ],
        }),
        ...(abortSignal ? { signal: abortSignal } : {}),
      })
      let json = (await httpResponse.json()) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      let raw = extractAnswers(json.choices?.[0]?.message?.content ?? '')
      return { answers: normalizeAnswers(questions, raw), warnings: [], usage, response: { modelId } }
    },
  }
}
```

The system prompt asks for `{"answers":{"<questionId>": ...}}` only. Tolerate
markdown and prose by slicing the first `{` to the last `}` before `JSON.parse`.

`MastraDecisionModelInterface` still requires a legacy `doEvaluate`; assign it the
same function (`doEvaluate: decide`) because `MastraDecisionModel` selects
`doDecide` when the model provides it.

**Mastra 1.79 state shape.** `DecisionModelV4CallOptions.state` is now a
`DecisionModelV4State` parts array (`[{ type: 'json', value }]` for an object
state, `[{ type: 'text', text }]` for a string), not the raw
`DecisionModelV4Input` the adapter used to receive. Unwrap a single `json` or
`text` part before stringifying into the prompt, otherwise every prompt gains a
`[{"type":"json","value":...}]` wrapper the system prompt does not describe.

#### 2. Normalize strictly — never fabricate an answer

Choice `{type:'choice',choice}`, score `{type:'score',score}`, boolean
`{type:'boolean',probability}`.

**Mastra 1.79 refusals.** Every question type now also accepts a
`RefusalAnswer` (`{ type: 'refusal' }`), so `answers.intent.choice`,
`.score` and `.probability` are optional. Handle the missing choice; a
`ClassifierProcessor` gate should fail open on a refusal (same policy as
`errorStrategy: 'warn'`) or map it to the app's safe default (this app maps it
to `unclear`). The app's `blocksMutation` accepts `string | undefined` and
returns `false` for a refusal, so the gate needs no `type` check.

- Missing or unrecognized answer → **throw**.
- Present but out-of-range numbers → clamp; match a choice case-insensitively.

Why: a missing boolean defaulted to `0.5` passes any threshold above 0.5, and a
garbled choice defaulted to the first criterion hides a malformed response. A
throw is visible; the caller (a `ClassifierProcessor` with `errorStrategy: 'warn'`)
still fails open where the surrounding controls are safe.

#### 3. A `Classifier` cannot extract free text — pair it

```ts
let [intent, extraction] = await Promise.all([
  adminIntentClassifier.decide({ state: { message } }),
  extractionAgent.generate(message, {
    structuredOutput: { schema: entityExtractionSchema, jsonPromptInjection: 'system' },
  }),
])
// merge into the existing combined schema so classifyWithAgent() and every
// consumer keep their contract
```

Latency is about the slower call; token usage is roughly doubled.

#### 4. Register it, then gate with a processor

```ts
new Mastra({ classifiers: { adminIntent: adminIntentClassifier } })

new ClassifierProcessor({
  id: 'admin-mutation-gate',
  classifier: adminIntentClassifier, // or 'adminIntent' by key/id
  lastMessageOnly: true,
  errorStrategy: 'warn',
  onResult: (answers, { abort }) => {
    // blocksMutation accepts string | undefined; a refusal (no choice) passes.
    if (blocksMutation(answers.intent.choice)) abort('...')
  },
})
```

Keep the blocked set in an exported predicate built from shared `INTENTS`
constants so a rename cannot silently widen the gate, and unit-test the predicate
(no LLM needed), including `undefined` for a refusal.

#### 5. Forward the `tripwire` chunk, or the block is silent

`ClassifierProcessor` and `PromptInjectionDetector` abort with
`{ type: 'tripwire', payload: { reason, processorId } }` — **not** `type: 'error'`.
A `filterAndForward` that only maps `error` drops it, so the stream ends and the
user sees an empty reply.

```ts
} else if (type === 'tripwire') {
  fwd('message', { text: errorToText(p?.reason ?? 'Blocked by a guardrail.') })
  fwd('complete', {}) // a tripwire has no `finish` chunk, so the client never finalizes
}
```

#### 6. Set `maxProcessorRetries` explicitly

Configuring `errorProcessors` without an agent-level `maxProcessorRetries` logs a
warning and applies a safety cap of `3` (up to **4 model calls per turn**). Set it
on the shared agent scaffold.

#### 7. Test seam

`createEvaluationModel({ fetchImpl, apiKey, headers })` lets a hermetic test drive
a **real `Classifier`** through a mocked provider — no key, no network.

## Parsing LLM Classification Output Robustly

**Source:** `llm-classification-json-parsing`  
**Extracted:** 2026-08-18  
**Context:** Switched an admin intent-classification pipeline from keyword matching to `agent.generate()` (Mastra workflow agent). Code review surfaced three concrete LLM-output pitfalls that break classification in production despite green tests.

### Problem

When an LLM returns structured JSON for intent/action classification, naive parsing fails silently in three ways:

1. **Numeric fields where code expects strings.** LLMs commonly emit `"targetQuery": 42` (a JSON number) for an ID, but the parser checks `typeof x === 'string'` and silently emits an empty target. Downstream "resolve user" then reports "no target specified" — the primary flow breaks in production while tests pass (because the test double always emitted strings).
2. **Markdown-wrapped or noisy responses.** `JSON.parse(agent.text)` throws on markdown fences, prose around the JSON, or truncated output. You need tolerant extraction (scan for the first `{` and last `}`), not strict parsing.
3. **Unparseable/unmapped output has no safe outcome.** If the agent returns garbage or an action the pipeline can't execute, the pipeline must degrade to an explicit "unclear" state — never proceed with empty/partial data.

### Solution

A three-part pattern: tolerant extraction, explicit string coercion, and a discriminated result with a safe fallback.

```ts
// 1. Tolerant extraction — strip markdown/prose, scan braces
function parseIntentJson(text: string): Record<string, unknown> | null {
  let start = text.indexOf('{')
  let end = text.lastIndexOf('}')
  if (start !== -1 && end !== -1 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch { /* fall through */ }
  }
  return null
}

// 2. Numeric coercion — LLMs emit numbers for IDs
let raw = parsed.targetQuery
let targetQuery =
  (typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '').trim()

// 3. Discriminated result + safe fallback — never proceed on garbage
export type ClassifyResult =
  | { intent: string; targetQuery: string }
  | { unclear: string }
```

Key discipline points:

- **Coerce, don't assert**: accept both `string` and `number` for ID-like fields, then `String()`. Asserting `typeof === 'string'` bakes in an assumption LLMs routinely violate.
- **Bound the call**: pass `abortSignal: AbortSignal.timeout(ms)` to `generate`/`stream`. `abortSignal` is a first-class documented option on Mastra `Agent.generate` — no cast needed, and the agent loop rejects on abort.
- **Safe fallback**: unparseable/unmapped output returns `{ unclear }` — and in an event pipeline, `intent.unclear` has no downstream handlers that execute actions, so garbage can never trigger a write. Actionable intents require a non-empty target; query-style intents (e.g. "show all appointments") may legitimately have an empty one.
- **Expected timeouts are not errors**: `AbortSignal.timeout` rejection is control flow, not a fault. Check `err.name === 'TimeoutError'` and skip the error-level log.

### Superseded by structured output (when available)

As of 2026-10-02 this app runs its intent classifier with Mastra
`structuredOutput` instead of reading `agent.generate().text`, so the
tolerant-extraction half of this pattern (`parseIntentJson`) is gone. The
discipline worth keeping:

- **Make the schema tolerant, then coerce**: accept
  `z.union([z.string(), z.number(), z.null()])` for ID-like fields and normalize
  to a trimmed string in the consumer
  (`value == null ? '' : String(value).trim()`). A `.transform()` on the schema
  looks tidier but serializes the field to `{}` in the prompt-injected JSON
  schema, which drops the type guidance and invites the `null` you then have to
  handle.
- **Give "unclear" a schema slot** (`type: 'unclear'` + a `question` field)
  instead of relying on prose the parser cannot read. Make the field
  `.nullable()`: a model filling unused fields with `null` otherwise fails
  validation and loses the clarifying question.
- **Keep the discriminated `{ unclear }` fallback**: a schema mismatch or a
  thrown provider error must still degrade safely, never execute.
- **Force `jsonPromptInjection: 'system'`** for providers missing from Mastra's
  capability registry. Verified by smoke test (2026-10-02): `'auto'` resolves to
  native `response_format: { type: 'json_schema' }` even for a custom
  OpenAI-compatible gateway, with no schema in the prompt — so a provider that
  rejects `json_schema` degrades *every* classification to `unclear`. Injection
  is provider-agnostic and the response is still schema-validated; use `'auto'`
  only after confirming native support against the real provider.

## Running `runEvals` Gates Against App Agents

**Source:** `runEvals` gate harness (`app/actions/mastra/evals/`, `scripts/eval-mastra.ts`)  
**Extracted:** 2026-10-02  
**Context:** Adding a pass/fail eval gate (`runEvals` + `@mastra/evals/checks`) over the App Mastra agents, driven from a standalone script.

### Problem

`runEvals` reads like a pure scorer harness, but it drives a real agent run. Three
non-obvious constraints decide whether a gate can run at all — and a leaked
connection pool decides whether the runner script ever exits.

### Solution

#### 1. The target must be a real `Agent` (or `Workflow`)

`runEvals({ target })` accepts only an `Agent` or `AnyWorkflow`. A plain function
or fake object throws at runtime:

```
Failed to run experiment: Error generating result from target
```

So gates cannot be unit-tested deterministically without a live model. The cheap
always-on CI substitute is a **gate-definition drift test**: assert every
`mustCall` name is a real tool key via `agent.listTools()`. It runs without a key
and catches the failure that would otherwise fail silently (a gate name that
scores 0 forever).

#### 2. `requestContext` is per data item, not a top-level option

`targetOptions` omits `requestContext`, but each `RunEvalsDataItem` accepts its
own `requestContext?: RequestContext` (`@mastra/core/dist/evals/run/index.d.ts`).
Build one per journey (`createActorRequestContext(actorId)`) and actor-scoped
tools (`requireActorId(requestContext)`) run under `runEvals` — the harness
covers the customer agent, not just the support agent.

#### 3. Gate names are runtime tool keys

`checks.calledTool(name)` matches the JavaScript property key on the agent's tools
object (`listRecentAppointments`), **not** the `createTool({ id })` value
(`list_recent_appointments`). A gate written with the id scores 0 forever.

```ts
const tools = await supportAgent.listTools()
const runtimeNames = new Set(Object.keys(tools)) // gate against these
```

Gate-only runs are supported — `scorers` is optional when `gates` is provided.
`result.verdict` is `'passed' | 'scored' | 'failed'` and is **omitted** when every
gate returned `notScorable()`; treat only an explicit `'failed'` as failure.

#### 4. The runner script must exit explicitly

The app's Mastra storage is a `pg.Pool`, so a script that queries through it keeps
live sockets and **does not terminate** after logging success (verified: a pooled
`pg` query with no explicit exit hangs until an external timeout). End the runner
with `process.exit(0)`, or close the store's pool. A CI step that prints "all
gates passed" and then hangs reads as a timeout, not a pass.

## When to Use

- A `Classifier`/`ClassifierProcessor`/`ModelSelectionProcessor` needs a model the
- Considering replacing a structured-output extractor with a `Classifier` (it
- A guardrail works in a direct `generate()` probe but the chat reply is empty
- Tuning error-processor retry cost.
- Building an LLM-based intent/action classifier that returns JSON
- Parsing `agent.generate()` text into structured actions with a fallback state
- Any LLM JSON field that holds an ID or number but is typed as string
- Event/agent pipelines where unparseable model output must degrade safely (never execute on garbage)
- Adding `runEvals` gates over the app agents, or wiring them into CI
- Deciding which agent a journey can target (actor-scoped tools need a per-item requestContext)
- A gate never passes and the tool name looks right (check the runtime key)
- A Node script or test using the app's Postgres-backed Mastra storage hangs after
