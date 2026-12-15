# Assets, Browser Source, Fonts, and CLI

Consolidated from: `assets-config-inspection.md`, `browser-source-public-colocation.md`, `cli-devops.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

## Remix 3 Shared Asset Config + Inspector

**Source:** `remix3-assets-config-inspection`  
**Extracted:** 2026-08-27  
**Context:** Upstream commit `207dcd2` ("Add shared asset config and remix assets inspector") added an `assets` section to `remix.json` plus a `remix assets` / `remix assets inspect` CLI. **Current build:** `9696913` ("Replace assets `fileMap` with `mounts`") removed `fileMap` in favour of directory-based `mounts`; `parseAssetsConfig` now rejects the old key. Applies when wiring the asset server in this app or adopting the shared-config split.

### Problem

Before this feature the runtime asset server (`app/assets.ts`) hard-coded its `basePath`, file mapping, `allowFiles`, `allowPackages`, `denyFiles` inline. There was no way to ask "what is actually reachable and why?" — and any diagnostic tool was a hand-maintained guess that could drift from request handling. With `mounts`, the mapping is expressed as directory roots instead of `*path` wildcard pairs.

### Solution

#### Single source of truth in `remix.json`, runtime-only options in code

Put the static mapping/access config under `remix.json → assets` and spread it into `createAssetServer` from `loadConfig` (from `remix/cli`). Keep only env/runtime behaviors (watch, hmr, fingerprint, target, sourceMaps, scripts, minify) in the code:

```ts
// app/assets.ts
import { createAssetServer } from 'remix/assets'
import { loadConfig } from 'remix/cli'

const config = await loadConfig(import.meta.dirname)  // searches upward for remix.json
if (config.assets === undefined) throw new Error('Missing assets configuration in remix.json')

