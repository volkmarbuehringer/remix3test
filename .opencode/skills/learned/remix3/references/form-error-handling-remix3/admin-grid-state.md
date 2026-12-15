# Admin Grid State Preservation

## What This Covers

Keeping admin CRUD grid state (sort/filter/pagination) across a failed POST, and the error-display rules for the admin frame. Read this when the task involves:

- A shared `loadXxxPageData(context, overrides?)` used by both GET and POST-error renders
- Hidden inputs and `app/utils/grid-state.ts` helpers
- `renderGridFormError` and why the grid error path returns **400** (HTML 4xx fragments still swap into the frame)
- Page-level vs form-level error banners, and avoiding double display
- URL-selected side panels (`?config=`, `?addweek=`) that must reopen on a 400
- Optional update fields: keeping absence real so a partial submit cannot rewrite the row
- Adding a URL-query-param filter through the 8+ grid/controller/UI touchpoints, or separating status tabs from text search
- Unicode escapes in JSX text

For the core validation pattern, see `validation-and-schema.md`. For adding a new filter end-to-end, see §"URL-Param-Driven SQL Filter Checklist" below.

## Admin Forms: Grid State Preservation

Admin CRUD forms often have sort/filter/pagination state that must survive POST error re-renders. Use hidden form inputs + a shared `loadPageData` override pattern.

### Shared Page Data Loader

Extract one `loadXxxPageData(context, overrides?)` used by both the GET index and every POST-error re-render. `overrides?.foo ?? urlParam` — the override wins, the URL is the fallback. Include the grid fields (`offset`, `hasMore`, `prev/nextOffset`, `sortColumn`, `sortDirection`, `filter`) plus the panel/error fields (`editRow`, `creating`, `formValues`, `fieldErrors`, `formError`).

Reference: `app/actions/admin/webhook-requests/controller.tsx:100` (`loadPageData`), `app/actions/client/controller.tsx:177` (`loadGridData`) and `:249` (`renderClientsError`).

### Reopen URL-Selected Panels on 400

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

### Grid State from FormData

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

### Optional Update Fields: Keep Absence Real

`readFormFieldValues()` fills every key with `''`, so a field omitted from a partial submit still looks present. If the update schema allows optional fields (e.g. `s.optional(s.enum_([...]))`), `formValues` then overrides the row with `''`; if `editRow` is rebuilt from raw values, the edit panel shows fabricated defaults (Viewer/Active, a blank date) and a later save writes them back.

Keep absence real: delete keys the form did not submit before building `formValues`, and load the current row instead of rebuilding `editRow` from raw values.

- Required fields stay in `formValues` (empty when omitted) so their errors remain visible; only absent optional keys are deleted.
- The edit panel's `<select>`/date controls then fall back to `row.*`.
- Do **not** rebuild `editRow` from raw values; load the current row.
- Trigger: a partial/API PUT that omits optional fields and fails another field. Browser forms submit every control, so normal UI submissions are unaffected — but the schema explicitly supports omission.
- Parse with `parseSafe(schema, formData, { errorMap })` so vendor check messages are localized by `code`; `issuesToFieldErrors()` then only keys them by field. See `validation-and-schema.md` § "Localize Built-In Check Messages by `code`, Not `message`".
- Reference implementation: `app/actions/client/controller.tsx:207` (`readClientFormValues`) and the partial-PUT test in `app/actions/client/controller.test.ts`. Admin users does the same for its optional `role` field and passes the stored `toSafeUser(existingUser)` as `editRow` (2026-12-15; no `buildEditRowFromRaw` rebuild or extra metadata query).

### Keep an Open Edit/Create Panel Across Grid Navigation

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

### Admin Grid Error Path: `renderGridFormError` returns 400

When an admin **grid** page routes its validation-error re-render through `renderGridFormError` (`app/ui/admin-grid-error.tsx`), the response is **status 400**, matching vendor guide 09 ("Return validation failures with the form"). The frame transport renders HTML 4xx bodies (`app/assets/frame-response.browser.tsx`, asserted in `app/assets/frame-response.test.browser.ts` — a 400 fragment is `render`, not an error card), so the inline errors and preserved values still swap into the frame.

This is the `/admin/users` pattern. A grid action using this helper asserts 400. Reference calls: `app/actions/client/controller.tsx` (`renderClientsError`), `app/actions/admin/lists/controller.tsx` (`renderListsError`).

**Contrast:** full-page / non-admin-frame forms also use `context.render(<Page/>, { status: 400 })` (direct re-render in `validation-and-schema.md`), and the Verwaltung panel editors (offerings, appointments, resources, offering-configs) pass `{ status: 400 }` on the same error paths. If a spec/test still says "returns 200" for a validation re-render, it predates this convention — change it to 400 (see `app/actions/admin/admin-lists.test.ts` and `app/actions/admin/admin-users.test.ts`).

### Form Error Banner Styles

