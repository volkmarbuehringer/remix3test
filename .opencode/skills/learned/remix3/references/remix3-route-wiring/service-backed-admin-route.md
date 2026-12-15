# Service-Backed Admin CRUD Route

**Extracted:** 2026-12-13
**Context:** Adding `/admin/clients-service` beside the DB-backed `/admin/clients` to compare direct PostgreSQL access with a Go clients webservice. The route needed the same table, forms and row actions while delegating reads, writes and pagination to HTTP. Reference implementation: `app/actions/client/service-controller.tsx`, `app/actions/client/service-page.tsx`, `app/data/clients-service.ts`, `app/actions/client/service-controller.test.ts`.

## Problem

An alternative admin route must use an external service instead of `context.db` without breaking Remix frame navigation or duplicating every page/form component. Naive reuse fails in three places:

- Shared create/edit panels submit to the original DB route because their form actions are hardcoded.
- The existing grid carries `offset` and computes `total_pages` locally, while the service carries `page`/`page_size` and returns its own pagination metadata.
- A frame form commits its action URL as the frame `src`, so every service mutation path needs the same GET-twin contract as the DB-backed route.

## Solution

### 1. Add a separate typed route map and wire it exactly like an admin route

Use a distinct route prefix and preserve the frame action-path contract:

```ts
clientsService: route('clients-service', {
  index: get('/'),
  show: get('/:id'),
  edit: get('/edit/:rowId'),
  create: post('/'),
  update: put('/:id'),
  destroy: del('/:id'),
  toggleStatus: post('/:id/toggle-status'),
  toggleStatusResolve: get('/:id/toggle-status'),
}),
```

Then:

- `router.map(routes.admin.clientsService, admin.adminClientsService)`
- Add a thin doctor entry point at `app/actions/admin/clients-service/controller.tsx`.
- Re-export it from `app/actions/admin/controller.tsx`.
- Add the sidebar item and icon in `app/ui/navigation.ts` / `app/ui/admin-layout.tsx`.
- Add the edit-parent breadcrumb label for the new route.
- Keep the original DB route and controller untouched.

The same-path GET routes for `update`, `destroy` and `toggleStatus` are required because the frame runtime commits the form action URL as its address. See `references/remix3-frame-cliententry/frame-form-action-get-route.md` and `app/route-contract.test.ts`.

### 2. Isolate the HTTP adapter from the DB layer

Put the service client in `app/data/<name>-service.ts` and keep it free of `app/data/schema.ts` imports.

```ts
function serviceBaseUrl(): string {
  return (envString('CLIENT_SERVICE_URL') ?? 'http://localhost:8080').replace(/\/+$/, '')
}

async function request(
  path: string,
  init: RequestInit = {},
  options?: { signal?: AbortSignal },
): Promise<Response> {
  let callerSignal = options?.signal
  let signal = callerSignal
    ? AbortSignal.any([AbortSignal.timeout(5_000), callerSignal])
    : AbortSignal.timeout(5_000)
  let response: Response
  try {
    response = await fetch(serviceBaseUrl() + path, {
      ...init,
      headers: { Accept: 'application/json', ...(init.headers ?? {}) },
      signal,
    })
  } catch (error) {
    if (callerSignal?.aborted) throw callerSignal.reason ?? error
    throw new ClientsServiceError('Client service is unavailable.', 502, error)
  }
  if (callerSignal?.aborted) throw callerSignal.reason
  if (!response.ok) {
    throw new ClientsServiceError(await response.text(), response.status)
  }
  return response
}
```

Read the env var at request time, not module load, so tests can start a stub on port 0 and set the URL in `before()`. Validate response shapes and throw a typed error carrying the upstream HTTP status. Do not silently fall back to `context.db` on failure.

**Forward the frame request signal (guide 06 §"Handle failures and cancellation", fixed 2026-12-15):** every exported adapter function accepts `{ signal?: AbortSignal }`, the controller passes `{ signal: context.request.signal }` on every read/write, and a caller abort must propagate its abort reason instead of becoming a wrapped 502 form error (check `context.request.signal.aborted` before flashing or rendering in controller catches). Use `AbortSignal.any` to keep the adapter's own timeout active as well. Regressions: `app/data/clients-service.test.ts` (all five operations combine the caller signal; abort reason preserved) and `app/actions/client/service-controller.test.ts` ("forwards a request abort to the upstream service call").