export const assetServer = createAssetServer({ ...config.assets, watch: isDevelopment, /* runtime opts */ })
```

`loadConfig()` accepts a config file or a directory and searches upward for `remix.json`. The module needs top-level `await` (ESM is fine here; `server.ts` already uses it).

#### Debugging

- `remix assets` — lists every reachable asset as `url -> file`.
- `remix assets inspect <url-or-file>` — explains one mapping: `Status`, `URL`, `File`, and `Denied by:` when blocked.

`AssetStatus` values: `reachable | missing | denied | not-allowed | unmapped | unsupported`. `denyFiles` takes precedence over `allowFiles`/`allowPackages`; a deny match sets `access.deniedBy` to the matching pattern.

### Authored-guide note (2026-10-29)

The installed guide (build `19b3c4e8`) and docs site now document the optional `files` block: `extensions` for leaf
files, request-selected `transforms` (`defineFileTransform`), `globalTransforms`, an on-disk
`cache` (`createFsFileCache`) with `cacheKey`, and `maxRequestTransforms`. This app has no
asset-server leaf files or transforms, so `remix.json → assets` omits `files`; an image or
font referenced through `getHref()` needs its extension added there first. Root `public/`
files (the self-hosted fonts) stay on `staticFiles()`, not the asset server.

### Version-pinned gotchas (build at/after `9696913`)

1. **The `assets` parser is strict and rejects unknown properties.** In `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/src/lib/remix-config.ts` (`parseAssetsConfig`) the only allowed keys are `allowFiles`, `allowPackages`, `basePath`, `denyFiles`, `mounts`, `files`, `rootDir`. `fileMap` now throws `Unknown property "fileMap"` — **use `mounts`**. (Pre-`9696913` this was inverted: `fileMap` accepted, `mounts` rejected.)
2. **`mounts` direction:** keys are public URL path segments **relative to `basePath`** (no leading slash needed, e.g. `app`); values are directories **relative to `rootDir`** (absolute values throw). Each mount recurses, so the path beneath the root is preserved (no `*path` wildcards). When `mounts` is omitted the default is `{ app: 'app', npm: 'node_modules' }` — note the **`npm` URL key**, so node_modules files end up at `/assets/npm/...` rather than the old `/assets/node_modules/...`. To preserve the old `/assets/node_modules/<path>` URLs, use an explicit `mounts: { app: 'app', node_modules: 'node_modules' }`.
3. **`denyFiles` is path-scoped.** This app uses `["app/**/*.server.*", "app/**/*.test.*"]`. It only guards `app/**` paths, so package-internal test files under `node_modules` (e.g. `@remix-run/test/dist/test/framework.test.browser.js`) remain reachable via the `node_modules` directory mount. That is expected — do not broaden the deny to `*.test.*` globally (would block vendor package files and still not be the intent).
4. **The `node_modules` directory mount makes the whole allowed dep tree "reachable."** `remix assets` therefore dumps ~2500 lines; filter with `remix assets | grep '^/assets/app/'`. (Piping through `head`/awk truncates it and makes counts look wrong — redirect to a file for accurate counts.)
5. **`denyFiles: app/**/*.test.*` does NOT break browser tests.** Remix's browser-test runner (`@remix-run/test`) serves `*.test.browser.*` on its own dedicated HTTP server, independent of the app's `/assets` server (see `node_modules/.pnpm/@remix-run+test@*/node_modules/@remix-run/test/src/app/server.ts`). So hiding app test files from the asset server is safe.
6. **(#11814, 2026-09-08)** The asset server now auto-mounts the package-manager virtual store at `/__@remix/virtual-store` when it lives **outside** `rootDir` (see `node_modules/.pnpm/@remix-run+assets@*/node_modules/@remix-run/assets/src/lib/virtual-store.ts`). It only fires when the store is outside every mount — **not for this app**, whose pnpm `.pnpm` sits inside the `node_modules` mount (`getVirtualStoreMountConfigs` returns `[]` there because `isWithinMounts` is true). No config change needed here; just be aware `remix assets` may list `/__@remix/virtual-store/*` paths for apps whose store is external.

### References

- `node_modules/remix/src/assets/README.md` — shared-config / `remix assets` docs, `loadConfig` wiring, `mounts` examples.
- `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/src/lib/remix-config.ts` — `RemixAssetsConfig`, strict property whitelist (`mounts`, not `fileMap`).
- `node_modules/remix/schema/remix.json` — `assets` JSON schema (`additionalProperties: false`, `mounts`).
- `node_modules/.pnpm/@remix-run+assets@*/node_modules/@remix-run/assets/src/lib/inspection.ts` — `AssetStatus`, `AssetKind`, `getAssets()`, `getAssetDetails()`.
- `node_modules/.pnpm/@remix-run+assets@*/node_modules/@remix-run/assets/src/lib/asset-server.ts` — `AssetServerOptions` (accepts `rootDir`, `basePath`, `mounts`, `allowFiles`, `allowPackages`, `denyFiles`, `files`).
- App wiring: `app/assets.ts`, `remix.json → assets`, covered by `app/assets.test.ts` (revalidated 2026-12-15 against `v0.0.20261215-main-8c0f8106` / source `8c0f8106` in the §11 re-audit: `remix assets inspect` still reports a `*.test.*` file as `denied` by `app/**/*.test.*`, `app/middleware/uploads.ts` as `not-allowed`, and `app/utils/session-secrets.ts` as `not-allowed`; the non-dev config fingerprints/minifies, `assetServer.close()` runs after server close, and the entry's compiled graph ships the node-hmr `server:update` reload helper; no config drift).

## Remix 3 Browser Source Colocation into `public/`

**Source:** `remix3-browser-source-public-colocation`  
**Extracted:** 2026-08-20  
**Context:** Moving browser (`.browser.*`) source out of `app/ui/` into route-owned `app/actions/<group>/public/` dirs, matching the upstream Remix demo convention (commit `5ec6f308b`). Applies when relocating browser code or adding a new route-owned browser component.

### Problem
Three silent traps when relocating browser source into `public/` directories:

1. **`git mv` breaks internal relative imports.** A browser component at `app/ui/foo.browser.tsx` imports its sibling helpers via `./` and `../` (e.g. `./toast.ts`, `../theme/theme.ts`). After `git mv` to `app/actions/<group>/public/foo.tsx`, those paths resolve to the wrong directory and the module graph breaks. TypeScript surfaces this as `TS2307`; the asset server silently fails to bundle the graph.

2. **`allowFiles` narrowing breaks shared helpers.** If you narrow `allowFiles` to `app/**/*.browser.*`, moved `public/` components that import shared `app/ui/` helpers (e.g. `theme/theme.ts`, `auto-grow-textarea.ts`, `agent-prefill-store.browser.ts`) lose those helpers — they are neither `.browser.*` nor inside a `public/` dir. The whole dependency graph must match `allowFiles`.

3. **A `ui/` page importing a non-public `app/actions/**` module leaves a dormant `reachable → not-allowed` edge.** `allowFiles` admits `app/ui/**` and the explicit browser-shared `app/utils/*` files but NOT `app/actions/**` outside `public/`. Because `app/ui/*-page.tsx` is server-rendered and is not a client entry, the broken edge stays invisible until something pulls the page into a client graph — then the browser requests the actions module and the asset server denies it. Easy to introduce when a UI page wants a shared constant or type that happens to live in an actions module.

### Solution

#### Move with `git mv` (preserves history), then fix sibling imports
Count directory depth from the new `public/` location back to `app/`:
- `app/actions/<group>/public/` → `../../../` to reach `app/`
- `app/actions/<group>/<sub>/public/` → `../../../../` to reach `app/`

```ts
// file moved to app/actions/admin/public/admin-users-context-menu.tsx
import { theme } from '../../../ui/theme/theme.ts'   // was ./theme/theme.ts
import { showToast } from '../../../ui/toast.ts'     // was ./toast.ts
```

#### Keep `app/ui/**` broad in `allowFiles`, but never `app/utils/**`
The vendor guidance says "keep the whole graph inside `public/`", but this app's browser components legitimately import shared `ui/` helpers. Keep the broad `ui/` glob, and name the browser-shared utils one by one. **`app/utils/**` wholesale is a security hole**: guide 11 treats `allowFiles` as a boundary ("anything they allow can be requested by anyone who knows the URL"), so the broad glob served `session-secrets.ts`, `password-hash.ts`, `api-token.ts`, and every other server utility. The exact list lives in `remix.json`; `app/asset-boundary.test.ts` derives the browser graph from the real client entries and fails if a server util becomes reachable (or a browser-imported util is missing).

```ts
allowFiles: [
  'app/**/public/**',          // route-owned + stream browser source
  'app/ui/**',                 // shared browser components AND their ui/ helpers (broad!)
  'app/assets/**',             // entry + resolver + prefetch cache (denyFiles still hides *.test.*/*.server.*)
  'app/routes.ts',
  // Browser-shared utils only — never app/utils/**. The current list:
  'app/utils/appointment.ts',
  'app/utils/appointtype-drag.ts',
  'app/utils/date-utils.ts',
  'app/utils/frame-transition.ts',
  'app/utils/frame-utils.ts',
  'app/utils/grid-state.ts',
  'app/utils/ids.ts',
  'app/utils/lists-keyboard.ts',
  'app/utils/markdown.ts',
  'app/utils/math.ts',
  'app/utils/message-limits.ts',
  'app/utils/motion.ts',
  'app/utils/scroll-lock.ts',
  'app/utils/upload-selection.ts',
  'app/utils/upload-validation.ts',
],
```

#### Don't import non-public `app/actions/**` from `app/ui/**` — move the shared value to an allowlisted util

Every `app/ui/**` module is a reachable asset, so its imports must be reachable too. Put shared values the UI needs in `app/utils/`, **add that file to `remix.json` `allowFiles`**, and re-export from the actions module so existing consumers keep their import path:

```ts
// app/utils/message-limits.ts
export const MAX_MESSAGE_LENGTH = 5000

// app/actions/mastra/shared-agent.ts — keep existing importers working
import { MAX_MESSAGE_LENGTH } from '../../utils/message-limits.ts'
export { MAX_MESSAGE_LENGTH }
```

The new util is only servable once `app/utils/message-limits.ts` is added to `allowFiles`; the asset boundary fitness test fails until it is, so the decision is explicit instead of silently widening the boundary.

Confirm the edge with the inspector: a `ui/` file is `reachable`, a non-public actions file is `not-allowed`:

```sh
npx remix assets inspect app/ui/customer-chat-page.tsx        # Status: reachable
npx remix assets inspect app/actions/mastra/shared-agent.ts   # Status: not-allowed
```

(Verified live 2026-09 against the pinned `remix` preview build; the page is only denied in practice if it enters a client graph.)

#### Revert a move when a component is a shared subsystem
If a browser component depends on a tightly-coupled cluster of `app/ui/` helpers also consumed by `app/ui` tests and other pages (e.g. the appointment-grid cluster: `schedule-layout`, `appointment-grid-lib/types/styles`, `toast`, `mixins/icon`), it is a shared subsystem, not route-owned — leave it in `app/ui/`. Only genuinely route-owned, self-contained components belong in `<route>/public/`.

## Remix CLI and node-tsx (app deltas)

**Source:** `remix-cli-devops`

Canonical API: `node_modules/remix/src/cli/README.md`, `node_modules/remix/src/node-tsx/README.md`, and guide chapter 14. This file keeps only the app-specific seams.

### Route-tree discovery

`remix routes` reads only the export **named `routes`** from `routes.ts`. The loader worker requires `'routes' in routeModule` and otherwise throws `must export a named "routes" value`. Independently mounted named trees (`adminRoutes`, `aiRoutes`, …) work at runtime but are invisible in CLI output — do not treat missing routes in `remix routes` as a wiring error.

### App scripts

- Test scripts pass a positional glob plus `--type=server|browser|e2e`; there is no `--run <pattern>`.
- A positional argument with no glob metacharacters, path separator, or `.ts`/`.tsx` extension expands to `**/*<name>*.test*.{ts,tsx}` — `remix test frame` matches `frame.test.ts`, not `frame.ts`. Multiple arguments form a union; expanded arguments override `--glob.test`.
- `remix test` defaults `NODE_ENV` to `test` via `process.env.NODE_ENV ??= 'test'`; an explicit value wins. App scripts still prefix `NODE_ENV=test`.
- `runRemix` from `remix/cli` is available for programmatic use.

### node-tsx

App scripts run source through `node --import remix/node-tsx`; `loadModule` from `remix/node-tsx/load-module` scopes JSX loading. Required tsconfig flags: `module`/`moduleResolution: NodeNext`, `allowImportingTsExtensions`, `isolatedModules`, `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`.

### Mocking frozen ES module exports

`mock.method(obj, methodName)` cannot spy on named ES module exports because ES module namespaces are frozen:

```ts
import * as scrollLock from 'app/utils/scroll-lock.ts'