Two banners: page-level solid `table.errorBanner` (`app/ui/mixins/admin-table.ts:636`) and form-internal subtle `formErrorBanner` (e.g. `app/ui/admin-offerings-create-page.tsx:41`), both using the danger background/foreground tokens. The form variant uses the background at ~8% opacity with a 1px border.

### Avoid Double Error Display

When a form panel is open, render `formError` only inside the form; gate the page-level banner with `!hasFormPanel` so it does not double-display (`app/actions/client/page.tsx:77`). Keep `formError` (form validation) and `error` (destroy flow) strictly separate — never chain them.

### JSX Text Content Warning

Unicode escapes like `\u00e4` are NOT interpreted in JSX text content (only in `{}` expressions). Use actual UTF-8 characters or a JSX expression:

```tsx
// WRONG — renders literal "\u00e4" in browser
<option>ausw\u00e4hlen</option>

// RIGHT
<option>auswählen</option>
<option>{'ausw\u00e4hlen'}</option>
```

## URL-Param-Driven SQL Filter Checklist

The touchpoint checklist for adding a new URL-query-param filter (e.g. `?status=pending`) that drives a SQL `WHERE` clause across a controller, its UI, forms, and wizard steps. Read this when adding or extending a grid/table filter, or when an active filter tab resets to the default view.

### Touchpoint Checklist

Adding a new URL-query-param filter that drives a SQL `WHERE` clause requires touching 8+ places across the controller, UI, forms, and wizard steps. Follow this in order.

#### 1. GridState utility (`app/utils/grid-state.ts`)

- Add field to `GridState` interface
- Add reader in `gridStateFromURL`, `gridStateFromForm`, `gridStateFromFormData`
- Add writer in `gridStateToParams`
- Add accessor helper (`gridStateStatus()` pattern); `gridStateOverrides()` picks the new field up
  automatically, so existing re-render branches need no change

#### 2. Controller — data layer (`app/actions/<route>/controller.tsx`)

- Import the gridState accessor
- Add field to data interface (`status?: string` in `AppointmentsNewPageData`)
- Add field to `load*PageData()` overrides `Pick<>` type
- Read from URL: `let val = overrides?.val ?? (context.url.searchParams.get('val') || undefined)`
- Add SQL `WHERE` clause (parameterized, after period/other filters)
- Return field in data object

#### 3. Controller — render function

- Pass `val={data.val}` to the page component

#### 4. Controller — thread through all action override calls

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

#### 5. UI — page component (`app/ui/<page>.tsx`)

- Add `val?: string` to props interface
- Destructure `val` from handle props
- Update local URL builder functions to accept and pass `val`
- Thread `val` through calls to imported URL builders (`buildSortUrl`, `buildPaginationUrl`, `buildCreateUrl`, `buildEditUrl`, `buildCancelUrl`)
- Add filter UI (button group, select, etc.)
- For segmented tab links, see the active filter-tab note below — don't omit the active tab's param just because it is active
- Add `val` to `GridStateHiddenInputs` state
- Pass `val` to sub-page components (edit, create panels)

#### 6. Sub-page components

- **Edit page**: Add to props interface, add to `gridState` object
- **Create page**: Add to props interface, add to `gridState` object

#### 7. Form component (`app/ui/<form>.tsx`)

- Destructure `val` from `gridState`
- Pass `val` to `buildCancelUrl()`

#### 8. Wizard step components (if applicable)

- Add `_val` hidden input to each step's form
- Update local URL builder functions (`buildPeriodUrl`, `buildBackUrl`) to pass `gridState.val`
- Update "Abbrechen" links to use `buildCancelUrl` with `val` instead of bare base URL
- Import `buildCancelUrl` from `./mixins/admin-urls.ts`

#### 9. Tests

- Test: default behavior (no param)
- Test: param set to each valid value
- Test: param filters correctly (verify content present/absent)
- For filters that exclude data (e.g., "expired"), insert test data directly via SQL if the controller blocks creation of matching records

### Active Filter-Tab Self-Links Must Not Drop the Active Param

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

### Don't Overload One Param (status + search)

A single `filter` param must not double as a status tab, a numeric id, and name/email text. `?filter=active` cannot tell "Active-status clients" from a search for a client named "Active", and `?filter=123` stops matching "User 123" once the numeric branch wins.

Use one param per dimension (`status=active|inactive`, `filter=<text>`) and thread both through the grid state. For the text search:

- trim it; whitespace-only means "no filter"
- escape `\`, `%`, and `_`, then wrap the value in `%...%` so LIKE metacharacters match literally
- for an all-digit query, OR `{ id: Number(query) }` with the `name`/`email` ILIKEs
- combine the status and text predicates with `and(...)`, not an `if/else` that picks one

Reference: `app/actions/client/controller.tsx` (`buildClientsFilterPredicate`) and the numeric/search/wildcard tests in `app/actions/client/controller.test.ts`.
