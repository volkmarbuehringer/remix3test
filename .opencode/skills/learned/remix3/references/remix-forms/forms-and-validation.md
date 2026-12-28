# Form Validation and Admin Grid State

**Consolidated:** 2026-12-17 from `validation-and-schema.md`, `admin-grid-state.md`; 2026-12-27 absorbed `.claude/skills/remix3-form-context-field-helper` and `.claude/skills/remix3-server-form-validation-parity`.
**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` (source `9ab112e2`) and the chapter 11 re-audit.

## What This Covers

The `parseSafe`-based direct re-render pattern and the schema traps that come with it. Read this when the task involves:

- Re-rendering a form with `status: 400`, `formValues`, and `fieldErrors`
- Resolving the target row before parsing so a missing row is not a silent 400
- Preserving values in inputs and `<select>` elements
- Using `parseSafe` with declarative schemas
- The `coerce.number()` empty-select pitfall and Postgres `number` vs URL `string` mismatch
- Cross-field validation and multi-step wizard state on POST
- Testing validation failure (400) and mutation success (303)

For admin grid state and the 400 grid-error path, see the sections below.

## Pattern: direct re-render

Use the guide's `parseSafe` re-render pattern (`node_modules/remix/guides/11-forms-and-mutations.md` §"Return validation failures with the form"): resolve the target row first, then parse, and on failure re-render with the raw submitted values plus per-field issues and `{ status: 400 }`. The deltas below are what the guide cannot know.

**Value priority:** on failure, `formValues` (raw submitted strings) > row data (DB) > defaults. Read them in the render function, not the factory closure — a clientEntry keeps setup state across frame reloads (see `remix3 § UI > Frames`).

**Checkboxes restore their submitted state, not error presence (2026-12-26):** the settings delete-account confirmation checkbox was `defaultChecked={deleteError ? true : undefined}`, so a missing-confirmation 400 re-rendered it checked. Pass the submitted state (`context.formData.get('confirmDelete') === 'on'`) through the error renders and use that for `defaultChecked` (`app/actions/settings/controller.tsx`, regressions in `controller.test.ts`).

### Resolve the target row before parsing

The guide changed at `eaa28493` (#12509): the edit action loads the album and
returns 404 before `parseSafe`. Do the same in every update action.

If parse runs first, a deleted/missing row with an invalid body enters the 400
branch. That branch renders with `editRow: null`, so an edit panel gated on
`editRow || creating` never renders and `fieldErrors` have nowhere to display —
a silent failed save. The same missing row with a valid body reaches the
not-found PRG, so the status depends on body validity.

```ts
let existing = await findRow(context.db, id)
if (!existing) {
  flashError(context.session, 'Eintrag nicht gefunden.')
  return redirect(gridUrl(formData), 303) // or 404, matching the surface
}

let parsed = s.parseSafe(schema, formData)
if (!parsed.success) {
  let data = await loadPageData(context, {
    editRow: existing,
    formValues: readFormFieldValues(keys, formData),
    fieldErrors: issuesToFieldErrors(parsed.issues),
    ...gridStateOverrides(gridStateFromFormData(formData)),
  })
  return renderPage(context, data, { status: 400 })
}
```

- Reuse `existing` in the 400 branch; do not re-query.
- Keep the app's missing-row convention: grid editors flash + PRG 303; full-page
  records may return 404. Do not let a missing row render a 400 with no form.
- Fixed in the `resources`, `offerings`, and `appointments` update handlers on
  2026-12-05; regression tests cover missing row + invalid body. The
  `webhook-requests` update (resolve `getWebhookRequest` before
  `parseWebhookRequestPayload`, flash + PRG missing rows) and the service-backed
  `/admin/clients-service` update (load `getClient` before parsing and reuse it
  in the 400 render instead of re-querying) follow the same order since
  2026-12-15. Admin users passes `toSafeUser(existingUser)` as `editRow` and
  omits an absent optional `role` from `formValues` so a partial submit cannot
  fabricate a customer role or raw-row metadata.
- Audit any handler that still calls `parseSafe` before `findOne`/`fetchEditRow`.

### Select Fields: Preserve Selection

`<select value>`/`<select defaultValue>` are supported since #12204: the renderer matches the select's winning value against each option's value (as strings) and marks the option `selected` on the server; hydration preserves it. Precedence is select `value` → `defaultValue` → option `selected`.

Use `defaultValue` for the initial choice on a server-rendered or validation re-render:

```tsx
<select name="role" defaultValue={formValues?.role ?? row.role}>
  <option value="customer">Customer</option>
  <option value="admin">Admin</option>