// ❌ Throws: Cannot assign to property 'lockScroll' of [object Module]
mock.method(scrollLock, 'lockScroll', () => () => {})
```

Prefer side-effect testing: set up a realistic DOM mock and assert on DOM changes instead of mocking the function. If you must mock, wrap the export in a mutable object:

```ts
// app/utils/lock-scroll.ts
export let scrollLock = { lockScroll: () => actualLockScroll() }

// In tests
mock.method(scrollLock, 'lockScroll', () => () => {})
```

### References

- `node_modules/remix/src/cli/README.md` — full CLI docs
- `node_modules/remix/src/node-tsx/README.md` — loader docs and TS config

## Self-Hosted Fonts

**Source:** `remix3-self-hosted-fonts`

**Extracted:** 2026-09-22
**Context:** This app advertises EU/DSGVO hosting but loaded Inter + JetBrains Mono from
Google's CDN, with the Inter `<link>` injected into the `<body>` by a page component.
Google-Fonts CDN embedding has been ruled unlawful in Germany.

### Problem

"Just download the fonts" from the Google CSS2 API goes wrong in three ways:

1. For variable families (Inter, JetBrains Mono) the API returns the **same** woff2 URL
   for *every* requested weight. Downloading per weight writes N byte-identical copies
   (all five Inter files were 48256 B, identical SHA-256) and you must still widen the
   emitted `font-weight`.
2. A page-rendered `<link rel="stylesheet">` lands in the body, ~10 KB in, delaying
   discovery. Font links belong in `Document`'s `<head>`.
3. The CSP still allowlists `https://fonts.googleapis.com` (style-src) and
   `https://fonts.gstatic.com` (font-src); self-hosting is pointless until those go.

