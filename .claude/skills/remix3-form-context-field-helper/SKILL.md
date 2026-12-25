---
name: remix3-form-context-field-helper
description: "Use when adding or refactoring Remix 3 forms around a shared browser/server schema (`form.Context` + `fd.parseSafe`) or extracting reusable field markup (`TextField`/`SelectField`) — centralize label, hint, error, and ARIA wiring while avoiding exactOptionalPropertyTypes JSX-prop traps"
metadata:
  origin: auto-extracted
---

# Remix 3 Shared-Schema Form Field Helper

**Extracted:** 2026-12-25
**Context:** Remix 3 forms using `@remix-run/ui/form` (`form.Context`, `form.control`, `form.label`, `form.error`) with `remix/data-schema/experimental/form` schemas. Validated on Client Lab create/edit (`app/ui/form-field.tsx`, `app/actions/client/public/client-edit-form.tsx`, `app/actions/client/public/client-create-form.tsx`).

## Problem

Forms with a shared browser/server schema still duplicate a lot of accessibility and show/hide logic:

- label, required-marker, hint, and `role="alert"` error markup;
- stable hint/error element IDs and `aria-describedby` composition;
- conditional error styling keyed off `aria-invalid`;
- restoring values/errors after a server 400 re-render;
- keeping a server-rendered create panel in sync with the edit panel's validation behavior.

A server-only panel also has no live browser feedback until a POST round-trip, and moving it into a `clientEntry` exposes two traps: server-only form wrappers cannot be imported into browser modules, and generic Remix `Props<'input'>`/`Props<'select'>` extensions fail TypeScript compilation when rendered with a variable `type` under `exactOptionalPropertyTypes`.

## Solution

### 1. Build a schema-bound field helper once

Keep the canonical `fd.object(...)` schema in a browser-safe `public/` module, with descriptor-level `errorMap` options so `form.control()` localizes its own browser validation:

```ts
export const ClientFormSchema = fd.object({
  name: fd.text(
    s.defaulted(s.string().transform((value) => value.trim()), '').pipe(minLength(8)),
    { errorMap: clientErrorMap },
  ),
  email: fd.text(s.defaulted(s.string(), '').pipe(email()), {
    errorMap: clientErrorMap,
  }),
})
```

Wrap the shared accessible markup in `app/ui/form-field.tsx`. `form.control`, `form.label`, and `form.error` require an actual `form.Context` ancestor:

```tsx
function FormField(handle: Handle<FormFieldProps>) {
  return () => {
    let { field, label, hint, required = false, children } = handle.props
    let hintId = `${field.id}-hint`

    return (
      <div mix={table.fieldGroup}>
        <label mix={[table.label, form.label(field)]}>
          {label}
          {required ? (
            <>
              {' '}
              <span aria-hidden="true" mix={requiredStarStyle}>
                *
              </span>
            </>
          ) : null}
        </label>
        {children({ hintId })}
        {hint ? (
          <div id={hintId} mix={fieldHintStyle}>
            {hint}
          </div>
        ) : null}
        {field.errors.length > 0 ? (
          <div role="alert" mix={[fieldErrorStyle, form.error(field)]}>
            {field.errors.join(' ')}
          </div>
        ) : null}
      </div>
    )
  }
}
```

`TextField`/`SelectField` pass the hint ID as authored `aria-describedby`; `form.control(field)` appends `field.errorId` when invalid, and `form.error(field)` gives the error element its matching ID. Style from the live attribute rather than conditionally inserting a style mixin:

```tsx
const invalidControlStyle = css({
  '&[aria-invalid="true"]': {
    borderColor: theme.colors.action.danger.border,
    '&:focus': {
      borderColor: theme.colors.action.danger.border,
      boxShadow: `0 0 0 3px ${theme.colors.action.danger.background}33`,
    },
  },
})

<input
  {...shared}
  required={required}
  aria-describedby={[describedBy, hintId].filter(Boolean).join(' ') || undefined}
  mix={[input.base, input.focus, invalidControlStyle, form.control(field)]}
/>
```

Remember that `s.defaulted(...)` suppresses automatic `required`; pass `required` both visually and to the control where needed.

### 2. Avoid the `Props<'input'>` union trap in the helper

Do **not** define the helper props by extending `Props<'input'>` or `Props<'select'>` and then rendering a variable `type` under `exactOptionalPropertyTypes`. Remix's JSX prop types are discriminated on literal `type`/`role`/`list` branches:

```tsx
// Fails: Type 'TextType' is not assignable to the date/password/time branch,
// and broad Props includes fields such as list?: string where some branches
// require list?: never or role?: never.
interface TextFieldProps extends Omit<Props<'input'>, 'id' | 'name' | 'mix'> {
  type?: TextType
}
<input {...inputProps} type={type} />
```

Use explicit narrow props and render literal `type` branches with a shared props object:

```tsx
interface TextFieldProps {
  field: FieldBinding
  label: RemixNode
  hint?: RemixNode | undefined
  required?: boolean | undefined
  type?: 'text' | 'email' | 'date' | 'password' | undefined
  defaultValue?: string | undefined
  placeholder?: string | undefined
  minLength?: number | undefined
  maxLength?: number | undefined
}

function control() {
  switch (type) {
    case 'email':
      return <input {...shared} type="email" />
    case 'date':
      return <input {...shared} type="date" />
    default:
      return <input {...shared} type="text" />
  }
}
```

