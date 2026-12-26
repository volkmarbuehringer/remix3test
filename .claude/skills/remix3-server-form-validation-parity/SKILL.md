---
name: remix3-server-form-validation-parity
description: "Use when a Remix 3 server-rendered form returns 400 but shows no error, duplicates a formError banner, omits role=alert or localized copy, or loses checkbox state — map split schema fields back to rendered controls, render each issue once, localize built-in checks, and restore submitted checkbox state"
metadata:
  origin: auto-extracted
---

# Remix 3 Server-Rendered Form Validation Parity

**Extracted:** 2026-12-26
**Context:** Chapter 11 (`forms-and-mutations`) re-audit of server-rendered `parseSafe` / `fieldErrors` / `formError` forms (`/appointments/new` step 2, `/verwaltung/offerings` config/add-week side panels, `/admin/lists`, admin/wizard appointment titles, `/settings` delete-account). Validated at `v0.0.20261221-main-9ab112e2`.

## Problem

Server-only forms can return `400` and still fail the form contract in ways status-code tests miss:

1. **Schema keys do not match rendered controls.** A combined wizard field (`day_start`) validates derived fields (`start_min`, `date`), or a hidden fallback selector (`resource_id`) trims step 2. `issuesToFieldErrors()` reports keys the response never renders, so the 400 body has no visible error at all.
2. **Form-level banners render twice.** A grid gates `formError` with a narrow flag (`hasFormPanel = editRow || creating`) while config/add-week side panels also own the form. Both the grid and the open panel render the same banner.
3. **Hand-written errors are unannounced.** `FormField`/`form.Context` adds `role="alert"`, but raw panels and page-level banners forget it; controls are then unlinked from their error text.
4. **Built-in checks leak English vendor copy.** `s.string().pipe(maxLength(80))` emits `Expected at most 80 characters` unless an `errorMap` or explicit German refine is used, and custom autocomplete inputs lack the native `maxLength`.
5. **Checkbox restoration is keyed off error presence.** `defaultChecked={deleteError ? true : undefined}` re-checks a destructive confirmation checkbox after a “must confirm” 400 instead of preserving whether `confirmDelete` was actually submitted.

## Solution

### 1. Map every schema issue key to a control the response renders

Enumerate the keys produced by `issuesToFieldErrors(result.issues)` and verify each has a rendered error element/link. Remap split helper fields onto the visible field; move an error that cannot reopen the panel (missing resource) to a visible `formError` on the fallback step:

```ts
let result = s.parseSafe(appointmentsNewSaveSchema, createFormData)
if (!result.success) {
  let { resource_id: resourceError, date: dateError, start_min: startError, ...other } =
    issuesToFieldErrors(result.issues)
  let fieldErrors: Record<string, string> = { ...other }
  let timeError = startError ?? dateError
  if (timeError) fieldErrors.day_start = timeError
  let formError = resourceError ? 'Ressource ist erforderlich.' : undefined

  let data = await loadAppointmentsNewPageData(context, userId, {
    creating: true,
    step: 2,
    wizardResourceId: resourceIdRaw || undefined,
    weekStart,
    formValues,
    fieldErrors,
    ...(formError !== undefined ? { formError } : {}),
  })
  return renderAppointmentsNewPage(context, data, { status: 400 })
}
```

When validation failure drops back to step 1, render the form error there so it is visible and focusable:

```tsx
<div mix={table.panelBody}>
  <FormErrorFocus />
  {formError ? (
    <p role="alert" tabIndex={-1} data-form-error mix={table.errorBanner}>
      {formError}
    </p>
  ) : null}
  ...
</div>
```

### 2. Gate page-level `formError` by the widest side-panel state

Let the open panel own the banner when any right-hand panel (`edit`, `create`, `config`, `add-week`) is present:

```ts
let hasFormPanel = !!(editRow || creating)
let hasSidePanel = !!(editRow || creating || configResourceId || addWeek)

{!hasSidePanel && formError ? (
  <div role="alert" mix={table.errorBanner}>
    {formError}
  </div>
) : null}
```

Keep page-level `error`/`formError` banners `role="alert"` for the no-panel fallback (for example an invalid config resource that cannot open the panel).

### 3. Add `role="alert"` and API linkage to every hand-written error

```tsx
{fieldErrors?.title ? (
  <div id="al-title-c-error" role="alert" mix={fieldErrorStyle}>
    {fieldErrors.title}
  </div>
) : null}
```

- Pair controls with `aria-invalid={error ? true : undefined}` and `aria-describedby="<id>"`.
- For form-level banners inside a form, use `role="alert"`, `data-form-error`, and `tabIndex={-1}` so `FormErrorFocus` can land there. Page-level banners outside a form still need `role="alert"`.
- Check raw panels that do not use `FormField`/`form.Context` — field errors there are the ones usually missing `role="alert"`.

### 4. Localize built-in checks and mirror bounds natively

Without an `errorMap`, `maxLength(80)` emits vendor English. Use an explicit refine and keep `s.defaulted` around only the inner string so outer checks still run on missing input:

```ts
title: f.field(
  s.defaulted(s.string(), '')
    .transform((v) => v.trim())
    .refine(
      (v) => v.length <= APPOINTMENT_TITLE_MAX_LENGTH,
      `Titel darf höchstens ${APPOINTMENT_TITLE_MAX_LENGTH} Zeichen enthalten.`,
    )
    .refine((v) => v.length > 0, 'Titel ist erforderlich.'),
)
```

Pass the same ceiling to custom autocomplete/input components as a native `maxLength` prop, and pin the exact localized message in a schema unit test.

### 5. Restore checkboxes from the submitted FormData value

```ts
let confirmDelete = context.formData.get('confirmDelete') === 'on'
// pass `confirmDelete` through every error render branch
```

```tsx
<input
  type="checkbox"
  name="confirmDelete"
  required
  defaultChecked={confirmDelete ? true : undefined}
  mix={confirmCheckboxStyle}
/>
```

A missing-confirmation 400 must come back unchecked; a checked submission must stay checked after a wrong-password or rate-limit error.

### 6. Test the rendered response, not just the status

- Server tests should assert `400` **and** the visible error text, its `role="alert"`, `aria-invalid`/`aria-describedby`, and preserved values.
- Assert error count: one form-level occurrence (or two total when a field error repeats the same copy), and one `data-form-error`.
- Probe invalid POSTs through the real router and grep response HTML when a schema key may not map to a control; include missing-resource and hidden `start_min` cases.
- Add schema unit tests for exact localized messages and browser/e2e checks for native `maxLength` and checkbox state.
- Full verification: `typecheck` (both configs), `typecheck:unused`, `lint`, `format`, `knip`, `remix doctor`, and full server/browser/e2e suites.

## When to Use

- A validation POST returns 400 but the page shows no error, or a detail field error disappears after a wizard step fallback.
- A config/add-week side panel duplicates the grid `formError` banner or a page error lacks `role="alert"`.
- Adding a hidden/derived field to a form schema, or passing a combined field like `day_start` into a schema with derived keys.
- Seeing `Expected at most … characters` or other English vendor check messages in a German UI.
- Adding a destructive confirmation checkbox to a re-rendered form.