### 3. Let the service own pagination, sorting and filtering

Parse page/sort/filter state, send it with the service page size, and render the service's pagination metadata directly:

```ts
let data = await listClients({
  page: state.page,
  pageSize: PAGE_SIZE,
  sort: state.sort,
  order: state.order,
  filter: state.filter,
  status: state.status,
})

<ServiceClientPage
  rows={data.clients}
  page={data.pagination.page}
  pageSize={data.pagination.page_size}
  total={data.pagination.total}
  totalPages={data.pagination.total_pages}
  sort={state.sort}
  order={state.order}
  filter={state.filter}
  status={state.status}
/>
```

Do not derive page counts, filter results or sort order locally; the upstream service must return the already-filtered total and page. Do not translate an `offset` grid state unless the upstream contract requires it. Pagination, sort, status-tab and search links all carry the same `sort`/`order`/`filter`/`status` query state, and sorting/filtering resets `page` to 1.

### 4. Reuse shared CRUD panels through explicit action URLs

Add optional `actionHref` and `cancelHref` props to the shared create/edit components:

```tsx
<RestfulForm
  method="PUT"
  action={actionHref ?? routes.admin.clients.update.href({ id: row.id }) + actionSuffix}
>
```

For the service page, pass the exact upstream action including page state:

```tsx
<ClientEditPage
  actionHref={routes.admin.clientsService.update.href({ id: row.id }) + pageSuffix}
  cancelHref={pageHref(page)}
/>
```

Apply the same rule to row action links/forms and to the create panel. The grid state — `page`, `sort`, `order`, `filter` and `status` — must be part of the committed action URL, because the frame reloads that URL as a GET after the mutation. Hidden grid fields alone do not preserve it.

### 5. Render service failures as an admin page, not a DB page

When the service is unavailable, render the same admin shell with an error banner and a 502 status:

```ts
return renderAdminPage(
  context.render,
  'clientsService',
  <ServiceClientPage rows={[]} page={page} loadError="Client service unavailable." />,
  { status: 502 },
)
```

For a 404 on an individual client read, flash "not found" and return to the list. For create/update rejection, re-render the form with preserved values and a form-level error.

## Testing

Use a stateful in-process HTTP stub on port 0, set `CLIENT_SERVICE_URL` at request time, and capture upstream requests:

- Assert list HTML contains only the stub's page rows and the stub's `total`/`total_pages`.
- Assert the upstream list request received the expected `page`, `page_size`, `sort`, `order`, `filter` and `status` values.
- Assert create/update/delete send the correct method, path and JSON body.
- Assert the route follows PRG and renders a flash after a service write.
- Assert a framed request (`X-Remix-Frame: true`, `X-Remix-Target: admin-content`) returns a fragment with no `<html>` shell, and that the PUT/DELETE action-path GET resolves to the edit panel/grid fragment.
- Assert aborting the router request aborts the upstream stub request (and rejects with the abort reason instead of returning a 502 page).
- Delete the env var or point it at a dead port and assert a 502 page, proving there is no DB fallback.

See `references/remix3-testing/test-harness-gotchas.md` § "Mock an external HTTP service on port 0" for the dynamic-port setup.

## When to Use

- Adding a parallel admin route to compare a DB-backed implementation with an external service.
- Migrating one feature from direct database access to an HTTP service without changing the visible table or CRUD panels.
- Reusing shared Remix components while overriding their form actions and cancel destinations.
- Delegating pagination, sorting and filtering to the upstream service while keeping the existing admin frame shell and route contract.

## Related

- `references/remix3-frame-cliententry/frame-form-action-get-route.md`
- `references/remix-controllers/route-contract-and-controllers.md`
- `references/remix3-route-wiring/route-relocation.md`
- `references/remix3-testing/test-harness-gotchas.md`