### Solution

1. **Find the loaders.** `grep -rn "fonts.googleapis\|fonts.gstatic" app/` — expect hits in
   `app/ui/document.tsx` and the page component (`FontLoader`), plus
   `app/middleware/security-headers.ts`.

2. **Fetch the CSS with a modern UA** (otherwise you get legacy formats):
   ```sh
   curl -H 'User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 ... Chrome/131 ...' \
     'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap'
   ```
   Parse `/* subset */` blocks; `latin` (U+0000-00FF) is enough for German (ä/ö/ü/ß are
   in range) — do not ship `latin-ext` unless Cyrillic/Greek/Vietnamese are needed.

3. **Dedupe by URL — one file per family.** All Inter weights share one URL, all JetBrains
   Mono weights another. Save two files, then declare a **weight range**:
   ```css
   @font-face {
     font-family: 'Inter';
     font-style: normal;
     font-weight: 100 900;    /* NOT `400` — it is one variable file */
     font-display: swap;
     src: url('/fonts/inter.woff2') format('woff2');
   }
   ```
   Verifying after the fact: the per-weight downloads hashing identically is the tell, and
   a hidden span must measure a *different* width at `400` vs `800`.

4. **Serve `public/` with the static middleware**, in `app/middleware/root.ts`:
   ```ts
   import { staticFiles } from 'remix/middleware/static'

   return createMiddleware(
     requestLogger(),
     securityHeaders(),                       // first: static responses still get hardening headers
     csp({ policy: contentSecurityPolicy, … }), // vendor nonce/policy owner
     compression(),                           // wrap static responses, not the other way round
     staticFiles('./public', {
       index: false,                          // `/` reaches the home route
       cacheControl: 'public, max-age=86400', // no content hash → NOT `immutable`
       // optional: filter: (p) => p.startsWith('fonts/'),
     }),
     /* …session, loadDatabase, … */
   )
   ```
   Placement matters: after `securityHeaders()`/`csp()` and `compression()` (headers and nonce
   applied, static text compressed) and before `session`/`loadDatabase` (a font request must
   not touch the DB). The asset pipeline
   (`remix.json assets.files.extensions: ['.woff2']`) is the alternative, but those URLs are
   fingerprinted in production; the static middleware gives stable `/fonts/...` paths.