</select>
```

`defaultValue` is initialization-only: a select that is reused with a new value still needs per-option `selected` (or a `ref`). For a controlled select, pass `value` and call `handle.update()` in the change handler.

## Schema Validation

Use `s.parseSafe` (never `s.parse`) with declarative `app/utils/*-schema.ts` schemas — the guide's §"Parse and save the submitted form" is canonical. The app deltas follow.

### Localize Built-In Check Messages by `code`, Not `message`

`s.parseSafe(schema, value, { errorMap })` is the only place a vendor check's `code`
(`string.min_length`, `string.max_length`, `string.email`, `enum.invalid_value`, ...)
reaches application code: Standard Schema issues expose only `message` and `path`, and
`createIssue()` drops the code before returning them. Comparing the English default
message to translate it breaks whenever the vendor rewords a check, and silently falls
back to English when it does.

```ts
let parsed = s.parseSafe(clientSaveSchema, formData, { errorMap: clientErrorMap })
```

- `refine()` **with an explicit message** bypasses `errorMap` (the message is already
  final); `refine()` without one emits `refine.failed` and goes through the map.
- `path[0]` distinguishes fields that share a code — `name` and `email` both use
  `string.max_length`, so the same code needs different German copy per field.
- Keep `issuesToFieldErrors(parsed.issues)` for the field→message map; the messages are
  already localized at parse time.
- Reference implementation + regression test: `app/actions/client/controller.tsx:105`
  (`clientErrorMap`), `app/actions/client/controller.test.ts`.
- **Explicit refine messages stay final (2026-12-26):** the built-in `maxLength()`
  check takes only a number and emits English. Where a form's message must be
  German, replace it with `.refine((v) => v.length <= LIMIT, 'Titel darf höchstens
  80 Zeichen enthalten.')`; `app/utils/appointment-schema.ts` does this for both
  appointment form schemas (also giving `AppointmentTitleAutocomplete` a native
  `maxLength` prop) and `appointment-schema.test.ts` pins the exact message.
  Check a schema's `.pipe(maxLength(...))` calls before assuming an `errorMap`
  exists — only the client and admin-user form schemas pass one.

### Schema with coerce.number() + .refine()

Declarative schema in `app/utils/offering-schema.ts:8` (`offeringSaveSchema`) — `f.object` + `f.field`, `coerce.number().refine(...)` for ids/minutes, and `s.string().refine(...)` for the date. No hand-written validation.

### Trim before length checks

The guide's `albumText` (§"Define the input schema") trims **before** the length check:

```ts
const albumText = s.string().transform((value) => value.trim()).pipe(checks.minLength(1))
```

`minLength(1)` checks raw characters, so a whitespace-only value passes it. The
app's table `beforeWrite` hooks then trim the same column, so the write is either
rejected by `validate` (`DataTableValidationError` → unhandled 500 for a required
column) or silently stored as `''` (no table-level required rule). Use the shared
`trimmedText()` from `app/utils/schema-utils.ts`:

```ts
name: f.field(s.defaulted(trimmedText(), '').pipe(minLength(1)))
email: f.field(s.defaulted(trimmedText(), '').pipe(email()))
```

- Compose `trimmedText()` before `pipe(...)`; `s.defaulted(trimmedText(), '')`
  still returns the default without running the transform, and the outer
  `minLength` runs on that default, so a missing field keeps failing.
- Trim text fields only — never passwords (spaces are valid password
  characters). Trim email before `email()` so `" user@example.com "` is accepted
  and normalized the same way the table hook normalizes it.
- Covered in this app: admin user name/email, register name/email, login email,
  resource name and description (description fixed 2026-12-15: an 8-space value
  passed `length >= 8` and was saved as `''` after the controller trim), admin
  list title, client name/email, appointment title, and lists/api-list
  title/description. Regression: `app/input-validation.test.ts`.

### Whole-Number IDs in Form and JSON Schemas

`coerce.number()` accepts any finite number (`1.5`, `1e30`) and `s.number()` does
the same, so a refine of `n > 0 && Number.isFinite(n)` still lets fractional or
unsafe integers reach int4/bigint SQL (`invalid input syntax for type integer`).
The offering, admin-appointment, wizard, and customer JSON appointment schemas
therefore require `Number.isSafeInteger(n) && n > 0` for `resource_id`/`user_id`
and `Number.isSafeInteger(v)` for epoch-ms `date` / JSON minute fields.

- `coerce.number()` returns a JS number, but the database parameter is still an
  int4/bigint; `Number.isFinite` is not a whole-number check.
- Raw-SQL writers bypass `table()` hooks and SQL type casts still reject
  fractional values; the schema is the first boundary.
- A valid integer that references a missing row is still an unhandled FK 500 on
  raw-SQL inserts. Check existence before writing (`/verwaltung/offerings`,
  `/verwaltung/appointments`, `/appointments/new` step 2, `/verwaltung/offerings/config`
  fixed 2026-12-26) and return a 400 `fieldErrors`/`formError`; a race-y constraint
  failure around the write maps to the same 400.
- String minute fields need the same strictness before `Number()`: `Number('  ')` is
  `0`, `Number('600.5')` is fractional, and `Number('0x1e0')` is `480`. `/verwaltung/offering-configs`
  create/update accepted fractional minutes and stored them (breaking the later integer
  `int4range` week insert); `parseMinuteValue()` now requires `/^\d+$/` and a safe
  integer in `0..1440` (fixed 2026-12-26, `offering-configs.test.ts`).
- For an option set shared by request validation and table writes, put the values in
  one browser-safe util (`app/utils/client-options.ts`, added to `remix.json`
  `allowFiles`) and import it in both the `fd` form schema and the table `validate`
  hook (`clients.role`/`status`) so the two boundaries cannot drift.
- Optimistic-concurrency headers/body fields (`If-Match`, `_if_match`) are untrusted
  too: accept only a non-negative safe integer, not `Number(...)` + `Number.isFinite`
  (fractional/unsafe values became a bogus 409 predicate); return 400 for malformed
  present values (fixed 2026-12-26 in the `/lists` write controller).
- Query-string equivalents (`?limit=1.5`, `?ids=1e30`, `?load=1.5`,
  `?week_start=abc`) are covered in `remix3-data-table/data-table.md` §"Pagination
  bounds"; regressions: `app/input-validation.test.ts` (fractional/missing
  form and JSON ids, whitespace resource description).

### `coerce.number()` Empty-Select Pitfall

When a `<select>` has a disabled placeholder option (`<option value="">`), the browser sends `""`. `coerce.number()` fails immediately with **English** `"Expected number"` before `.refine()` can produce a **German** message.

From the `coerce.js` source:

```
// Empty string → immediate failure, .refine() never runs
if (trimmed.length === 0) return fail('Expected number', ...)
```

**Fix:** pre-check empty select values in the controller before `parseSafe` (e.g. `app/actions/verwaltung/appointments/controller.tsx:339`), returning the 400 re-render with `fieldErrors: { resource_id: 'ist erforderlich.' }`.

**Failed approach:** `s.string().refine(...).pipe(coerce.number()).refine(...)` — TypeScript fails because `.refine()` after `.pipe()` still expects the string type predicate:

```typescript
// Does NOT work:
f.field(
  s.string()
    .refine(v => v.trim() !== '', 'ist erforderlich.')
    .pipe(coerce.number())    // ← changes type to number
    .refine(n => n > 0, ...)  // ← .refine() still expects string type
)
```

**Related: PostgreSQL integer vs URL string type coercion in `<option selected>`**

`<option selected={resolvedId === res.id}>` silently fails when `res.id` is a `number` from PostgreSQL but `resolvedId` is a `string` from URL params. PostgreSQL `integer` columns return as JS `number` through `pg`, while `URLSearchParams.get()` and `FormData.get()` always return strings. `===` is strict — `"5" === 5` → `false`.

With select-level `value`/`defaultValue` the renderer compares as strings, so this coercion disappears; keep the `String()` guards only for per-option `selected`.

Use `String()` on both sides:

```tsx
// ✅ Works for both number and string types
<option selected={resolvedId != null && String(resolvedId) === String(res.id)}>
```

Detection: if a `<select>` shows the wrong option after a validation redirect but works on initial load, the runtime types likely differ. Log `typeof res.id` vs `typeof resolvedResourceId` to confirm.

### `selected` and empty strings: `""` is not `null`

`<option selected={resolvedId != null && String(resolvedId) === String(res.id)}>` is
still wrong when the preserved value is an empty string. A cleared `<select>`
submits `""`; `"" != null` is `true`, so no resource option matches and the browser
falls back to the **first** option — the field visually shows a choice while the
inline error says `ist erforderlich.`.

Normalize "no value" once and give the select a real disabled placeholder option
selected exactly when empty:

```tsx
let resourceValue =
  resolvedResourceId != null && String(resolvedResourceId) !== "" ? String(resolvedResourceId) : ""

<select name="resource_id" required>
  <option value="" disabled selected={resourceValue === ""}>Ressource auswählen...</option>
  {resources.map((res) => (
    <option key={res.id} value={res.id} selected={resourceValue !== "" && resourceValue === String(res.id)}>
      {res.name}
    </option>
  ))}
</select>
```

Render the placeholder in **both** create and edit modes: edit mode also re-renders
from `formValues` on a failed submit, and the same empty-string fallback would
otherwise show the first row.

### Multi-Source Fields: Pick the Source, Then Validate

When two controls feed one setting — the page-size preset `<select name="pageSize">`
plus the optional free-form `<input name="pageSizeCustom">` in
`app/utils/get-page-size.ts` — parse both as defaulted strings, pick the source in a
`.transform()`, then validate the **selected** value. Validating each field
independently cannot express "custom wins when filled": a required `pageSize` rejects a
custom-only submit, and two always-valid strings let an invalid custom value reach the
controller.

```ts
const pageSizeSubmission = f
  .object({
    pageKey: f.field(s.defaulted(s.string(), '')),
    pageSize: f.field(s.defaulted(s.string(), '')),
    pageSizeCustom: f.field(s.defaulted(s.string(), '')),
  })
  .transform((value) => ({
    pageKey: value.pageKey,
    rawPageSize: value.pageSizeCustom.trim() !== '' ? value.pageSizeCustom : value.pageSize,
  }))

export const pageSizeFormSchema = pageSizeSubmission
  .refine(
    (value) => isValidPageSize(Number(value.rawPageSize)),
    `Ganze Zahl zwischen ${PAGE_SIZE_MIN} und ${PAGE_SIZE_MAX} erforderlich.`,
  )
  .transform((value) => ({ pageKey: value.pageKey, pageSize: Number(value.rawPageSize) }))
```

- The first `.transform()` selects the source; it must not validate.
- `.refine()` runs on the selected value, so an invalid custom field fails even when the
  select is valid. `Number('')` and `Number('  ')` are `0`, so "both blank" fails too.
- The final `.transform()` restores the original parsed shape
  (`{ pageKey, pageSize: number }`), so controllers and `s.parseSafe` tests need no change.
- Both fields live in the same `<form>`. The custom input uses
  `type="number" min={PAGE_SIZE_MIN} max={PAGE_SIZE_MAX} step={1} inputMode="numeric"` so
  the browser blocks out-of-range/fractional values before the POST.
- A saved value outside the presets must still render as the selected option
  (`pageSizeOptions(current)` in `app/utils/get-page-size.ts`); otherwise a legacy custom
  size silently jumps to a preset.
- Progressive enhancement: `page-size-select-sync.browser.tsx` mirrors a chosen preset
  into the custom input (and prefills an empty input on focus), while
  `page-size-custom-keys.browser.tsx` maps PageUp/PageDown to presets and Home/End to the
  bounds; arrows stay native ±1. Without JS the fields stay independent and the empty
  custom field falls back to the select.
- `s.defaulted` is safe here because it wraps only `s.string()`; the range check lives on
  the object-level `.refine()` **after** the source-selection transform, so the default
  path is still validated.

**Test anchors:** `app/utils/page-size.test.ts` ("prefers the free-form custom size over
the preset select", "falls back to the preset when the custom field is blank", "rejects
an invalid custom size even when the select is valid"); `app/actions/notifications/controller.test.ts`
and `app/actions/admin/admin-page-size.test.ts` cover the POST round-trip.

### Announce and focus server-rendered errors

Server-rendered field errors are not announced by default, and focus stays where it
was before the frame re-render. Add all three:

- `role="alert"` on each error element and on the form-level banner.
- `aria-invalid="true"` plus `aria-describedby` pointing at the error element id on
  the rejected control. At the current pin, `aria-invalid={true}` and
  `aria-invalid="true"` both serialize as `aria-invalid="true"` (verified with
  `renderToString`; the string form is still used in most admin pages). What matters
  is pairing it with `aria-describedby` and giving the error element an `id` — an
  `aria-invalid` alone does not link the message to the field.
- Render `FormErrorFocus` from `app/ui/form-error-focus.browser.tsx:10` inside the form; it focuses the first `[aria-invalid="true"]` and is a no-op on a clean page. Two refinements found on `/verwaltung/offering-configs` (2026-11-16):
  - A **form-level** error (`formError`) has no invalid field to focus. Mark its banner with `data-form-error` + `tabIndex={-1}` and let `FormErrorFocus` fall back to it, otherwise focus lands on `document.body` after the submit button is replaced.
  - The `ref` that runs the lookup is **not guaranteed to run again** when a frame reload re-renders the panel: the reconciler can reuse the entry's node, so the error markup is rendered but focus is never moved. Repeat the lookup on `handle.frame`'s `reloadComplete` (scheduled from `handle.queueTask`, cleaned up with `handle.signal`). `app/ui/editor-autofocus.browser.tsx` is the counterpart: it must skip autofocus when the form already contains `[aria-invalid="true"]` or `[data-form-error]`, or it steals the focus the error entry just set. Browser tests: `app/ui/editor-autofocus.test.browser.tsx`; e2e: `app/actions/verwaltung/offering-configs-ux.test.e2e.ts` ("shows the form-level error inside the panel and focuses it").
  - Parity (2026-12-15): the offerings create/edit panels, the offerings week/config panels, and the admin appointments form-level banner also render `FormErrorFocus` (where missing) and mark the banner `data-form-error` + `tabIndex={-1}` so focus never falls to `body`.

### Shared Utilities: `app/utils/schema-utils.ts`

Instead of local `issuesToFieldErrors` and `extractFormValues` functions, import from `app/utils/schema-utils.ts`. The shared `readFormFieldValues` is equivalent to the old `extractFormValues` — it reads raw string values from FormData before coercion, preserving exactly what the user typed.

### Native form decoding (`fd.parseSafe`, experimental)

`app/actions/auth/controller.tsx` uses
`remix/data-schema/experimental/form` for the login form
(`fd.object`/`fd.text`/`fd.password`). The API does not replace
`app/utils/schema-utils.ts` everywhere; it is useful when the native control
kind and failed-submission restoration matter.

- `fd.text`/`fd.password` decode missing **and empty** entries to `undefined`;
  `fd.number` also treats whitespace as empty. Wrap the value schema in
  `s.optional(...)` when blank should reach the next layer (the login password
  uses `fd.password(s.optional(s.string()))` so a blank password stays a 401
  from `verifyCredentials()` rather than becoming a 400 field error).
- Text is not trimmed by `fd`; keep the existing `trimmedText()` transform
  before `emailCheck()`/length checks.
- Failure gives `errors.fields` as `Readonly<Record<string, string[]>>` (take
  the first message for the app's `Record<string,string>` page props),
  `errors.form` for form-level messages, and `values` for restoration.
  Passwords are always omitted from `values`; other sensitive scalars use
  `{ sensitive: true }`.
- `fd.parseSafe` validates once after decoding; a form object is also Standard
  Schema, so core `s.parseSafe` works but drops restoration/projected errors.
  Keep the stable `s.parseSafe` path for forms that already have explicit
  `formValues` handling; the experimental export may change in a patch release.

### Shared browser/server forms with `form.Context` (experimental)

**Adopted 2026-12-16** in the Client Lab edit panel (`app/actions/client/public/client-form-schema.ts`, `client-edit-form.tsx`; pin `9514c0df`). Use this when one schema must drive both browser validation and server decoding; skip it when explicit `formValues` props already cover the need.

- **Keep the canonical `fd.object(...)` schema in `public/`** so server code and the browser `clientEntry` import one object. Paths that still use `formValues` can call `s.parseSafe(schema, formData, { errorMap })`; the `form.Context` path passes the failed `fd.parseSafe(...)` result directly as `submission`.
- **Browser localization needs descriptor-level `errorMap`.** `form.control()` validates via `validateField(scalar, raw, [field])` (`@remix-run/ui/src/form-context.ts:324`) without server parse options. Set `{ errorMap: clientErrorMap }` on each `fd.text(...)` descriptor; `fd.parseSafe(..., { errorMap })` alone localizes server errors but leaves browser messages in vendor English.
- **Authored `defaultValue` wins over submission restoration.** `fieldValidity` builds attributes as `{ ...config.attrs, ...props }` (`@remix-run/ui/src/form-control.ts:198`), so `defaultValue={row.name}` overrides `submission.values.name` and failed values look lost. Compute `defaultValue={restored(key, rowValue)}` from `submission?.values`. For `<select>`, validate the restored value against allowed options and fall back to the row value; an invalid/empty submission matches no option and the browser silently selects the first one.
- **`s.defaulted()` suppresses automatic `required`.** `getConstraints()` checks whether the schema accepts `undefined`; `s.defaulted(...)` accepts it. Author `required`/`minLength`/`maxLength` where native constraints are needed.
- **Never import `app/ui/restful-form.tsx` from a browser `clientEntry`.** It imports `remix/middleware/async-context` → `node:async_hooks` and CSRF server code. Render a plain `<form method="POST">`, add hidden `_method`, and serialize the SSR token from `tryGetCsrfToken()` into the entry as `csrfToken`.
- **`exactOptionalPropertyTypes`:** pass `submission` conditionally with `{...(submission !== undefined ? { submission } : {})}`. Do **not** define field-helper props by extending `Props<'input'>`/`Props<'select'>` and rendering a variable `type` under `exactOptionalPropertyTypes`: Remix's JSX props are discriminated on literal `type`/`role`/`list` branches, so `Props<'input'>` is a union that rejects `TextType` and drags in conflicting `never` fields. Use explicit narrow props and render literal `type` branches (`switch`/`case` returning `<input {...shared} type="email" />`, …) with a shared attribute object; omit unused `role`/`list` from the narrow surface.
- **Omit explicit `undefined` so schema constraints and restoration survive.** `form.control(field)` builds native constraints/restored values and `fieldValidity` merges element props over them; spreading `required: undefined`, `maxLength: undefined`, or `defaultValue: undefined` wipes those generated attributes and stops submission values restoring. Build the shared attribute object with an `omitUndefined` filter (`Object.entries(props).filter(([, value]) => value !== undefined)`) so only defined props reach the control.
- **Migration seam:** adapt legacy `{ formValues, fieldErrors }` into `{ values: formValues ?? {}, errors: { fields: { key: [message] } } }` so service-backed routes keep working while the direct panel adopts `form.Context`.
- **Reusable field markup:** `app/ui/form-field.tsx` exports `TextField`, `SelectField`, and `CheckboxField`, which wrap the label/required marker/hint/`role="alert"` error markup and attach `form.control(field)` plus the app's input mixins. The hint id derives from the binding (`${field.id}-hint`) and is only added to `aria-describedby` when the field has a hint; `form.control` appends `field.errorId` when errors exist. `TextField` drops explicit `undefined` props so authored props do not wipe schema-derived `required`/length constraints or `form.control()`'s failed-submission value restoration; it also supports `editorAutofocus` (`data-editor-autofocus-field`), `inputMix`, `controlWrapMix`, `controlSuffix`, and `footer` for the password reveal/complexity affordances. `CheckboxField` covers `fd.checkbox()` fields (use `toggle` for the admin settings-row layout; authored `defaultChecked` must be computed from `submission.values`/the stored row). Client Lab edit (`public/client-edit-form.tsx`) and create (`public/client-create-form.tsx`, a client entry wrapped by `create-page.tsx`) both use it; the create wrapper adapts its legacy `{ formValues, fieldErrors }` props with `adaptFormSubmission` in `app/actions/client/form.ts`. Server-only grids (offerings, appointments, lists, etc.) still hand-wire fields until they get their own browser-safe schemas/client entries.
- **Admin Users adoption (2026-12-25):** `app/actions/admin/users/public/schema.ts` exports the shared `AdminUserFormSchema` (`fd.object`/`fd.text`/`fd.password`/`fd.checkbox`, descriptor-level `errorMap` localizing `value.required`, `string.min_length`/`string.max_length`/`string.email`, and `enum.invalid_value`). Only field constraints live there; password complexity, duplicate-email, self/last-admin disable guards, and role-transition guards stay in `controller.tsx`, which parses with `fd.parseSafe(schema, formData, { errorMap })` and builds `userSubmission()` failures (never including the password) for business messages. `public/admin-user-form.tsx` exports `AdminUserEditForm`/`AdminUserCreateForm` client entries rendering plain `<form method="POST">` with hidden `_method`/`_csrf`, `GridStateHiddenInputs`, `data-rmx-target`, and `form.root()`; `app/ui/admin-users-page.tsx` computes action/cancel/CSRF/grid props server-side. `app/ui/admin-users-fields.tsx` binds the shared fields through `TextField`/`SelectField`/`CheckboxField`, validates restored role options, keeps the password empty on errors, and composes the toggle/checklist/reveal affordances. Keep `formError` failures on the form banner (`role="alert" tabIndex={-1} data-form-error`) so `FormErrorFocus` can land there; page-level `formError` is only for grid-only destroy guards. `app/utils/input-limits.ts` is browser-shared (allowlisted in `remix.json`) so the schema reuses the server ceilings; `PASSWORD_MIN_LENGTH` lives there and is re-exported by `password-complexity.ts`. Note: control IDs are now `handle.id` binding-derived (`...-field-role`), not the old per-panel `au-role`/`au-c-role` prefixes — tests should select by `name`/binding rather than hardcoded id.
- **Tests:** browser `render()` covers blur/input/server-error feedback; an e2e must wait for a `ref`-set hydration marker (e.g. `data-client-edit-form-ready`, `data-admin-user-form-ready`) to exercise the real `clientEntry` import/id path. Admin Users anchors: `app/actions/admin/users/public/admin-user-form.test.browser.tsx` (live email/name/password validation, server restoration/non-password echo, form-level error focus), `app/actions/admin/admin-users-form.test.e2e.ts` (hydrated edit validation + create server 400 restoration/focus), `app/actions/admin/admin-users.test.ts` (controller), `app/html-conformance.test.ts`, and `app/asset-boundary.test.ts`. In browser tests resolve an error from the control's `aria-describedby` tokens by finding the element with `role="alert"`; do not assume the last token is the error id — with no visible error the only remaining token may be the hint id (`-hint`), whose `getElementById` is non-null and would make clearing assertions fail. Server tests must assert the rendered response, not just the status: `400` + visible error text, `role="alert"`, `aria-invalid`/`aria-describedby`, preserved values, one `data-form-error`/form-level occurrence (or two when a field error repeats the copy), and checkbox state. Probe invalid POSTs through the real router and grep the response HTML when a schema key may not map to a control.

### Cross-Field Validation

Cross-field rules (e.g. `endMin > startMin`) remain manual post-parse checks in the controller, matching the timeboxer demo pattern for domain validations that involve multiple fields. Return the 400 re-render with both `formError` and the field error (reference: `app/actions/verwaltung/appointments/controller.tsx:375`).

### Multi-Step Wizard State Preservation

In a multi-step wizard, POST has no query params, so `context.url.searchParams` is empty on a validation re-render and URL-derived wizard data (offerings, slots) breaks. Extract `resource_id`, `day`, and `step` from `formData` at the top of the action, pass them as loader overrides on every error path, and let the loader fall back to URL params for GET. Reference: `app/actions/appointments-new/controller.tsx:224` (`wizardResourceId`/`wizardDay`).

**Map split schema fields back to rendered controls (2026-12-26):** the appointments-new step-2 form renders `day_start` (`dayMs:minutes`), `title`, `resource_id` and `step`, while `appointmentsNewSaveSchema` validates the derived `start_min`, `date`, and `resource_id`. On schema failure, forward `start_min`/`date` issues onto `fieldErrors.day_start` (the fieldset carries `aria-invalid`, `aria-describedby="wiz-day-start-error"`, and `tabIndex={-1}`) and turn a missing/invalid `resource_id` into `formError` displayed on the step-1 resource picker; otherwise the 400 response silently drops the issue (`app/actions/appointments-new/controller.tsx`, regressions in `controller.test.ts`). Step 1 now renders `formError` with `role="alert"` + `data-form-error` + `FormErrorFocus`, so the deleted-resource branch (`Ressource nicht gefunden.`) is visible too.

## Testing Form Validation

- Pass `redirect: 'manual'` to `router.fetch`; otherwise the test follows the redirect and cannot assert the 400 response.
- Include `_csrf` in the `URLSearchParams` body for CSRF-protected routes.
- Assert the 400 status, preserved `value="..."` in the returned HTML, the localized error text, `role="alert"`/`aria-invalid`/`aria-describedby`, and the error count (one form-level `data-form-error`, or two occurrences when a field error repeats its copy). For a mutation's success, assert the **303** `Location` header (the `redirect()` 302 default stays for GET-only redirects). Add schema unit tests for exact localized messages; browser/e2e checks cover native `maxLength` and restored checkbox state.
- Reference tests: `app/actions/client/controller.test.ts`; admin-users form guards (`app/actions/admin/users/public/admin-user-form.test.browser.tsx`, `app/actions/admin/admin-users-form.test.e2e.ts`); wizard/config side-panel cases in `app/actions/appointments-new/controller.test.ts` and `app/actions/verwaltung/offerings-index.test.ts`; checkbox restoration in `app/actions/settings/controller.test.ts`.

## `s.defaulted` Returns Its Default Without Running the Wrapped Schema

**Discovered:** 2026-10-17 — agent-events prompt schema (`85a552c` fix for review on `154acc3`)
**Revalidated:** 2026-12-26 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (`@remix-run/data-schema` 1.0.0; `defaulted` still at `src/lib/schema.ts:666`, default fast path `:671-678`).

## Vendor fact (version-pinned)

`@remix-run/data-schema` at preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (the current install):

- `src/lib/schema.ts:666` — `export function defaulted<input, output>(...)`
- `src/lib/schema.ts:671-678` — when the input is `undefined`, `defaulted` resolves the
  default and returns `{ value: resolved }` **immediately, without invoking the wrapped
  schema's `~run`**. Validations (`.refine`, `.check`, `.transform` chains, etc.) built
  into the wrapped schema never execute for the default path.

The vocab README recommends the pattern without this caveat:

- `node_modules/remix/src/data-schema/README.md:97` — "When you want a fallback value,
  prefer `s.defaulted(s.string(), '')`"

## How it bites: defaulted → required

A form field that is both defaulted and required silently accepts the default:

```ts
// WRONG: a missing `message` field parses as '' and SUCCEEDS.
message: f.field(
  s.defaulted(
    s.string().refine((v) => v.length > 0, 'Message is required'),
    '', // <- returned as-is; the required refine never runs
  ),
)
```

The chain runs only when a string value is present. With `f.field`, a missing entry
passes `undefined` to the inner schema (`src/lib/form-data.ts:231`, `value ?? undefined`),
which `defaulted` swallows into the default.

**App case:** `app/actions/agent-events/controller.tsx` — `promptSchema`. The agent prompt
must fail fast with a 400 on a missing message. With `s.defaulted`, the missing field
parsed to `''`, and validation "succeeded"; the empty message only got caught later
inside the SSE stream (`handlers/validate.ts`), turning a fail-fast 400 into a
fail-slow in-stream rejection. Customer-visible strings were unchanged in this case,
only latency/behavior — but with non-trivially-validated fields the default can
**bypass validation entirely** and be written to the database.

## Rule

- Do not wrap a required / validated field schema in `s.defaulted`. Let the missing field
  fail the base type check; map the generic failure message at the response boundary if
  needed. For `promptSchema`, dropping `s.defaulted` means a missing field fails
  `s.string()` with "Expected string", and `promptIssueMessage()` folds that into the
  canonical "Message is required" 400 — restoring the pre-schema fail-fast behavior.
- `s.defaulted` is fine when the default is itself always valid (e.g. the
  `pageSize`/`pageKey` fields in `app/utils/get-page-size.ts`, where the defaulted
  strings mean "not provided" and the real range check lives on the object-level
  `.refine()` **after** the source-selection `.transform()`; see
  `forms-and-validation.md § Multi-Source Fields`).
- Cross-check every existing `s.defaulted` whose wrapped schema carries `.refine`s: the
  default path has never been validated by them.

## Test anchor

`app/actions/agent-events/prompt-schema.test.ts` — "rejects a missing message field (no
silent empty catch-all)" and the `promptIssueMessage` fold cases. A minimal
reproduction of the vendor behavior:

```ts
let chain = s.string().refine((v) => v.length > 0, 'required')
s.parseSafe(chain, '')                 // fails: required
s.parseSafe(s.defaulted(chain, ''), undefined) // succeeds: ''
// Ran directly against the current install — see the line refs above.
```

---

## Admin Grid State Preservation

### What This Covers

Keeping admin CRUD grid state (sort/filter/pagination) across a failed POST, and the error-display rules for the admin frame. Read this when the task involves:

- A shared `loadXxxPageData(context, overrides?)` used by both GET and POST-error renders
- Hidden inputs and `app/utils/grid-state.ts` helpers
- `renderGridFormError` and why the grid error path returns **400** (HTML 4xx fragments still swap into the frame)
- Page-level vs form-level error banners, and avoiding double display
- URL-selected side panels (`?config=`, `?addweek=`) that must reopen on a 400
- Optional update fields: keeping absence real so a partial submit cannot rewrite the row
- Adding a URL-query-param filter through the 8+ grid/controller/UI touchpoints, or separating status tabs from text search
- Unicode escapes in JSX text

For the core validation pattern, see § Pattern: direct re-render above. For adding a new filter end-to-end, see §"URL-Param-Driven SQL Filter Checklist" below.

### Admin Forms: Grid State Preservation

Admin CRUD forms often have sort/filter/pagination state that must survive POST error re-renders. Use hidden form inputs + a shared `loadPageData` override pattern.

#### Shared Page Data Loader

Extract one `loadXxxPageData(context, overrides?)` used by both the GET index and every POST-error re-render. `overrides?.foo ?? urlParam` — the override wins, the URL is the fallback. Include the grid fields (`offset`, `hasMore`, `prev/nextOffset`, `sortColumn`, `sortDirection`, `filter`) plus the panel/error fields (`editRow`, `creating`, `formValues`, `fieldErrors`, `formError`).

Reference: `app/actions/admin/webhook-requests/controller.tsx:100` (`loadPageData`), `app/actions/client/controller.tsx:177` (`loadGridData`) and `:249` (`renderClientsError`).

#### Reopen URL-Selected Panels on 400

A side panel selected by a URL query (`?config=<id>`, `?addweek=true`) disappears
on POST because the action path carries no query. `loadPageData` must accept
override selectors too, and the failure branch must force them on:

```ts
let data = await loadPageData(context, {
  configResourceId: resourceId,
  addWeek: false,
  creating: false,
  editRow: null,
  formValues,
  fieldErrors,
  formError,
  ...gridStateOverrides(gridValues),
})
return renderPage(context, data, { status: 400 })
```

- Without the override, the 400 response renders the grid with no panel; field
  errors are invisible even though values are preserved.
- For a panel whose rules/fields come from the DB, derive the rendered controls
  from `formValues` when present, falling back to stored data only on GET.
- Reference: `app/actions/verwaltung/offerings/controller.tsx` (`configSave`,
  `weekGenerate`) and the 2026-12-05 regression tests.

#### Grid State from FormData

Hidden inputs carry sort/filter/pagination across POST. `app/utils/grid-state.ts` exposes `gridStateFromFormData`, `gridStateToParams`, and `gridStateOverrides`; spread the last one into the loader:

```typescript
let gridValues = gridStateFromFormData(formData)
let data = await loadPageData(context, {
  creating: true,
  formValues,
  fieldErrors,
  ...gridStateOverrides(gridValues),
})
```

`gridStateOverrides()` (typed `GridStateOverrides`) is the single place the six loader overrides are built — one spread replaces the per-branch getter block that used to be copy-pasted into every re-render branch, and the sort direction flows through `gridStateDirection()`'s whitelist, so an invalid `_order` falls back to the caller's default instead of reaching a raw-SQL `ORDER BY` compiler (which throws). Adding a new grid field means adding it inside `gridStateOverrides()` once; existing branches need no change.

#### Optional Update Fields: Keep Absence Real

`readFormFieldValues()` fills every key with `''`, so a field omitted from a partial submit still looks present. If the update schema allows optional fields (e.g. `s.optional(s.enum_([...]))`), `formValues` then overrides the row with `''`; if `editRow` is rebuilt from raw values, the edit panel shows fabricated defaults (Viewer/Active, a blank date) and a later save writes them back.

Keep absence real: delete keys the form did not submit before building `formValues`, and load the current row instead of rebuilding `editRow` from raw values.

- Required fields stay in `formValues` (empty when omitted) so their errors remain visible; only absent optional keys are deleted.
- The edit panel's `<select>`/date controls then fall back to `row.*`.
- Do **not** rebuild `editRow` from raw values; load the current row.
- Trigger: a partial/API PUT that omits optional fields and fails another field. Browser forms submit every control, so normal UI submissions are unaffected — but the schema explicitly supports omission.
- Parse with `parseSafe(schema, formData, { errorMap })` so vendor check messages are localized by `code`; `issuesToFieldErrors()` then only keys them by field. See § "Localize Built-In Check Messages by `code`, Not `message`" above.
- Reference implementation: `app/actions/client/controller.tsx:207` (`readClientFormValues`) and the partial-PUT test in `app/actions/client/controller.test.ts`. Admin users does the same for its optional `role` field and passes the stored `toSafeUser(existingUser)` as `editRow` (2026-12-15; no `buildEditRowFromRaw` rebuild or extra metadata query).

#### Keep an Open Edit/Create Panel Across Grid Navigation

Sort, pagination, status-tab, and clear-search links are plain GET navigations. If
they omit `editing`/`creating`, the frame reload closes the panel. Append the open
mode to every grid-navigation URL and add hidden inputs so the search form does the
same:

```ts
function withPanelState(href: string, editingId: number | null | undefined, creating: boolean) {
  let panel = editingId ? `editing=${editingId}` : creating ? 'creating=true' : ''
  return panel ? href + (href.includes('?') ? '&' : '?') + panel : href
}
```

- Do not append `creating` to row edit links (`buildEditUrl` already sets `editing`);
  do not append `editing` to the create link (`buildCreateUrl` sets `creating`).
- The search form needs hidden `editing`/`creating` inputs too.
- Reference: `app/actions/client/grid-page.tsx` (`withPanelState`) and
  `app/actions/client/grid-page.test.ts`.

#### Admin Grid Error Path: `renderGridFormError` returns 400

When an admin **grid** page routes its validation-error re-render through `renderGridFormError` (`app/ui/admin-grid-error.tsx`), the response is **status 400**, matching vendor guide 11 ("Return validation failures with the form"). The frame transport renders HTML 4xx bodies (`app/assets/frame-response.browser.tsx`, asserted in `app/assets/frame-response.test.browser.ts` — a 400 fragment is `render`, not an error card), so the inline errors and preserved values still swap into the frame.

This is the `/admin/users` pattern. A grid action using this helper asserts 400. Reference calls: `app/actions/client/controller.tsx` (`renderClientsError`), `app/actions/admin/lists/controller.tsx` (`renderListsError`).

**Contrast:** full-page / non-admin-frame forms also use `context.render(<Page/>, { status: 400 })` (direct re-render, § Pattern: direct re-render), and the Verwaltung panel editors (offerings, appointments, resources, offering-configs) pass `{ status: 400 }` on the same error paths. If a spec/test still says "returns 200" for a validation re-render, it predates this convention — change it to 400 (see `app/actions/admin/admin-lists.test.ts` and `app/actions/admin/admin-users.test.ts`).

#### Form Error Banner Styles

Two banners: page-level solid `table.errorBanner` (`app/ui/mixins/admin-table.ts:636`) and form-internal subtle `formErrorBanner` (e.g. `app/ui/admin-offerings-create-page.tsx:41`), both using the danger background/foreground tokens. The form variant uses the background at ~8% opacity with a 1px border.

#### Avoid Double Error Display

When a form panel is open, render `formError` only inside the form; gate the page-level banner with `!hasFormPanel` so it does not double-display (`app/actions/client/page.tsx:77`). On layouts whose right-hand side can be a non-edit/create panel too (`/verwaltung/offerings` config and add-week), gate with the wider `!hasSidePanel` flag: `!hasFormPanel` rendered the same `formError` above the grid and inside the open config/week panel (fixed 2026-12-26; `offerings-index.test.ts` asserts one occurrence and one `data-form-error`). Give page-level `formError`/`error` banners `role="alert"` as well, and `role="alert"` on error elements that are not wrapped by `FormField`/`form.Context` (the admin lists title/description error divs were missing it, fixed 2026-12-26). Keep `formError` (form validation) and `error` (destroy flow) strictly separate — never chain them.

#### JSX Text Content Warning

Unicode escapes like `\u00e4` are NOT interpreted in JSX text content (only in `{}` expressions). Use actual UTF-8 characters or a JSX expression:

```tsx
// WRONG — renders literal "\u00e4" in browser
<option>ausw\u00e4hlen</option>

// RIGHT
<option>auswählen</option>
<option>{'ausw\u00e4hlen'}</option>
```

### URL-Param-Driven SQL Filter Checklist

The touchpoint checklist for adding a new URL-query-param filter (e.g. `?status=pending`) that drives a SQL `WHERE` clause across a controller, its UI, forms, and wizard steps. Read this when adding or extending a grid/table filter, or when an active filter tab resets to the default view.

#### Touchpoint Checklist

Adding a new URL-query-param filter that drives a SQL `WHERE` clause requires touching 8+ places across the controller, UI, forms, and wizard steps. Follow this in order.

##### 1. GridState utility (`app/utils/grid-state.ts`)

- Add field to `GridState` interface
- Add reader in `gridStateFromURL`, `gridStateFromForm`, `gridStateFromFormData`
- Add writer in `gridStateToParams`
- Add accessor helper (`gridStateStatus()` pattern); `gridStateOverrides()` picks the new field up
  automatically, so existing re-render branches need no change

##### 2. Controller — data layer (`app/actions/<route>/controller.tsx`)

- Import the gridState accessor
- Add field to data interface (`status?: string` in `AppointmentsNewPageData`)
- Add field to `load*PageData()` overrides `Pick<>` type
- Read from URL: `let val = overrides?.val ?? (context.url.searchParams.get('val') || undefined)`
- Add SQL `WHERE` clause (parameterized, after period/other filters)
- Return field in data object

##### 3. Controller — render function

- Pass `val={data.val}` to the page component

##### 4. Controller — thread through all action override calls

Every `load*PageData()` call with overrides needs `val: gridStateVal(gridValues)` — especially POST error paths where `context.url.searchParams` is empty. Check all:

- Rate limit errors
- Validation errors
- Past date / business rule errors
- Exclusion constraint errors
- Not-found errors

Also add to explicit redirect URL params in wizard step transitions:

```
if (gridValues.val) params.set('val', gridValues.val)
```

##### 5. UI — page component (`app/ui/<page>.tsx`)

- Add `val?: string` to props interface
- Destructure `val` from handle props
- Update local URL builder functions to accept and pass `val`
- Thread `val` through calls to imported URL builders (`buildSortUrl`, `buildPaginationUrl`, `buildCreateUrl`, `buildEditUrl`, `buildCancelUrl`)
- Add filter UI (button group, select, etc.)
- For segmented tab links, see the active filter-tab note below — don't omit the active tab's param just because it is active
- Add `val` to `GridStateHiddenInputs` state
- Pass `val` to sub-page components (edit, create panels)

##### 6. Sub-page components

- **Edit page**: Add to props interface, add to `gridState` object
- **Create page**: Add to props interface, add to `gridState` object

##### 7. Form component (`app/ui/<form>.tsx`)

- Destructure `val` from `gridState`
- Pass `val` to `buildCancelUrl()`

##### 8. Wizard step components (if applicable)

- Add `_val` hidden input to each step's form
- Update local URL builder functions (`buildPeriodUrl`, `buildBackUrl`) to pass `gridState.val`
- Update "Abbrechen" links to use `buildCancelUrl` with `val` instead of bare base URL
- Import `buildCancelUrl` from `./mixins/admin-urls.ts`

##### 9. Tests

- Test: default behavior (no param)
- Test: param set to each valid value
- Test: param filters correctly (verify content present/absent)
- For filters that exclude data (e.g., "expired"), insert test data directly via SQL if the controller blocks creation of matching records

#### Active Filter-Tab Self-Links Must Not Drop the Active Param

When the segmented filter UI (e.g. period/status tabs) encodes the default filter by omitting a query param, do not generate the active tab's href with the same omission. Omitting the param is only correct when the tab's value actually equals the route's default (e.g. `pending`), not merely because the tab is active. `?status=all` may be the active tab, but dropping `status=all` navigates back to the default view.

Buggy pattern:

```ts
if (!active) params.set('status', value)   // WRONG: 'active' is not the same as 'is the default value'
```

Correct pattern (keep the param unless the value is the true default):

```ts
// Keep `status` unless this is the neutral default (pending) view.
if (!(value === 'pending' && (!status || status === 'pending'))) {
  params.set('status', value)
}
```

**Rule of thumb:** the default representation must be keyed off the default value, not the active state. When adding a new non-default tab (e.g. `all`/`Alle`), re-check the shared active-tab href logic or the new tab will ship this bug.

#### Don't Overload One Param (status + search)

A single `filter` param must not double as a status tab, a numeric id, and name/email text. `?filter=active` cannot tell "Active-status clients" from a search for a client named "Active", and `?filter=123` stops matching "User 123" once the numeric branch wins.

Use one param per dimension (`status=active|inactive`, `filter=<text>`) and thread both through the grid state. For the text search:

- trim it; whitespace-only means "no filter"
- escape `\`, `%`, and `_`, then wrap the value in `%...%` so LIKE metacharacters match literally
- for an all-digit query, OR `{ id: Number(query) }` with the `name`/`email` ILIKEs
- combine the status and text predicates with `and(...)`, not an `if/else` that picks one

Reference: `app/actions/client/controller.tsx` (`buildClientsFilterPredicate`) and the numeric/search/wildcard tests in `app/actions/client/controller.test.ts`.
