# Rendering HTML Outside Components and Raw-HTML Props

Consolidated from `rendering-html.md` and `rendering-html.md`. Vendor API detail stays in `node_modules/remix/src/html-template/README.md` and guide 04 §"Raw HTML with unsafeHTML"; this reference keeps only the app seams and the failures that are invisible to `tsc`.

## Standalone HTML (`remix/html-template`)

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

## Raw-HTML props require `unsafeHTML()`

`remix/component` accepts `innerHTML`, iframe `srcDoc`/`srcdoc` only as opaque values from `unsafeHTML()`; `outerHTML` is rejected outright because the reconciler owns the element. The value authorizes rendering but does **not** sanitize — keep escaping and trust decisions at the call site. The app's only raw-HTML prop site is `app/ui/theme/runtime.ts`; other `innerHTML` hits are DOM assignments and are unaffected.

```ts
createElement('style', {
  nonce: handle.props.nonce,
  innerHTML: unsafeHTML(escapeStyleText(cssText)),
})
```

`createElement(type, props?: ElementProps, ...)` types props as `Record<string, any>`, so a plain string still compiles and fails only at render time (`Framework invariant: Invalid innerHTML prop: expected a value created with unsafeHTML()`). A mixin that returns `children`/`innerHTML`/`srcDoc`/`srcdoc`/`outerHTML` has those props stripped and logs `mixins must not return children or raw HTML props`; render the host element instead. The server and browser paths both normalize through `vnode.ts`/`vdom.ts` at the installed pin; guide 04 owns the current enforcement details.

## When to Use

- A standalone error/rate-limit page returns HTML from `new Response()`, or an i18n refactor replaces the `html` tagged template.
- `Framework invariant: Invalid innerHTML prop` (or the `srcDoc`/`srcdoc`/`outerHTML` variants) after a preview bump.
- Migrating an `innerHTML`/`srcDoc`/`srcdoc` prop, or a mixin returns raw-HTML props.