5. **Link it from `Document`** (`app/ui/document.tsx`) and delete the page-level loader:
   ```tsx
   {/* Self-hosted (see public/fonts) — never load webfonts from a third-party CDN. */}
   <link rel="stylesheet" href="/fonts/fonts.css" />
   ```

6. **Tighten the CSP** to match: the app's nonce-gated `style-src` (`'self'` + the request
   nonce) covers the same-origin stylesheet, and `font-src 'self'` allows the woff2 files.
   Do **not** re-add a font-CDN origin; `style-src 'unsafe-inline'` belongs only to the
   script-less runtime 500 page (`serverErrorContentSecurityPolicy`).

7. **Keep the regeneration script committed** (e.g. `scripts/fetch-fonts.mjs`). A `tmp/`
   script is gitignored, so the committed `fonts.css` would reference a file missing from
   every clone. Update the stylesheet's header comment to the committed path.

8. **Guard it with a test** (`app/actions/home/controller.test.ts` style): home HTML contains
   no `fonts.googleapis.com` / `fonts.gstatic.com` and does link `/fonts/fonts.css`;
   `GET /fonts/fonts.css` → `Content-Type: text/css`; `GET /fonts/*.woff2` → `font/woff2`.
   That last pair also exercises the `staticFiles` wiring.

## When to Use

- Relocating browser (`.browser.*`) source into `app/**/public/` directories
- Adding a new route-owned browser component and deciding where it lives
- Rewriting `assetServer.allowFiles` and hitting `TS2307` or silently-unserved assets after a move
- Verifying whether a browser component is route-owned vs a shared `ui/` subsystem
- A page/component under `app/ui/**` needs a constant, helper, or type that currently lives in a non-public `app/actions/**` module
- Auditing whether a `ui/` → `actions/` import is actually servable (`reachable` vs `not-allowed`)
- Adding or replacing a webfont, moving one off a CDN, or a page renders in the wrong typeface after a deploy
- Any PR that adds a font `<link>` outside `Document`'s head, or a CSP `font-src`/`/fonts/*` audit
