# Remix 3 Rendering: Document Shell, Asset Entry, and Raw HTML

**Source:** installed guide `node_modules/remix/guides/04-rendering-ui.md` — §"Rendering pages through request context", §"Document shells, head content, and HTML responses", §"Raw HTML with unsafeHTML"; `node_modules/remix/src/html-template/README.md`.

**Consolidated:** 2026-12-12 from `document-shell-and-asset-entry.md` and `rendering-html.md`; app seams and failures invisible to `tsc` are kept, vendor API detail stays in the installed docs.

## Document Shell and Asset Entry

**Source:** installed guide `node_modules/remix/guides/04-rendering-ui.md` — §"Rendering pages through request context" and §"Document shells, head content, and HTML responses".

**Extracted:** 2026-09-26
**Revalidated:** 2026-12-14 against source `8493fd30` (`remix` 3.4.0). Guide 04's document-shell sections last changed at `eaa28493` (#12509): the `Document` example now receives a required `scriptEntry: ScriptEntry` prop and resolves it with `assets.getScriptEntry(...)` on each request instead of importing a module-level entry. The chapter changed again at `8493fd30` (#12535), but only in the styling and cascade-layer sections; the document-shell text is unchanged, so this clearance still holds. Re-checked `app/ui/document.tsx`, `app/middleware/asset-entry.ts` (frame skip, entry-failure policy), `app/router.test.ts:176`, and `app/ui/document-shell.test.ts`; the app resolves the entry per request through context, keeps the browser entry script in `<head>`, and emits one managed import map. The 2026-12-14 §04 re-audit fixed the last document-shell omission: `requireAdmin`'s default 403 page passed a bare node to `context.render`, producing a head-only fragment with no `<html>`, theme variables, import map, or entry script; document navigations now wrap `renderForbiddenPage()` in `Layout`, while `X-Remix-Frame: true` requests still get the bare panel. `app/middleware/admin-area.test.ts` pins both shapes.

**Context:** Editing the shared document shell, adding head tags/preloads/styles, wiring the browser entry script or import map, or returning a rendered page with a status/headers.

### Problem

The guide's starter keeps the shell in `app/actions/document.tsx` and passes it a `scriptEntry` resolved per request. In this app the shell is `app/ui/document.tsx` and the entry is request-scoped middleware state, so following the guide's prop signature literally would create a second shell and a per-component asset lookup instead of the one entry the page already resolves.

### Solution

Use the guide for the head/shell rules; wire them to these app seams.