Omit `role`/`list` from the narrow prop surface unless the helper genuinely supports those branches.

### 2b. Omit undefined props so schema constraints and restoration survive

`form.control(field)` computes native constraints and restored values, then
`fieldValidity` merges element props over them (`{ ...config.attrs, ...props }`).
A wrapper that spreads every optional prop as an explicit `undefined`
(`required: undefined`, `maxLength: undefined`, `defaultValue: undefined`)
overrides those generated attributes; the browser loses schema `required`/
length constraints and submission values stop restoring. Build the control
attribute object without undefined keys:

```ts
function omitUndefined<T extends Record<string, unknown>>(props: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(props).filter(([, value]) => value !== undefined),
  ) as Partial<T>
}

let shared = omitUndefined({
  required,
  defaultValue,
  maxLength,
  'aria-describedby': [describedBy, hint ? `${field.id}-hint` : undefined]
    .filter(Boolean).join(' ') || undefined,
  mix: [input.base, input.focus, invalidControlStyle, form.control(field)],
})
```

Only include the hint id in `aria-describedby` when a hint is rendered;
`form.control` appends `field.errorId` itself when errors are visible.

### 2c. Extend the helper for password and checkbox controls

- `TextField`: add `editorAutofocus` (`data-editor-autofocus-field`),
  `inputMix`, `controlWrapMix`/`controlSuffix` (wrapper for `PasswordReveal`),
  and `footer` (for `PasswordComplexityChecklist`) rather than hand-wiring the
  password row.
- `CheckboxField` for `fd.checkbox()`: use `form.label(field)` and
  `form.control(field)`; compute authored `defaultChecked` from
  `submission.values[key]` with the stored row state as fallback, since authored
  `defaultChecked` also overrides binding restoration. A `toggle` mode gives the
  settings-row layout while keeping the hint id and error `role="alert"` linked.

### 3. Convert a server-only panel into a schema-validated client panel

Keep the route's page module as a thin server wrapper and move the interactive form into an allowed browser path (`app/actions/<route>/public/`):

```tsx
// server wrapper: app/actions/client/create-page.tsx
let submission = adaptFormSubmission(formValues, fieldErrors)
return (
  <ClientCreateForm
    action={actionHref ?? routes.admin.clients.index.href()}
    cancelHref={cancelHref ?? fallbackCancelHref}
    defaultRegistered={formatIsoDateUtc()}
    csrfToken={tryGetCsrfToken()}
    frameTarget={getSelfFrameTarget()}
    {...(submission !== undefined ? { submission } : {})}
  />
)
```

Inside the browser `clientEntry`:

- Do **not** import `RestfulForm` or any server-only module. Render a plain `<form method="POST">` with hidden `_csrf` (passed as a prop), `_method` for PUT/DELETE, and `GridStateHiddenInputs`.
- Pass `handle.id` to `<form.Context id={handle.id} schema={...} submission={...}>` so SSR/hydration IDs match.
- Attach `mix={form.root()}` to the form so schema validation runs on blur/input/invalid.
- Compute authored defaults from `submission.values` (then row/default fallback); authored `defaultValue` wins over binding restoration. Validate restored `<select>` values against allowed options.
- Add a `data-*-form-ready` marker via `ref` so e2e tests wait for real hydration.
- Use `adaptFormSubmission()` to bridge legacy `{ formValues, fieldErrors }` page props while older/service-backed routes still pass them.

For failed server submissions, pass a failed `fd.parseSafe(...)` result directly
as `submission`; for server-only business/guard failures construct
`{ values, errors: { fields, form } }` and never include a password in `values`
(even if the browser sent one). Render form-level errors inside the `<form>`:

```tsx
{errors.form ? (
  <div role="alert" tabIndex={-1} data-form-error="" mix={table.errorBanner}>
    {errors.form.join(' ')}
  </div>
) : null}
```

`FormErrorFocus` only searches within the form it is rendered in; a page-level
banner outside the form will not receive focus. Keep page-level `formError`
only for non-panel guard paths.

If the shared schema imports a browser-visible util constant, ensure that file
is allowlisted in `remix.json`; the asset-boundary test derives the browser graph.

### 4. Test both sides of the boundary

- Browser `render()` test: dispatch `input` + `focusout`, assert `aria-invalid="true"`, matching `role="alert"` error text, and clearing after valid input; also mount with a failed `submission` and verify restored values/errors.
- Real e2e test: wait for the hydration marker, fill/blur an invalid field, assert the error appears, fix it, and assert no `pageerror`s.
- Server controller tests must still verify 400 re-renders preserve values and errors for no-JS submissions, and existing `FormErrorFocus` behavior still lands focus on the first invalid control/form error.
- In browser tests, resolve an error from the control's describedby tokens by
  finding the element with `role="alert"`; do not assume the last token is the
  error id. When no error is visible the only remaining token may be the hint id
  (`-hint`), whose `getElementById` is non-null and makes clearing assertions fail.

## When to Use

- Adding browser validation and server restoration to a form whose schema already exists or should be shared between browser and server.
- Seeing repeated label/hint/error/`aria-describedby`/`aria-invalid` markup across forms.
- Converting a server-only inline create/edit panel into a `clientEntry` without duplicating its server validation.
- Getting TypeScript errors on `Props<'input'>`/`Props<'select'>` extension with a dynamic `type` attribute under `exactOptionalPropertyTypes`.