- **Shell component:** `app/ui/document.tsx` exports `Document` (the shared shell; AGENTS.md notes `app/ui/` owns it). Page modules render their content inside it rather than each building `<html>`/`<head>`.
- **Entry data:** `getAssetEntry()` from `app/middleware/asset-entry.ts` returns `{ href, importMap, preloads }`. The `loadAssetEntry` middleware computes it on each document request with `assetServer.getScriptEntry(defaultScriptEntry)` (`app/assets.ts`'s `assetServer`), then stores it on a context key. There is no `scriptEntry` export on `app/assets.ts` as older guide builds showed, and no `scriptEntry` prop on this app's `Document`; reading the context key is equivalent to the guide's per-request resolution.
- **Head wiring:** render `<ImportMap value={entry.importMap} />`, a nonced `modulepreload` link per `entry.preloads` href, and the browser entry script — all in `<head>`, as the chapter's head-content list requires. The entry script uses `entry.href` **with** `nonce={getCspNonce()}` and the fallback `routes.assets.href({ path: 'app/assets/entry.tsx' })`; it is a module script, so it stays deferred. `render()` inherits the request nonce for the generated import map — do not pass it manually. `app/ui/document-shell.test.ts` pins the head placement.
- **Frames skip the entry:** `loadAssetEntry` only loads when `context.request.headers.get('X-Remix-Frame') !== 'true'`. Do not assume `getAssetEntry()` is populated in a fragment/frame render — keep global head, import-map, and preload work on document responses.
- **Entry failures:** an HTML document whose entry cannot be loaded fails loudly (the middleware throws, so the server answers 500) instead of shipping without an import map; non-document responses are reported through the request logger and still served.
- **CSP nonce:** authored inline `<script>`/`<style>` and modulepreloads carry `getCspNonce()` (`app/middleware/security-headers.ts`); the generated import map gets the nonce from `render()`. See `security-gotchas/security-checks.md` before adding another inline script or style.
- **Per-page head:** `Document` accepts `head?: RemixNode` and renders it inside `<head>`. Pass page-specific `<style>`/`<link>`/`<meta>` there (home: `head={<HomeStyles />}`); do not put `<style>` in page body.
- **Explicit theme:** the shell emits `data-theme="dark"|"light"` for a cookie choice and the standalone bootstrap in `app/ui/theme-bootstrap.ts` does the same for localStorage, then maps it to `color-scheme` (`html[data-theme="dark"] { color-scheme: dark }`). Auto mode leaves the attribute off and uses the `light dark` meta. This keeps vendor `light-dark(...)` palettes (menus/buttons) aligned with `data-theme`. The bootstrap is a string so `app/ui/theme-bootstrap.test.browser.tsx` executes exactly what `Document` renders.
- **Server panel entrance:** `app/ui/mixins/panel-entrance.ts` (`panelEntrance`) uses the shell's `app-panel-enter` keyframes. `animateEntrance` from `@remix-run/ui/animation` is `ssr: false` and only runs inside a `clientEntry`; do not apply it to plain server page components.
- **View Transitions:** the shell opts full documents into cross-document transitions with `@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }`. Chrome 126+/Safari 18.2+ animate; Firefox ignores the rule (no cross-document VT as of 2026-11) and navigates normally. Only real document navigations participate (login/logout, `data-rmx-document` links), never frame swaps. Persistent chrome carries unique names: `app-header` on the main nav (`app/ui/main-nav.tsx`) and `app-sidebar` on the shared sidebar shell (`app/ui/sidebar-layout.tsx`). Same-document theme VT lives in `app/ui/theme-toggle.browser.tsx` behind a feature check + reduced-motion guard. Asset target/floor and tests: AGENTS.md § Browser Support Floor, `references/remix3-animation/gotchas.md` § View Transitions.
- **Response pipeline:** `createHtmlResponse()` (guide §"Document shells, head content, and HTML responses") preserves or prepends `<!DOCTYPE html>` and sets `Content-Type: text/html; charset=UTF-8` unless supplied — note the app test comment at `app/router.test.ts:176` that it always adds the doctype. `context.render(tree, { status, headers })` adds a status/headers (guide §"Rendering pages through request context").
- **Middleware pages need the shell too:** `context.render()` does not add `<html>`, the theme, the import map, or the entry script; those live in `Document`. A middleware that renders a page for a browser navigation must wrap the node in `Layout`/`Document` (frame subrequests stay bare). Regression: `app/middleware/admin-area.test.ts` asserts the customer 403 document and frame fragment.

## Rendering HTML Outside Components and Raw-HTML Props

Vendor API detail stays in `node_modules/remix/src/html-template/README.md` and guide 04 §"Raw HTML with unsafeHTML"; this section keeps only the app seams and the failures that are invisible to `tsc`.

### Standalone HTML (`remix/html-template`)

Use the `html` tagged template and coerce it with `String()` when returning a `Response` outside the render pipeline:

```ts
import { html } from 'remix/html-template'

return new Response(
  String(html`<!doctype html><html lang="de"><head>...</head><body>...</body></html>`),
  { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
)
```

- The live 500 page is `renderServerError()` in `app/utils/server-handler.ts` (returned by `server.ts` and `server.bun.ts`); mirror it when adding sibling error pages.
- Top-level responses emit a complete `<!doctype html>` document with inline CSS; frame responses (e.g. the 401 fragment) emit a bare element. Outside the component system, `--rmx-*` variables and `css()` are unavailable — use hardcoded light-mode values for transient pages.
- Keep the outermost crash handler static and interpolation-free so a module-system failure cannot cascade.
- **Do not lose escaping on refactor.** Replacing `html\`<p>${value}</p>\`` with `'<p>' + value + '</p>'`, `.join()`, or a raw template literal silently removes auto-escaping. If a locale/i18n extraction moves away from the tagged template, wrap every interpolated value in an explicit `esc()`; adversarial test values are the guard.

### Raw-HTML props require `unsafeHTML()`

`remix/component` accepts `innerHTML`, iframe `srcDoc`/`srcdoc` only as opaque values from `unsafeHTML()`; `outerHTML` is rejected outright because the reconciler owns the element. The value authorizes rendering but does **not** sanitize — keep escaping and trust decisions at the call site. The app's only raw-HTML prop site is `app/ui/theme/runtime.ts`; other `innerHTML` hits are DOM assignments and are unaffected.

```ts
createElement('style', {
  nonce: handle.props.nonce,
  innerHTML: unsafeHTML(escapeStyleText(cssText)),
})
```

`createElement(type, props?: ElementProps, ...)` types props as `Record<string, any>`, so a plain string still compiles and fails only at render time (`Framework invariant: Invalid innerHTML prop: expected a value created with unsafeHTML()`). A mixin that returns `children`/`innerHTML`/`srcDoc`/`srcdoc`/`outerHTML` has those props stripped and logs `mixins must not return children or raw HTML props`; render the host element instead. The server and browser paths both normalize through `vnode.ts`/`vdom.ts` at the installed pin; guide 04 owns the current enforcement details.

## When to Use

- Adding `title`/`meta`/og tags, modulepreloads, global styles, or the entry script.
- Debugging a missing/unpopulated import map or entry in a frame fragment, or returning a rendered page with a non-200 status or custom headers.
- A standalone error/rate-limit page returns HTML from `new Response()`, or an i18n refactor replaces the `html` tagged template.
- `Framework invariant: Invalid innerHTML prop` (or the `srcDoc`/`srcdoc`/`outerHTML` variants) after a preview bump; migrating a raw-HTML prop or a mixin that returns one.

## Reference

- `node_modules/remix/guides/04-rendering-ui.md` §"Rendering pages through request context", §"Document shells, head content, and HTML responses", §"Raw HTML with unsafeHTML"
- `node_modules/remix/src/html-template/README.md`
- `app/ui/document.tsx`, `app/middleware/asset-entry.ts`, `app/middleware/security-headers.ts`, `app/utils/server-handler.ts`, `app/ui/theme/runtime.ts`
- `app/ui/document-shell.test.ts` (head placement: import map, preloads, entry script, generated styles)
