# Build and Tooling: Assets, CLI, HMR, and Upstream Dependency Analysis

**Consolidated:** 2027-01-02 namespace digest from `assets-and-cli.md`, `upstream-dependency-analysis.md`. Each former file is preserved as an H2 section below; its own provenance lines stay at the top of that section.

**Sections:** Assets, Browser Source, Fonts, CLI, and HMR · Upstream Dependency Change Impact Analysis.

---
## Assets, Browser Source, Fonts, CLI, and HMR

**Consolidated:** 2026-12-17 from `assets-and-cli.md`, `hmr-dev-server.md`; 2026-12-23 absorbed `remix3-bun-runtime/gotchas.md`.

Consolidated from: `assets-config-inspection.md`, `browser-source-public-colocation.md`, `cli-devops.md`. Each section keeps the original app seams and traps; vendor API detail stays in the installed guides and package READMEs.

### Remix 3 Shared Asset Config + Inspector

**Source:** `remix3-assets-config-inspection`  
**Extracted:** 2026-08-27  
**Context:** Upstream commit `207dcd2` ("Add shared asset config and remix assets inspector") added an `assets` section to `remix.json` plus a `remix assets` / `remix assets inspect` CLI. **Build context:** `9696913` ("Replace assets `fileMap` with `mounts`") removed `fileMap` in favour of directory-based `mounts`; `parseAssetsConfig` now rejects the old key. Revalidated at the current pin `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (2026-12-28; previously `de73497a` on 2026-12-21), where the same strict parser and `mounts` contract still apply. Applies when wiring the asset server in this app or adopting the shared-config split.

#### Problem

Before this feature the runtime asset server (`app/assets.ts`) hard-coded its `basePath`, file mapping, `allowFiles`, `allowPackages`, `denyFiles` inline. There was no way to ask "what is actually reachable and why?" — and any diagnostic tool was a hand-maintained guess that could drift from request handling. With `mounts`, the mapping is expressed as directory roots instead of `*path` wildcard pairs.

#### Solution

##### Single source of truth in `remix.json`, runtime-only options in code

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

##### Debugging

- `remix assets` — lists every reachable asset as `url -> file`.
- `remix assets inspect <url-or-file>` — explains one mapping: `Status`, `URL`, `File`, and `Denied by:` when blocked.

`AssetStatus` values: `reachable | missing | denied | not-allowed | unmapped | unsupported`. `denyFiles` takes precedence over `allowFiles`/`allowPackages`; a deny match sets `access.deniedBy` to the matching pattern.

#### Authored-guide note (2026-10-29)

The installed guide (build `19b3c4e8`) and docs site now document the optional `files` block: `extensions` for leaf
files, request-selected `transforms` (`defineFileTransform`), `globalTransforms`, an on-disk
`cache` (`createFsFileCache`) with `cacheKey`, and `maxRequestTransforms`. This app has no
asset-server leaf files or transforms, so `remix.json → assets` omits `files`; an image or
font referenced through `getHref()` needs its extension added there first. Root `public/`
files (the self-hosted fonts) stay on `staticFiles()`, not the asset server.

#### Version-pinned gotchas (build at/after `9696913`)

1. **The `assets` parser is strict and rejects unknown properties.** In `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/src/lib/remix-config.ts` (`parseAssetsConfig`) the only allowed keys are `allowFiles`, `allowPackages`, `basePath`, `denyFiles`, `mounts`, `files`, `rootDir`. `fileMap` now throws `Unknown property "fileMap"` — **use `mounts`**. (Pre-`9696913` this was inverted: `fileMap` accepted, `mounts` rejected.)
2. **`mounts` direction:** keys are public URL path segments **relative to `basePath`** (no leading slash needed, e.g. `app`); values are directories **relative to `rootDir`** (absolute values throw). Each mount recurses, so the path beneath the root is preserved (no `*path` wildcards). When `mounts` is omitted the default is `{ app: 'app', npm: 'node_modules' }` — note the **`npm` URL key**, so node_modules files end up at `/assets/npm/...` rather than the old `/assets/node_modules/...`. To preserve the old `/assets/node_modules/<path>` URLs, use an explicit `mounts: { app: 'app', node_modules: 'node_modules' }`.
3. **`denyFiles` is path-scoped.** This app uses `["app/**/*.server.*", "app/**/*.test.*"]`. It only guards `app/**` paths, so package-internal test files under `node_modules` (e.g. `@remix-run/test/dist/test/framework.test.browser.js`) remain reachable via the `node_modules` directory mount. That is expected — do not broaden the deny to `*.test.*` globally (would block vendor package files and still not be the intent).
4. **The `node_modules` directory mount makes the whole allowed dep tree "reachable."** `remix assets` therefore dumps ~2500 lines; filter with `remix assets | grep '^/assets/app/'`. (Piping through `head`/awk truncates it and makes counts look wrong — redirect to a file for accurate counts.)
5. **`denyFiles: app/**/*.test.*` does NOT break browser tests.** Remix's browser-test runner (`@remix-run/test`) serves `*.test.browser.*` on its own dedicated HTTP server, independent of the app's `/assets` server (see `node_modules/.pnpm/@remix-run+test@*/node_modules/@remix-run/test/src/app/server.ts`). So hiding app test files from the asset server is safe.
6. **(#11814, 2026-09-08)** The asset server now auto-mounts the package-manager virtual store at `/__@remix/virtual-store` when it lives **outside** `rootDir` (see `node_modules/.pnpm/@remix-run+assets@*/node_modules/@remix-run/assets/src/lib/virtual-store.ts`). It only fires when the store is outside every mount — **not for this app**, whose pnpm `.pnpm` sits inside the `node_modules` mount (`getVirtualStoreMountConfigs` returns `[]` there because `isWithinMounts` is true). No config change needed here; just be aware `remix assets` may list `/__@remix/virtual-store/*` paths for apps whose store is external.

#### References

- `node_modules/remix/src/assets/README.md` — shared-config / `remix assets` docs, `loadConfig` wiring, `mounts` examples.
- `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/src/lib/remix-config.ts` — `RemixAssetsConfig`, strict property whitelist (`mounts`, not `fileMap`).
- `node_modules/remix/schema/remix.json` — `assets` JSON schema (`additionalProperties: false`, `mounts`).
- `node_modules/.pnpm/@remix-run+assets@*/node_modules/@remix-run/assets/src/lib/inspection.ts` — `AssetStatus`, `AssetKind`, `getAssets()`, `getAssetDetails()`.
- `node_modules/.pnpm/@remix-run+assets@*/node_modules/@remix-run/assets/src/lib/asset-server.ts` — `AssetServerOptions` (accepts `rootDir`, `basePath`, `mounts`, `allowFiles`, `allowPackages`, `denyFiles`, `files`).
- App wiring: `app/assets.ts`, `remix.json → assets`, covered by `app/assets.test.ts` and `app/asset-boundary.test.ts` (revalidated 2026-12-28 in the §09 audit against `v0.0.20261221-main-9ab112e2` / source `9ab112e2`: `remix assets` lists 3,034 reachable entries — 266 under `/assets/app/`, including the 18 allowed `app/utils/*` files, and 2,768 under `/assets/npm/`; `remix assets inspect` reports an allowlisted test file (`app/ui/document-shell.test.ts`) as `denied` by `app/**/*.test.*` (a non-allowlisted root test like `app/asset-boundary.test.ts` is `not-allowed`), `app/actions/mastra/shared-agent.ts` and `app/utils/session-secrets.ts` as `not-allowed`, `/assets/app/does-not-exist.ts` as `missing`, `/elsewhere/app/routes.ts` as `unmapped`; a real-router probe confirms the fingerprinted entry (`/assets/app/assets/entry.@…tsx`), `public, max-age=31536000, immutable`, minified/no source map, 62 entry preloads and a nonced managed import map with stable→fingerprint entries (63 entry keys, merged to 86 on `/auth/login`), stable-URL 404, HEAD 200 with same Content-Length; all 73 browser entry modules (72 `clientEntry`s + the app entry) compile through `getScriptEntry`; `assetServer.close()` runs after `server.stop()` in both entries; the entry's compiled graph ships the node-hmr `server:update` reload helper; no runtime config drift).
  - **Accepted broad-`ui` consequence (2026-12-28):** because `allowFiles` keeps `app/ui/**` broad, 59 of the 266 reachable app files are server-rendered pages/components that import non-allowed server modules (e.g. `app/ui/admin-appointments-form.tsx` → `app/utils/frame-target.ts`, `app/ui/document.tsx` → `app/theme.tsx`, `remix/middleware/async-context` → `node:async_hooks`). Requesting one directly fails compilation (the asset server refuses the graph rather than exposing the import), and in fingerprinted environments `getHref()` throws for them. This is not a leak and not a regression: only real client-entry graphs must compile, and `app/asset-boundary.test.ts` compiles every one. Do **not** allowlist server utils to "fix" standalone page requests.
  - **Deliberate config deltas from §09's production sample:** `app/assets.ts` gates `fingerprint`/`minify` on `!isDevelopment` rather than `isProduction`, so tests already serve fingerprinted, immutable, minified assets (stricter than the guide sample); `onError` is omitted, using the vendor default `console.error` handler plus the app request logger's non-2xx asset line; no `files.extensions`/transforms because fonts stay on `staticFiles()` and styles are `css()` mixins; `target` sets `{ es: '2022', chrome: '126', safari: '18.2' }` (Firefox is covered by the ES2022 floor).

### Remix 3 Browser Source Colocation into `public/`

**Source:** `remix3-browser-source-public-colocation`  
**Extracted:** 2026-08-20  
**Context:** Moving browser (`.browser.*`) source out of `app/ui/` into route-owned `app/actions/<group>/public/` dirs, matching the upstream Remix demo convention (commit `5ec6f308b`). Applies when relocating browser code or adding a new route-owned browser component.

#### Problem
Three silent traps when relocating browser source into `public/` directories:

1. **`git mv` breaks internal relative imports.** A browser component at `app/ui/foo.browser.tsx` imports its sibling helpers via `./` and `../` (e.g. `./toast.ts`, `../theme/theme.ts`). After `git mv` to `app/actions/<group>/public/foo.tsx`, those paths resolve to the wrong directory and the module graph breaks. TypeScript surfaces this as `TS2307`; the asset server silently fails to bundle the graph.

2. **`allowFiles` narrowing breaks shared helpers.** If you narrow `allowFiles` to `app/**/*.browser.*`, moved `public/` components that import shared `app/ui/` helpers (e.g. `theme/theme.ts`, `auto-grow-textarea.ts`, `agent-prefill-store.browser.ts`) lose those helpers — they are neither `.browser.*` nor inside a `public/` dir. The whole dependency graph must match `allowFiles`.

3. **A `ui/` page importing a non-public `app/actions/**` module leaves a dormant `reachable → not-allowed` edge.** `allowFiles` admits `app/ui/**` and the explicit browser-shared `app/utils/*` files but NOT `app/actions/**` outside `public/`. Because `app/ui/*-page.tsx` is server-rendered and is not a client entry, the broken edge stays invisible until something pulls the page into a client graph — then the browser requests the actions module and the asset server denies it. Easy to introduce when a UI page wants a shared constant or type that happens to live in an actions module.

#### Solution

##### Move with `git mv` (preserves history), then fix sibling imports
Count directory depth from the new `public/` location back to `app/`:
- `app/actions/<group>/public/` → `../../../` to reach `app/`
- `app/actions/<group>/<sub>/public/` → `../../../../` to reach `app/`

```ts
// file moved to app/actions/admin/public/admin-users-context-menu.tsx
import { theme } from '../../../ui/theme/theme.ts'   // was ./theme/theme.ts
import { showToast } from '../../../ui/toast.ts'     // was ./toast.ts
```

##### Keep `app/ui/**` broad in `allowFiles`, but never `app/utils/**`
The vendor guidance says "keep the whole graph inside `public/`", but this app's browser components legitimately import shared `ui/` helpers. Keep the broad `ui/` glob, and name the browser-shared utils one by one. **`app/utils/**` wholesale is a security hole**: guide 09 treats `allowFiles` as a boundary ("anything they allow can be requested by anyone who knows the URL"), so the broad glob served `session-secrets.ts`, `password-hash.ts`, `api-token.ts`, and every other server utility. The exact list lives in `remix.json`; `app/asset-boundary.test.ts` derives the browser graph from the real client entries and fails if a server util becomes reachable (or a browser-imported util is missing).

```ts
allowFiles: [
  'app/**/public/**',          // route-owned + stream browser source
  'app/ui/**',                 // shared browser components AND their ui/ helpers (broad!)
  'app/assets/**',             // entry + resolver + prefetch cache (denyFiles still hides *.test.*/*.server.*)
  'app/routes.ts',
  // Browser-shared utils only — never app/utils/**. The current 18-file list
  // (synced with remix.json 2026-12-28; client-options/input-limits/prefetch-flash
  // were added after the 2026-12-15 audit):
  'app/utils/appointment.ts',
  'app/utils/appointtype-drag.ts',
  'app/utils/client-options.ts',
  'app/utils/date-utils.ts',
  'app/utils/frame-transition.ts',
  'app/utils/frame-utils.ts',
  'app/utils/grid-state.ts',
  'app/utils/ids.ts',
  'app/utils/input-limits.ts',
  'app/utils/lists-keyboard.ts',
  'app/utils/markdown.ts',
  'app/utils/math.ts',
  'app/utils/message-limits.ts',
  'app/utils/motion.ts',
  'app/utils/prefetch-flash.ts',
  'app/utils/scroll-lock.ts',
  'app/utils/upload-selection.ts',
  'app/utils/upload-validation.ts',
],
```

##### Don't import non-public `app/actions/**` from `app/ui/**` — move the shared value to an allowlisted util

Every `app/ui/**` module is a reachable asset, so its imports must be reachable too. Put shared values the UI needs in `app/utils/`, **add that file to `remix.json` `allowFiles`**, and re-export from the actions module so existing consumers keep their import path:

```ts
// app/utils/message-limits.ts
export const MAX_MESSAGE_LENGTH = 5000

// app/actions/mastra/shared-agent.ts — keep existing importers working
import { MAX_MESSAGE_LENGTH } from '../../utils/message-limits.ts'
export { MAX_MESSAGE_LENGTH }
```

The new util is only servable once `app/utils/message-limits.ts` is added to `allowFiles`; the asset boundary fitness test fails until it is, so the decision is explicit instead of silently widening the boundary.

##### Restrict `loadModule` to same-origin `/assets/`

`allowFiles`/`denyFiles` govern which files exist under the asset mount; they do not decide which module specifiers the client runtime may import. Since 2026-12-19 `app/assets/entry.tsx` checks every serialized client-entry specifier with `isAllowedClientModuleUrl()` from `app/assets/module-policy.ts` before `importModule()`: the resolved URL must be same-origin (or root-relative), have no credentials, and stay under `CLIENT_MODULE_PATH_PREFIX = '/assets/'`. `app/assets/module-policy.test.ts` pins traversal/`//host`/external/credential/non-asset rejections and asserts the prefix matches `remix.json → assets.basePath`, so changing the mount requires updating the policy explicitly. Real hydration is exercised by browser/e2e runs; a guard failure surfaces as the root fatal error card.

Confirm the edge with the inspector: a `ui/` file is `reachable`, a non-public actions file is `not-allowed`:

```sh
npx remix assets inspect app/ui/customer-chat-page.tsx        # Status: reachable
npx remix assets inspect app/actions/mastra/shared-agent.ts   # Status: not-allowed
```

(Verified live 2026-09 against the pinned `remix` preview build; the page is only denied in practice if it enters a client graph.)

##### Revert a move when a component is a shared subsystem
If a browser component depends on a tightly-coupled cluster of `app/ui/` helpers also consumed by `app/ui` tests and other pages (e.g. the appointment-grid cluster: `schedule-layout`, `appointment-grid-lib/types/styles`, `toast`, `mixins/icon`), it is a shared subsystem, not route-owned — leave it in `app/ui/`. Only genuinely route-owned, self-contained components belong in `<route>/public/`.

### Remix CLI and node-tsx (app deltas)

**Source:** `remix-cli-devops`

Canonical API: `node_modules/remix/src/cli/README.md`, `node_modules/remix/src/node-tsx/README.md`, and guide chapter 16. This file keeps only the app-specific seams.

#### Route-tree discovery

`remix routes` reads only the export **named `routes`** from `app/routes.ts`. The loader worker requires `'routes' in routeModule` and otherwise throws `must export a named "routes" value`. Independently exported route trees work at runtime but are invisible in CLI output: this app has 184 leaves under `routes` (0 `[missing]` owners) while `legal` (2 leaves) and `system` (7 leaves) are separate exports, so `remix routes`/`remix doctor` never inspect those 9 leaves. Do not treat their absence from CLI output as a wiring error; `app/route-contract.test.ts` merges all three via `collectLeaves({ ...routes, legal, system })` and is the app-level guard for the full 193-leaf contract.

#### App scripts

- Test scripts pass `--type=server|browser|e2e` and a per-leg `--concurrency`; discovery globs come from `remix.json` (`files`/`browserFiles`/`e2eFiles`), not a positional glob. There is no `--run <pattern>`. Appending an explicit file path/glob to `npm run test:... -- <path>` overrides the configured globs.
- A positional argument with no glob metacharacters, path separator, or `.ts`/`.tsx` extension expands to `**/*<name>*.test*.{ts,tsx}` — `remix test frame` matches `frame.test.ts`, not `frame.ts`. Multiple arguments form a union; expanded arguments override `--glob.test`.
- `remix test` defaults `NODE_ENV` to `test` via `process.env.NODE_ENV ??= 'test'`; an explicit value wins. App scripts still prefix `NODE_ENV=test`.
- `runRemix` from `remix/cli` is available for programmatic use.

#### CI-enforced CLI config

`remix.json` `"doctor": { "strict": true }` only changes `remix doctor`'s exit behavior when the command actually runs. This app pairs it with `pnpm exec remix doctor` in `.github/workflows/preflight.yml` and `.github/workflows/ci.yml`; `scripts/preflight-workflow.test.ts` asserts both the workflow step and `config.doctor.strict === true`. Treat a guide's “set X for CI” wording as a two-part requirement: set the config **and** verify/test the invocation path.

#### node-tsx

Server, HMR, database, and Mastra eval scripts run source through `node --env-file-if-exists=.env --import remix/node-tsx`. Repo-maintenance scripts (`check:pnpm`, `update:deps`, `update:remix`, `remix:pin:check`, `run-e2e-projects`, `postinstall`, and `lint`'s theme-conformance check) run plain `node` against Node 26 native TypeScript stripping. `tsconfig.json` sets `erasableSyntaxOnly: true` to keep that split valid, which deliberately rejects code-generating TypeScript such as enums and parameter properties even though `remix/node-tsx` can transform them. No app code imports `loadModule` from `remix/node-tsx/load-module`; the `loadModule` passed to `run()` in `app/assets/entry.tsx` is the browser runtime's module-loader hook. Required node-tsx tsconfig flags: `module`/`moduleResolution: NodeNext`, `allowImportingTsExtensions`, `isolatedModules`, `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`.

#### Mocking frozen ES module exports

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

#### References

- `node_modules/remix/src/cli/README.md` — full CLI docs
- `node_modules/remix/src/node-tsx/README.md` — loader docs and TS config

### Self-Hosted Fonts

**Source:** `remix3-self-hosted-fonts`

**Extracted:** 2026-09-22
**Context:** This app advertises EU/DSGVO hosting but loaded Inter + JetBrains Mono from
Google's CDN, with the Inter `<link>` injected into the `<body>` by a page component.
Google-Fonts CDN embedding has been ruled unlawful in Germany.

#### Problem

"Just download the fonts" from the Google CSS2 API goes wrong in three ways:

1. For variable families (Inter, JetBrains Mono) the API returns the **same** woff2 URL
   for *every* requested weight. Downloading per weight writes N byte-identical copies
   (all five Inter files were 48256 B, identical SHA-256) and you must still widen the
   emitted `font-weight`.
2. A page-rendered `<link rel="stylesheet">` lands in the body, ~10 KB in, delaying
   discovery. Font links belong in `Document`'s `<head>`.
3. The CSP still allowlists `https://fonts.googleapis.com` (style-src) and
   `https://fonts.gstatic.com` (font-src); self-hosting is pointless until those go.

#### Solution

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

### When to Use

- Relocating browser (`.browser.*`) source into `app/**/public/` directories
- Adding a new route-owned browser component and deciding where it lives
- Rewriting `assetServer.allowFiles` and hitting `TS2307` or silently-unserved assets after a move
- Verifying whether a browser component is route-owned vs a shared `ui/` subsystem
- A page/component under `app/ui/**` needs a constant, helper, or type that currently lives in a non-public `app/actions/**` module
- Auditing whether a `ui/` → `actions/` import is actually servable (`reachable` vs `not-allowed`)
- Adding or replacing a webfont, moving one off a CDN, or a page renders in the wrong typeface after a deploy
- Any PR that adds a font `<link>` outside `Document`'s head, or a CSP `font-src`/`/fonts/*` audit

---

### Remix 3 HMR Dev Server — Adoption & Debugging

**Source:** `remix3-hmr-dev-server`

**Extracted:** 2026-08-10
**Revalidated:** 2026-12-28 against preview release `v0.0.20261221-main-9ab112e2` / source `9ab112e2` (anchors below re-checked: `browserHmrChannel` at `dist/index.d.ts:11`, `run` fetch overload at `:160-167`, `createHmrReadyFetch` at `:148`, `shouldRetrySafeUnavailableRequest` at `dist/index.js:17`/`:78`, `runner.js:17`/`:1063`, `createBrowserHmrChannel`/`emitServerReady` at `dist/runtime.d.ts:17`/`:25`, the `fingerprint cannot be used with watch mode` guard at `@remix-run/assets/dist/lib/asset-server.js:811` / source `:1342`; 2026-12-16 checked `v0.0.20261216-main-55862949` / source `55862949` (#12543 adds fetch-mode browser HMR via `runner.fetch(request)` and `publicUrl`; the app serves `/__remix_hmr` same-origin from its proxy and `npm run hmr:bun` adopts `@remix-run/bun-hmr` with `remix/component-hmr/bun-hmr`; #12558 moves the proxy to `serve()` with async shutdown; #12559 makes the node-hmr child exit on graceful shutdown via `process.channel?.unref()` and the signal-listener check; #12472 moves the proxy `listen()` before the child spawn; #12471 adds the 30 s SSE heartbeat at `runner.js:816`; the 2026-11-13 findings below were checked against `v0.20261113.33720-main-5af14d52` / source `5af14d52`: `@remix-run/node-hmr` 1.0.0, `@remix-run/assets` and `@remix-run/component-hmr` from that release; `hmr.ts` delegates to `createHmrReadyFetch()`; #12290 fixes nested-closure forward references).
**Context:** This app adopted the opt-in HMR dev server from `@remix-run/node-hmr` + `@remix-run/component-hmr`, with a Bun twin from `@remix-run/bun-hmr` + `remix/component-hmr/bun-hmr`. `npm run hmr` runs `hmr.ts` (spawns `server.ts`) and `npm run hmr:bun` runs `hmr.bun.ts` (spawns `server.bun.ts`), each behind a readiness-gated loopback proxy on `:44100` with child on `:44101`. Browser HMR is fetch-mode on the proxy itself at `/__remix_hmr`, so there is no separate event port or CORS/CSP exception. These are the app-specific pitfalls hit while wiring and smoke-testing it; re-grep the installed `@remix-run/node-hmr` / `@remix-run/bun-hmr` / `@remix-run/assets` before trusting a line number after a bump.

#### Current API anchors (release `v0.0.20261221-main-9ab112e2`)

- `run(entry, options)` overloads at `@remix-run/node-hmr/dist/index.d.ts:160-167`; `RunOptions` at `:4` with `browserHmrChannel` at `:11`, plus `cwd`/`entryArgs`/`env`/`nodeArgs`/`watch`; fetch mode narrows the result to include required `fetch(request)` (`:160-166`), and `NodeHmrRunner.fetch?` is present only when the runner owns HTTP endpoints.
- `createHmrReadyFetch(runner, fetch, options)` at `dist/index.d.ts:148`; `dist/index.js:16-17` uses `shouldRetrySafeUnavailableRequest` (`:78`) for GET/HEAD on `502/503/504` **or** a thrown error.
- `createBrowserHmrChannel`/`emitServerReady` at `dist/runtime.d.ts:17`/`:25`.
- `browserHmrChannel` modes: server (default; standalone internal server, default host `127.0.0.1`/path `/hmr`, or custom `port`/`host`/`pathname`) or fetch (`mode: 'fetch'`, default pathname `/__remix_hmr`, served through `runner.fetch(request)`; `createBrowserHmrFetchChannel` at `dist/lib/runner.js:867`, default pathname `dist/lib/browser-events.js:4`). `publicUrl` overrides the advertised EventSource URL/path in either mode; `register.ts` accepts a leading-`/` path or HTTP URL.
- `REMIX_NODE_HMR` is injected by the runner itself (`dist/lib/runner.js:17`, `buildChildProcessEnv` at `:1063`) — never set it yourself.
- The `fingerprint cannot be used with watch mode` guard is at `@remix-run/assets/dist/lib/asset-server.js:811` (source `src/lib/asset-server.ts:1342`).
- The browser HMR channel is an **EventSource**. In server mode it would be `@remix-run/assets/dist/lib/hmr.js:90` on `http://127.0.0.1:<port>/hmr`; the app uses fetch mode so the EventSource is same-origin at `http://127.0.0.1:<proxyPort>/__remix_hmr` (`browserHmrChannel: 'fetch'`), with no standalone event server, CORS wildcard, or extra CSP port.
- Bun twin: `run(entry, options)` from `@remix-run/bun-hmr` supports the same server/fetch `browserHmrChannel` modes, ordered `transforms`, `createHmrReadyFetch`, and `remix/bun-hmr/runtime` (`createBrowserHmrChannel`/`emitServerReady`); the child receives `REMIX_BUN_HMR=1`. `@remix-run/component-hmr/bun-hmr` (re-exported as `remix/component-hmr/bun-hmr`) is the server transform. `hmr.bun.ts` mirrors `hmr.ts`: `serve()` proxy + same-origin fetch mode + `createHmrFetch(createHmrReadyFetch, ...)`. It also passes `bunArgs: ['--tsconfig-override', .../tsconfig.bun-hmr.json]` so Bun's automatic JSX runtime import goes through `scripts/bun-hmr-jsx/jsx-runtime.ts` (which resolves `remix/component/jsx-runtime` via `globalThis.__remixBunHmrLoader.createMeta(...).__import(...)`); otherwise the injected import loads a second `@remix-run/component` copy whose `Fragment` identity mismatch drops fragment-root components such as `MainNav` (no navbar).
- `Bun.serve()` has no `trustProxy` option. Under Bun HMR, `rewriteTrustedProxyOrigin()` (`app/utils/hmr-proxy-origin.ts`) rebuilds the request URL from the loopback proxy's `X-Forwarded-Proto`/`X-Forwarded-Host` headers so same-origin CSRF and redirect checks see the proxy origin (`http://127.0.0.1:<proxyPort>`), not the child port.
- `componentHmr` setup-state rewriting lives in `@remix-run/component-hmr/dist/lib/transform.js` (`createHmrImplementation` at `:777` builds the retained setup source; `rewriteReferences` at `:860`; arrow-function components/client entries are supported since #12570, and the former `createSetupSource` helper is gone, at source `55862949`).

#### Problem

Hooking the upstream HMR template into this app produced four non-obvious failures:

1. **`fingerprint` × `watch` conflict** — `@remix-run/assets` throws `TypeError: fingerprint cannot be used with watch mode` at `createAssetServer` when both are set. The app enables content fingerprinting outside development, so enabling `watch: isDevelopment` (required for HMR) crashes the dev server at boot unless fingerprinting is gated to non-dev.
2. **IPv6/IPv4 loopback mismatch** — the child inherits the app's `HOST = 'localhost'` default and binds `[::1]:<appPort>`, while `createFetchProxy('http://127.0.0.1:<appPort>')` dials IPv4. Result: `ECONNREFUSED 127.0.0.1:<appPort>`, proxy answers 500, and curl to the child returns `000`.
3. **Ready-gate wedge** — `runner.ready()` blocks until the child calls `emitServerReady()`. If the child crashes at boot (DB init at `server.ts` top-level, or a `REQUIRED_ENV` throw, both happen *before* `listen()` → before `emitServerReady()`), `ready()` never resolves and **every** proxy request hangs indefinitely — the browser just spins.
4. **SIGKILL-orphaned child** — `kill -9` of the hmr proxy leaves the child holding the app port; the next `npm run hmr` child then `EADDRINUSE`s and drops into the wait-for-file-change state (the port is effectively bricked until manually cleaned).

#### Solution

##### 1. Gate fingerprint (and minify) to non-dev, `app/assets.ts`

```ts
import { componentHmr } from 'remix/component-hmr/assets'

const isDevelopment = process.env.NODE_ENV === 'development'
const isNodeHmr = isDevelopment && envBool('REMIX_NODE_HMR')
const isBunHmr = isDevelopment && envBool('REMIX_BUN_HMR')
const isHmr = isNodeHmr || isBunHmr

export const assetServer = createAssetServer({
  ...config.assets,
  watch: isDevelopment,
  ...(isHmr
    ? {
        hmr: {
          channel: async () => {
            if (isBunHmr) {
              return (await import('remix/bun-hmr/runtime')).createBrowserHmrChannel()
            }
            return (await import('remix/node-hmr/runtime')).createBrowserHmrChannel()
          },
          moduleImporter: 'remix/multiple-import-maps-polyfill',
        },
      }
    : {}),
  ...(isDevelopment ? {} : { fingerprint: true }),
  ...(isDevelopment ? { sourceMaps: 'external' } : {}),
  minify: !isDevelopment,
  scripts: {
    define: { /* existing */ },
    ...(isHmr ? { loaders: [componentHmr()] } : {}),
  },
})
```

The object `hmr` form (`{ channel, moduleImporter }`) is what the authored §09 assets chapter documents; `app/assets.ts` uses it with `remix/multiple-import-maps-polyfill`, matching the app entry's `processClientEntryPreloads` polyfill. The loader import is `componentHmr` (the pre-split `uiHmr` name is gone), and fingerprinting is the boolean `fingerprint: true` outside development.

##### 2. Pin the child to IPv4 loopback, `hmr.ts`

Put `HOST: '127.0.0.1'` **after** `...process.env` in the runner's child env so any production `HOST=0.0.0.0` in `.env` can't leak into the dev child:

```ts
hmrRunner = run('server.ts', {
  env: {
    ...process.env,
    PORT: String(appPort),
    HMR_PROXY_PORT: String(hmrProxyServer.port),
    HOST: '127.0.0.1',
  },
  nodeArgs: ['--import', 'remix/node-tsx', '--import', 'remix/component-hmr/node'],
  browserHmrChannel: 'fetch',
})
```

`hmr.bun.ts` passes the same env to `run('server.bun.ts', { transforms: ['remix/component-hmr/bun-hmr'], browserHmrChannel: 'fetch' })`. The assignment runs after `await serve(...)` returns in §2a. `HMR_PROXY_PORT` uses `hmrProxyServer.port` so an ephemeral `PORT=0` reports the actual bound port to the child. The app uses `remix/component-hmr/node` directly on Node; the pre-`9514c0df` local no-source-map hook is retired (§6).

##### 2a. Listen before spawning the child; serve HMR same-origin (#12472, #12558, #12543)

Since `9345dc17` the CLI template listens on the proxy port, awaits `listening`, and only then calls `run()`. Since #12558 both the template and the app use `serve()` from `remix/node-fetch-server`, which returns a `FetchServer` after `listen` and exposes the bound `.port`. The CLI template keeps an explicit `hmrEventServer` with fetch mode; this app went one step further and mounts the fetch-mode event stream directly on the main proxy, removing the second loopback port, CORS wildcard, `HMR_EVENT_PORT` env, and CSP exception. `hmr.bun.ts` mirrors this with `@remix-run/bun-hmr`:

```ts
let hmrProxyServer: FetchServer | undefined
let hmrRunner: ReturnType<typeof run> | undefined
process.on('SIGINT', () => { void shutdown() })
process.on('SIGTERM', () => { void shutdown() })
try {
  let hmrProxyFetch: ((request: Request) => Promise<Response>) | undefined
  hmrProxyServer = await serve({
    port: hmrProxyPort,
    hostname: '127.0.0.1',
    fetch(request) {
      // Runner-owned requests (the EventSource at /__remix_hmr) bypass the
      // readiness gate so streams attach before the child is ready.
      let eventResponse = hmrRunner?.fetch?.(request)
      if (eventResponse) return eventResponse
      if (!hmrProxyFetch) return new Response(null, { status: 503 })
      return hmrProxyFetch(request)
    },
  })
  if (!shuttingDown) {
    hmrRunner = run('server.ts', {
      env: {
        ...process.env,
        PORT: String(appPort),
        HMR_PROXY_PORT: String(hmrProxyServer.port),
        HOST: '127.0.0.1',
      },
      nodeArgs: ['--import', 'remix/node-tsx', '--import', 'remix/component-hmr/node'],
      browserHmrChannel: 'fetch',
    })
    hmrProxyFetch = createHmrFetch(
      createHmrReadyFetch,
      hmrRunner,
      createFetchProxy(`http://127.0.0.1:${appPort}`, { xForwardedHeaders: true }),
      { readyTimeoutMs },
    )
  }
} catch (error) {
  console.error(`Failed to start HMR on http://127.0.0.1:${hmrProxyPort}:`, error)
  await shutdown(1)
}
async function shutdown(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true
  try {
    await hmrProxyServer?.stop(true)
    await hmrRunner?.close()
  } finally {
    process.exit(exitCode)
  }
}
```

The app's `appPort` defaults to `hmrProxyPort + 1`; the proxy port and child port are the only listeners. An occupied proxy port fails with one `EADDRINUSE` error and exits 1 before a child exists, instead of an unhandled `error` event plus a child `EPIPE`. `hmrProxyServer`/`hmrRunner` are optional during shutdown, and the catch's `await shutdown(1)` preserves the nonzero exit code. Do not move `run()` back to module top level; `await serve(...)` is the gate. `hmr-startup.test.ts` spawns the real `hmr.ts` and `hmr.bun.ts` against a busy ephemeral port and asserts the single-error, exit-1, no-child contract; `hmr-shutdown.test.ts` spawns both scripts with `PORT=0`, parses the reported ephemeral proxy port, fetches `/health` through it, fetches `/__remix_hmr` through the same proxy and asserts SSE content type with no CORS header, sends `SIGTERM`, and asserts exit 0 plus both ports bindable. The Node script skips under Bun (where `remix/node-tsx` cannot register Node loader hooks); the Bun script skips when `bun` is unavailable.

**Re-audit on every bump that moves `@remix-run/cli`:** diff `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/template/hmr.ts` against this app's `hmr.ts` (and keep `hmr.bun.ts` in sync with the Bun twin). The app's copy is a deliberate fork (custom `configuredPort`, `HOST`, `createHmrFetch` timeout, and same-origin fetch-mode mount instead of a separate `hmrEventServer`), so template fixes never install automatically; #12543, #12472, and #12558 are the current examples. #12559 fixes the node-hmr child's graceful-shutdown hang via `process.channel?.unref()` (Node refs the IPC channel on the first `'message'` listener) plus the signal-listener check before `process.exit()`, which lets `hmrRunner.close()` finish on SIGINT/SIGTERM.

##### 3. Readiness timeout → 503 instead of hanging, `hmr.ts`

`runner.ready()` has no not-ready response path, and vendor `createHmrReadyFetch()` waits on it without a bound. `hmr.ts` calls `createHmrFetch()` (`hmr-ready.ts`), which builds `createHmrReadyFetch(withReadyTimeout(runner, 30_000), proxyFetch)`; `withReadyTimeout` rejects with `HmrReadyTimeoutError` after 30s (covers the app's slow first boot with DB seed) and `createHmrFetch` turns that into `503 "HMR server is starting or failed to start…"`. GET/HEAD `502/503/504` and thrown errors are retried only when the generation changed, and non-idempotent methods are never replayed (see `shouldRetrySafeUnavailableRequest`). The timeout wrapper is what preserves the app's 503 instead of hanging on a restart that never becomes ready.

##### 4. Orphan guard in the child, `server.ts` and `server.bun.ts`

Under the parent-injected HMR env (`REMIX_NODE_HMR` / `REMIX_BUN_HMR`), shut down when the IPC channel closes so a killed parent can't strand the child, and emit readiness once the server has bound:

```ts
// server.ts: isHmr = process.env.REMIX_NODE_HMR === '1'
if (isHmr) {
  process.on('disconnect', () => void shutdown('disconnect'))
}

// after `const server = await serve(...)`
if (isHmr) {
  import('remix/node-hmr/runtime')
    .then((nodeHmr) => nodeHmr.emitServerReady())
    .catch((error) => console.error('Failed to emit server-ready signal', error))
}
```

```ts
// server.bun.ts: isHmr = process.env.REMIX_BUN_HMR === '1'
if (isHmr) {
  process.on('disconnect', () => void shutdown('disconnect'))
}

// after `Bun.serve(...)`
if (isHmr) {
  import('remix/bun-hmr/runtime')
    .then((bunHmr) => bunHmr.emitServerReady())
    .catch((error) => console.error('Failed to emit server-ready signal', error))
}
```

Both entries log the proxy port (`HMR_PROXY_PORT ?? server.port`) while supervised so startup output points browsers at the loopback proxy, not the child.

##### Port validation idiom

`Number.parseInt(process.env.PORT, 10)` yields `NaN` for garbage input, and `NaN + 1` cascades through the proxy/child ports; `server.listen(NaN)` fails with a confusing `RangeError`. Validate before using (`hmr-config.ts`'s `configuredPort()`):

```ts
function configuredPort(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  let port = Number.parseInt(value, 10)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new TypeError(`Invalid ${name} port: ${value}`)
  return port
}
```

##### 5. Trust the dev proxy under HMR (`trustProxy: isHmr`), `server.ts` — upstream #11897

The HMR proxy forwards `X-Forwarded-Proto`/`Host`/`Port` (`xForwardedHeaders: true` in `hmr.ts`). The app server hardcoded `trustProxy: false`, so under HMR the request URL kept the loopback origin (`http://127.0.0.1:<appPort>`) instead of the browser-facing origin — breaking cookie/redirect auth flows. Upstream #11897 moved the template to `{ trustProxy: isHmr }`, and the app now mirrors it:

```ts
const isHmr = process.env.REMIX_NODE_HMR === '1'
const server = await serve({
  port,
  hostname: host,
  trustProxy: isHmr,
  fetch: (request, client) => handleRequest(request, client.address),
})
```

`serve()` creates the listener via internal `createRequestListener`; since #12558 the HMR proxy in `hmr.ts` also uses `serve()` (with `createHmrFetch()` as its fetch wrapper) rather than `http.createServer()` + `createRequestListener` directly. `REMIX_NODE_HMR` is injected by the node-hmr runner itself. Production (`npm run start`) never sets it, so `trustProxy` stays `false` there — the app's no-trusted-reverse-proxy stance (`X-Client-Ip` from the TCP socket, `app/utils/server-handler.ts`) is preserved. Also reuse `isHmr` for the `emitServerReady`/`disconnect` guards. The full `serve()` options (TLS, `onError`, shutdown) are in `remix-controllers/controllers-and-context.md`.

`server.bun.ts` uses `Bun.serve()`, which has no `trustProxy` option, so under `REMIX_BUN_HMR === '1'` it calls `rewriteTrustedProxyOrigin(request, isHmr)` (`app/utils/hmr-proxy-origin.ts`) to rebuild the request URL from the loopback proxy's `X-Forwarded-Proto`/`X-Forwarded-Host` headers before `handleRequest`. Only the local HMR proxy sets/overwrites those headers; production and plain `npm run dev:bun` leave the request untouched. The helper is guarded by `app/utils/hmr-proxy-origin.test.ts` (disabled pass-through, proto/host rewrite with method/headers/body preserved, malformed headers ignored). #11902 also changed `fetch-proxy` to strip hop-by-hop/`Connection`-listed headers and `Content-Length`, and `request-listener` to reject conflicting HTTP/2 `Host`/`:authority` with a 400 — no app change required.

#### `componentHmr` setup-state rewrite order (fixed upstream in #12290)

**Behavior (since preview release `5af14d52`, #12290):** `rewriteReferences` receives the full setup-variable set as `deferredStateNames`; identifiers inside any nested function (function declaration, function expression, or arrow function) are rewritten even when the setup `let`/`const`/function declaration comes later. Code that runs immediately — top-level setup statements and initializers — still only sees already-initialized state, so the declare-before-use rule remains for that code. Guard: do not add forward declarations for HMR (the old workaround is obsolete). To audit a suspect module, fetch its transformed asset (`/assets/<path>`) and look for bare references in code that runs during setup — every setup-state reference there must be `__s__.name`; nested-function bodies may now reference later declarations.

#### Browser HMR CSP uses same-origin `connect-src 'self'`

**Behavior:** both `hmr.ts` and `hmr.bun.ts` pass `browserHmrChannel: 'fetch'`, so browser HMR is an EventSource at the proxy origin's `/__remix_hmr` path. `security-headers.ts` keeps `connect-src 'self'` for every mode, including `REMIX_NODE_HMR=1` and `REMIX_BUN_HMR=1`; it must not add loopback ports or websocket sources. This also works behind HTTPS/HTTP2 proxies and strict `connect-src 'self'`/`upgrade-insecure-requests` policies. `app/middleware/security-headers.test.ts` pins that HMR env vars and a stray `HMR_EVENT_PORT` do not widen `connect-src`.

**Guard:** do not reintroduce `HMR_EVENT_PORT` or a websocket `connect-src` source; the same-origin fetch-mode mount replaced the old proxy-port EventSource.

#### Browser entry must reload the top frame on `server:update`

`node-hmr` publishes `{ type: 'server:update' }` once a hot server update completes or a restarted child calls `emitServerReady()`. The assets browser HMR client dispatches that event through `import.meta.hot.on('server:update', ...)`; if no module listens, an open page silently keeps stale server-rendered HTML/controller/data output. Browser module updates handled by `componentHmr()` do not cover server-only changes.

Subscribe in the browser entry (`app/assets/entry.tsx`), after the runtime exists:

```ts
import { registerServerUpdateReload } from './server-update.ts'

registerServerUpdateReload(app, import.meta.hot)
```

`app/assets/server-update.ts` waits for `app.ready()` before calling `app.frames.top.reload()`, so a restarted server finishes hydrating before the top frame fetches fresh HTML; reload failures are caught and logged instead of becoming unhandled rejections. Guards: `app/assets/server-update.test.ts` (ordering/no-op/error path) and `app/assets.test.ts` (the entry's asset graph includes the compiled helper carrying `server:update` and `frames.top.reload`).

#### Idle browser HMR streams now heartbeat

Since #12471 (source `0bf53f10`) the parent's browser HMR EventSource writes an SSE `: heartbeat` comment every 30 seconds; the interval is `unref()`'d and cleared when the client closes. That keeps `createFetchProxy()` and other proxies from closing a stream that is quiet for about five minutes (the app's `hmr.ts` proxies through `createFetchProxy`, so this is the production path). Do not add an app-level keepalive or reconnect loop: silence between file changes is expected, and the heartbeat is an SSE comment, not an HMR event.

#### `component-hmr/node` source maps — no local hook

The pre-`9514c0df` app-owned `component-hmr-server.ts` no-source-map hook is retired; `@remix-run/component-hmr` 1.0.3 at that pin precomputes source-map positions and costs ~0.3 s across all app modules, so `hmr.ts` uses `remix/component-hmr/node`. Do not reintroduce a local hook unless the vendor mapper regresses.

#### Smoke-Testing the HMR Loop

- **Restart vs update markers** — a server-module content edit logs `restart <file>` (child re-emits ready); a `.browser.*` edit logs `hmr update <file>` (no restart, event goes to the browser channel). Assert on these to prove which path fired.
- **Chokidar ignores mtime-only `touch` on Linux** (`IN_ATTRIB`, no `IN_MODIFY`) — a real content change is required to trigger a restart. If your smoke test "doesn't restart", that's why.
- **Dev-only IP collapse** — `X-Client-Ip` is the socket address (`client?.address`); under the loopback proxy every dev client is `127.0.0.1`, so `connectionIp()`/`isLocalhost()`-gated logic (rate limiting, the `/callback` localhost guard) cannot distinguish client IPs in HMR mode. Dev-only, expected, no production leak: prod runs `npm run start`, not `hmr.ts`, and the proxy binds loopback only.
- **grep/ss cleanup gotcha** — when killing hmr processes from an agent shell, `pkill -f '<pattern>'` can match and kill your own shell if the literal pattern text is in your command line; use the bracket trick (`pkill -f 'hm[r].ts'`, `pkill -f 'hmr[.]bun[.]ts'`) or kill by PID from `ss -ltnp | grep -oP 'pid=\K\d+'`.

#### Bun HMR smoke test

`npm run hmr:bun` runs `hmr.bun.ts` under Bun (`PORT` default 44100, `APP_PORT` default proxy + 1). The suite covers both the startup conflict and serve/SSE/SIGTERM shutdown when `bun` is installed; `hmr-shutdown.test.ts` also fetches `/` and asserts the SSR `<header>` (the Bun JSX shim regression guard) and `hmr-startup.test.ts` spawn the real scripts. `app/assets.ts` selects `remix/bun-hmr/runtime` when `REMIX_BUN_HMR=1`; `server.bun.ts` uses `remix/bun-hmr/runtime.emitServerReady()` and rewrites the proxied origin. `hmr.bun.ts` uses `createHmrFetch(createHmrReadyFetch, ...)` from `remix/bun-hmr`; the shared helpers live in `hmr-ready.ts` and `hmr-config.ts`. Run `npm run test:bun` to exercise the Bun runtime; ordinary server tests spawn `bun` when available and skip otherwise.

#### When to Use

- Adding or changing the HMR / asset-server / dev-server config in this app, in either `npm run hmr` (Node) or `npm run hmr:bun` (Bun)
- Debugging HMR symptoms: requests hang (ready-gate), proxy returns 500 (`ECONNREFUSED` path), `EADDRINUSE` on the app port (orphan/`HOST` leak), "Failed running server.ts. Waiting for file changes before restarting..." stalls, or browser HMR fails under a strict CSP
- Writing dev-server smoke tests and wondering why a `touch`-only change doesn't restart the server

---

### Bun Runtime Gotchas

**Source:** consolidated from `remix3-build-and-tooling` notes (entrypoint, MIME, pnpm shim, runner, SSR signal, TS scoping, validation)

**Extracted:** 2026-09-19; Bun HMR section added 2026-12-16 at preview release `v0.0.20261217-main-9514c0df` / source `9514c0df` (Bun 1.4.5); Bun 1.5.0 re-check 2026-12-19; previous vendor re-check 2026-12-08 at `v0.0.20261210-main-d0a8767a` / source `d0a8767a`
**Context:** Running this app under Bun (`server.bun.ts`, `test:bun`) and the Node/Bun divergences that don't show up in the Node suite.

#### Entrypoint shares the router and handler

`server.bun.ts` and `server.ts` must share one request pipeline. Bun accepts Fetch handlers directly (no Node adapter), so the only difference is how the trusted socket address is read. Extract the try/catch + `X-Client-Ip` stamping into `createServerHandler(router)`; take the IP from Bun's second `fetch` argument:

```ts
const server = Bun.serve({
  port,
  hostname,
  development: !isProduction,
  ...(isProduction
    ? { tls: { key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') } }
    : {}),
  fetch(request, runtime) {
    return handleRequest(request, runtime.requestIP(request)?.address ?? '')
      .then(toBunCompatibleResponse)
  },
})
```

`server.requestIP()` is the TCP socket address, so `X-Client-Ip` stays unspoofable (see `security-gotchas` → `references/security-gotchas/security-middleware.md`). Bun auto-loads `.env` — no `--env-file` flag.

**Bun 1.5 production default.** Since Bun 1.5, `Bun.serve()` runs in production mode unless the process is started with `--hot`/`--watch` or the server passes an explicit `development` option; setting `NODE_ENV=development` no longer turns development mode on. `server.bun.ts` passes `development: !isProduction`, so `dev:bun` (also `--watch`), `hmr:bun`, and `start:bun` keep their previous modes. Do not drop it: `NODE_ENV` still decides which `.env` files load and the app's `isProduction` branches, but it is no longer the mode switch for `Bun.serve()`. Also, `development: false` no longer implies `reusePort`; this app is single-process and does not rely on it.

#### Bun HMR (`npm run hmr:bun`)

`hmr.bun.ts` runs under Bun and supervises `server.bun.ts` via `@remix-run/bun-hmr` (do not pass `--hot`/`--watch` in `bunArgs`; the runner rejects them). It uses `serve()` from `remix/node-fetch-server` for the loopback proxy, `browserHmrChannel: 'fetch'` to host `/__remix_hmr` same-origin, and `transforms: ['remix/component-hmr/bun-hmr']` for server component HMR. `run()` injects `REMIX_BUN_HMR=1` into the child; `app/assets.ts` branches on `REMIX_NODE_HMR` vs `REMIX_BUN_HMR` to import `remix/node-hmr/runtime` or `remix/bun-hmr/runtime`, and `server.bun.ts` emits `emitServerReady()` after `Bun.serve()` and shuts down on IPC `disconnect`. `Bun.serve()` has no `trustProxy`, so `server.bun.ts` calls `rewriteTrustedProxyOrigin()` (`app/utils/hmr-proxy-origin.ts`, guarded by its test) to rebuild the request URL from `X-Forwarded-Proto`/`X-Forwarded-Host` set by `createFetchProxy({ xForwardedHeaders: true })`; without it same-origin CSRF/redirect checks see the child port instead of the proxy port. The child logs the proxy port via `HMR_PROXY_PORT`. `hmr-shutdown.test.ts` (which also asserts the `/` SSR header renders) and `hmr-startup.test.ts` spawn `hmr.bun.ts` when `bun` is installed (skipped otherwise; under `test:bun` `process.execPath` is Bun).

**Bun automatic JSX import bypasses the HMR loader (root fragments vanish).** `@remix-run/bun-hmr`'s module loader rewrites static imports in its source transform, but Bun's automatic JSX transform injects `import ... from "<jsxImportSource>/jsx-runtime"` *after* that transform. The injected import resolves natively and loads a second copy of `@remix-run/component`, so JSX's `Fragment` is not identity-equal to the server renderer's `Fragment`; the renderer treats it as an ordinary component that returns null, and any component whose root is a fragment disappears — notably `MainNav`, so `hmr:bun` renders pages with no navbar. The app works around it by passing `bunArgs: ['--tsconfig-override', path.join(import.meta.dirname, 'tsconfig.bun-hmr.json')]`; that override sets `jsxImportSource: "./scripts/bun-hmr-jsx"` whose `jsx-runtime.ts` imports `remix/component/jsx-runtime` through `globalThis.__remixBunHmrLoader.createMeta(...).__import(...)`, keeping one module graph (source maps and the component-hmr transform stay untouched). The override affects only the supervised child's Bun TSX compile; browser assets still compile from `tsconfig.json`. Guarded by the home-page `<header>` assertion in `hmr-shutdown.test.ts`; remove the shim if upstream makes the injected JSX import loader-aware.

#### `FastResponse` must be materialized at the Bun boundary

`FastResponse` from `remix/node-fetch-server` (#12510) inherits `Response.prototype`, so `instanceof Response` is true, but `Bun.serve()` rejects the wrapper:

```
error: Expected a Response object, but received 'FastResponse { ... }'
```

Bun then serves its development fallback page with status 200. Node's `serve()` writes `FastResponse` directly, so keep `FastResponse` in the route helpers (PDF downloads, `/metrics`) and adapt only at the Bun entry via `app/utils/bun-response.ts`:

```ts
export function toBunCompatibleResponse(response: Response): Response {
  if (!(response instanceof FastResponse)) return response
  return new Response(response.body, response)
}
```

`new Response(response.body, response)` materializes the lazy native response and preserves status, headers, and streaming. Guarded by `app/utils/bun-response.test.ts`; `server-startup.test.ts` fetches `/metrics` through the Bun entry under `npm run test:bun`.

Node-side, `securityHeaders()`, `fastResponseCsp()`, and `requestId()` mutate a `FastResponse`'s headers in place instead of rebuilding it, and `/metrics` also bypasses `session()`/`loadAuth()`/`skipCsrf()` through `exceptMetrics()`: the session middleware rebuilds any response whose `Set-Cookie` it appends, which would materialize the wrapper before either server entry sees it.

#### Shutdown must mirror the Node entry

`Bun.serve()`'s `server.stop()` already closes idle keep-alive connections and waits for in-flight requests, but it has no timeout or second-signal escalation. `server.bun.ts` mirrors `server.ts`: `SHUTDOWN_TIMEOUT_MS = 10_000`, a timer calls `server.stop(true)`, a second `SIGINT`/`SIGTERM` calls `server.stop(true)` immediately, and cleanup failures exit 1. `server.stop(true)` terminates in-flight requests and closes websockets. Keep the two entries in sync; `server-startup.test.ts` covers both entries (the Node case skips under Bun and the Bun case skips under Node), each asserting GET `/` → 200, SIGTERM → exit 0, and `[shutdown] SIGTERM: draining connections`.

#### `File` appends `;charset=utf-8`

```js
new File(['x'], 'a.txt', { type: 'text/plain' }).type
// node: "text/plain"    bun: "text/plain;charset=utf-8"
```

An exact-match allowlist (`ALLOWED_MIME_TYPES.has(file.type)`) then rejects valid uploads with `Dateityp nicht erlaubt.`

Compare the media type only and store the normalized value:

```ts
import { ContentType } from 'remix/headers/content-type'

export function normalizeMimeType(mime: string): string {
  return ContentType.from(mime).mediaType?.toLowerCase() ?? ''
}
```

`ContentType.from()` is browser-safe (usable from `app/utils/upload-validation.ts`), handles quoted/parameterized values (#11901), and preserves the media type's case — lower-case it here. Keep the client-safe validator and `app/middleware/uploads.ts` in sync.

#### `bun run <bin>` silently runs Node in pnpm projects

pnpm generates `node_modules/.bin/<bin>` as a `/bin/sh` shim ending in `exec node <entry> "$@"`. Bun runs the shim as a shell script, which hands off to Node, so `process.versions.bun` is undefined and every `IS_BUN` branch stays off — silently, with no error.

Force the runtime or bypass the shim:

```sh
bun --bun run <bin> <args>              # force Bun through the shim
bun node_modules/<pkg>/dist/<cli>.js    # invoke the real entry
```

Find the real entry in the package's `package.json` `bin` field. `bunx <bin>` resolves the same shims and is affected. A `bun run <script>` whose own command is `bun …` is fine; the trap is the resolved-bin shim.

Detection: the target prints a Node version, `process.versions.bun` is undefined, or a Bun-specific branch doesn't fire (e.g. `@remix-run/test`'s `IS_BUN` skips the Node coverage loader).

#### `test:bun` must call the remix dist CLI directly

```jsonc
"test:bun": "NODE_ENV=test bun node_modules/remix/dist/cli-entry.js test"
```

Plain `bun run remix test` goes through the pnpm shim and runs the whole suite under Node; the tell is Node's `module.register()` DEP0205 warning and `IS_BUN === false`. `bun --bun run remix test` also works.

`@remix-run/test` is Bun-aware (`src/lib/runtime.ts`: `IS_BUN = typeof process.versions.bun === 'string'`): native Bun `Glob` for discovery (pnpm symlink cycles), `importModule()` skips `@remix-run/node-tsx` (Node APIs that fail in Bun if statically imported), and the Node V8 coverage loader is skipped — `--coverage` is not meaningful under Bun. Browser and e2e tests work under Bun, but upstream #12492 scopes its Bun scripts to server + e2e (`--type server --type e2e`); this app's `test:bun` follows that, leaving the browser suite to Node (`npm run test:browser`). E2E remains in the Bun job and Playwright needs no adjustment.

**Bun 1.5 test changes are unreachable here.** Bun 1.5 made async `.resolves`/`.rejects`/async `toThrow` return promises that must be awaited, hoisted `vi.mock()`/`jest.mock()`, and made `"vitest"` imports behave like Vitest. Those rules apply to tests importing `bun:test` or `vitest`; this app uses `remix/test` + `remix/assert` (and `assert.rejects` calls are already awaited), with no vitest/jest imports. Re-checked at Bun 1.5.0: server-startup and both Bun HMR tests pass (3 pass; the 3 Node-entry cases skip under Bun), a browser file also runs under Bun (ThemeToggle 22/22 on Chromium + Firefox), and `test:bun` is green at Bun 1.5.0.

#### SSR `handle.signal` is not an `AbortSignal`

`@remix-run/component`'s server runtime gives every component `signal: ssrSignal`, a frozen plain object (`dist/server/stream.js`), not an `AbortSignal`. Registering `handle.frame.addEventListener(type, fn, { signal: handle.signal })` during SSR throws `TypeError: Type error` under Bun. Node duck-types the shape (it exposes `aborted` plus no-op `addEventListener`), so the Node suite stays green on unguarded code.

Frame/DOM reload events only fire in the browser, so register them after the client commit with `handle.queueTask`. A queued task is a no-op during SSR, so it replaces the `typeof document` guard:

```ts
handle.queueTask(() => {
  handle.frame.addEventListener('reloadComplete', reloadFromFrame, { signal: handle.signal })
})
```

Keep `handle.signal` on the registration for teardown: a disposed entry removes its listeners; the task's own abort signal is for work that should also stop on the next render. Use `typeof document !== 'undefined'` only for **render-time** DOM reads that need a server fallback (for example `if (typeof document === 'undefined') return null`) — not to register listeners, observers, `matchMedia`, or `EventSource` in setup. The guide (ch. 05 §"DOM work with ref and queueTask") says to schedule browser-only setup after the commit; setup-time registration is what the frozen `handle.signal` stub punishes under Bun. `render()` in `remix/component/test` calls `root.flush()`, which drains queued tasks, so a browser test that clicks immediately after mounting still observes the listener.

Audit with:

```sh
rg -n "if \(typeof (document|window) !== 'undefined'\)" app --glob '!*.test.*'
```

Every remaining hit in a `clientEntry` setup body should either move into `handle.queueTask` or be a render-time fallback; `handle.frame.addEventListener` counts too. The 2026-11-14 §04 pass converted the nav/sidebar toggles, appointment grid, lists editor, uploads dropzone and bulk actions, confirm dialog, grid announcer, and message composer this way.

Sweep every `addEventListener(..., { signal: handle.signal })` that can run during SSR. Typecheck and Node tests cannot catch it: `Handle.signal` is declared `AbortSignal`, and Node accepts the real `ssrSignal`. Run the server render under Bun — `renderToString()` executes a `clientEntry`'s setup body during SSR, so a server test rendering the entry goes red under `test:bun` when the registration is still in setup:

```tsx
// app/actions/lists/public/lists-search.test.tsx
import { renderToString } from 'remix/component/server'

it('server-renders without registering frame listeners', async () => {
  let html = await renderToString(<ListsSearch />)
  assert.ok(html.length > 0)
})
```

Confirmed at Bun 1.4.3 / Node 26.12.0: `handle.frame` is a real `TypedEventTarget`, and Node accepts that exact frozen object while rejecting `Object.freeze({})`.

#### Scope `@types/bun` in a dedicated TypeScript program

Bun's global `fetch` type requires `preconnect`, so putting `"bun"` in the main program breaks every test that mocks `fetch` (`TS2322 … Property 'preconnect' is missing`).

- `tsconfig.json`: keep `types: ["node", "remix/assets/types/hmr"]`; add `"exclude": ["server.bun.ts"]`.
- `tsconfig.bun.json`: `extends` the base, `types: ["node", "bun", …]`, `files: ["server.bun.ts"]`.
- `typecheck`: `tsc --noEmit && tsc -p tsconfig.bun.json --noEmit`.
- `typecheck:bun` (opt-in): `bun check && bun check -p tsconfig.bun.json`.

`bun check` (Bun ≥ 1.4.3) uses the TypeScript 7 checker on all cores and reads the same programs; it matches `tsc --noEmit` (including `noUncheckedIndexedAccess`), runs ~1.4s vs ~16s for two `tsc` runs, only checks, exits `1` on errors (tsc exits `2`), and exits non-zero on an empty program. Keep Node-first `typecheck` as the default. Since Bun 1.5, `bun check` follows TypeScript 7.1 (matching the app's `typescript` 7.1.2) and defaults `target` to `es2026`; this app sets `target: ESNext` and neither `incremental` nor `composite`, so Bun writes no `tsconfig.bun-check.tsbuildinfo`. `@types/bun` is bumped to 1.5.0 to match the installed Bun 1.5.0 runtime.

**Bun 1.5 built-in commands yield to package scripts.** Bun 1.5 exposes built-in `bun lint`/`bun fmt`/`bun check`/`bun compile`, but an existing package script with the same name wins: `bun lint` here executes the `lint` script (oxlint + theme conformance) and appends extra CLI flags to that shell command. `bun check` runs the built-in because there is no `check` script, and `bun fmt` runs the built-in because the script is named `format`. Pass `--no-script` (for example, `bun lint --no-script`) to force the built-in tool. The repo keeps oxlint/oxfmt as the canonical Node-first commands for CI.

**Bun's global `File` rejects vendor structural file types.** Bun merges its own `File` (which adds `image()`) onto the DOM `File`, so `FileLike = File` in `remix/file-storage` rejects the streaming `FileUpload` even though the runtime only reads `name`/`type`/`size`/`stream()`:

```text
app/middleware/upload-files.ts(113,32): error TS2741:
Property 'image' is missing in type 'FileUpload' but required in type 'File'.
```

The main program accepts the same call; only the Bun program fails. Diagnose the two programs separately (`npm run typecheck` runs the Bun program only after the first passes, with no program label) by running `./node_modules/.bin/tsc -p tsconfig.bun.json --noEmit` directly. Fix with a narrow, commented cast at the storage boundary:

```ts
// Bun's global `File` adds `image()`; the backend only reads metadata and
// `stream()`, so the structural mismatch is type-level only.
await storage.set(key, upload as unknown as File)
```

Do not widen `FileUpload`, edit vendor types, or add `"bun"` to the main program.

#### Validation result

Under Bun the suites match Node (server/browser/e2e all green; ~8% faster in the 2026-09-24 run). Re-checked on Bun 1.5.0 / Node 26.15.0 (2026-12-19): `npm run typecheck` and `npm run typecheck:bun` clean, focused Bun server-startup/HMR tests 3/3 with Node-only skips, ThemeToggle browser test 22/22 under Chromium + Firefox, and `test:bun` green. Keep pnpm for installs: it is what the scripts, Dockerfile, and CI use. The old blocker — `bun install` choking on the `remix@github:…#path:packages/remix` lockfile entry and 404ing — is historical. Since the 2026-11-04 preview-release migration the package specs are plain `https://github.com/remix-run/previews/releases/download/<tag>/*.tgz` URLs (the 2026-11-03 retained-tarball form resolved cleanly with `bun install --dry-run --lockfile-only`, Bun 1.4.4); re-verify the release-asset form before switching the install workflow. The supported path is still `pnpm install`.

---

## Upstream Dependency Change Impact Analysis

**Source:** `remix-upstream-dependency-analysis`

**Extracted:** 2026-07-10
**Re-validated:** 2026-12-19 against preview release `v0.0.20261218-main-b6da231c` / source `b6da231c`; the retained-tarball and `github:…#preview/main&path:` flows below are historical.
**Context:** A project pins a dependency to a preview build — `remix-run/previews` release asset tarballs since #12174, retained `t/<sha>/<pkg>.tgz` tarballs since #12126, or the old `github:owner/repo#branch&path:subdir` layout — and upstream commits land. Need to determine whether updating the dependency would break the project.

### Problem

When a dependency is pinned to a GitHub branch (e.g. `"remix": "github:remix-run/remix#preview/main&path:packages/remix"`) or to preview release/tarball URLs, upstream changes are opaque — a floating `npm update`/`pnpm update` fetches the branch tip, while a release pin silently ages and its assets can be pruned. You need to know:

- What commits landed upstream
- Whether any of them change APIs your project uses
- Whether updating would introduce breakage

### Solution

Trace the chain from upstream changes to project impact:

1. **Find the pinned build** in the lockfile:
   - current release pin: `https://github.com/remix-run/previews/releases/download/<tag>/<pkg>.tgz`
   - historical retained-tarball pin: `https://raw.githubusercontent.com/remix-run/remix/preview/main/t/<source-sha-8>/<pkg>.tgz`
   - old branch pin (historical): `https://codeload.github.com/.../<build-commit>#path:...`

2. **Fetch upstream changes** and compare. For a release pin, extract the
   8-hex source suffix from the tag (the release body also links the full
   commit) and use the source commit; the GitHub commits API accepts the short
   SHA:
   ```bash
   git fetch upstream-branch
   git log <pinned-source>..origin/<branch>
   ```

3. **Diff the relevant source** between pinned and latest:
   ```bash
   git diff --stat <pinned-source>..<latest-source> -- packages/<dep>/
   ```
   For an old tarball that is no longer installed, extract it
   (`tar -xzOf <pkg>.tgz package/src/...`) or diff from a clone.

4. **Check each changed API** against your codebase:
   ```bash
   grep -r "affectedApi|changedFunction" app/
   ```

4b. **Audit code that shadows a changed vendor default.** If the app replaces a default the changed package exports (`run({ resolveFrame })` shadows `defaultResolveFrame`), the upstream fix never reaches it — diff the override against the new default and port the change. #11938 changed `getRequestBody` in `packages/component/src/runtime/run.ts` and `packages/spa/src/lib/spa.ts`; `app/assets/frame-response.browser.tsx` had to be re-synced by hand. Since #12249 the default itself is exported: prefer `defaultResolveFrame(src, options, { fetch, commit })` over copying its request/redirect/stream logic. The `fetch` callback can return a cached `Response` (the one-shot warm-cache case) and `commit` wraps rendering for view transitions; the callback is keyed by response identity, so return that response unchanged. **The app now takes this path**: `frame-response.browser.tsx` delegates request construction and keeps only the `fetch` override (`X-Agent-Prefill`, `cache: 'no-store'`) plus `classifyFrameResponse`; `frame-prefetch.browser.ts` delegates to `defaultPrefetch` and keeps only its `fetch`/`processFrame` overrides. The shadowed-default audit therefore no longer covers request encoding or prefetch parsing — re-check the **policy diffs** (`classifyFrameResponse` outcomes, prefill one-shot semantics, asset-hint rules) on a bump. A `defaultResolveFrame` rejection (5xx/non-HTML 3xx/4xx) happens *before* the app sees the response and carries only status/statusText; the app captures the response in its `fetch` override and reclassifies it. Do not parse the error message.

    Overrides can be **partial**. `run({ prefetch })` replaces only the fetch function; `startPrefetching(signal, override)` still installs the intent/viewport listeners and calls that override. That is why #12256/#12286's viewport scroll-settle and hidden-tab pause reached this app even though `prefetchFrame()` delegates to `defaultPrefetch` and only overrides its `fetch`/`processFrame` hooks. Map the listener/observer half separately from the overridden function. Observer behavior must be verified against the real `run()` — `render()` never boots the prefetch listeners, so it needs an e2e case (`app/actions/admin/admin-lists-prefetch.test.e2e.ts`, `app/actions/client/clients-prefetch.test.e2e.ts`).

4c. **Prefer a new vendor built-in over an app-owned workaround — but audit the gaps.** When a bump adds a first-party implementation of something the app built itself, grep production call sites before keeping the workaround. Custom options exercised only by the workaround's own tests are not requirements. Compare the remaining gaps — observer margins, event semantics, fallback requirements, named-frame behavior — migrate only the production usage, then delete the workaround and its unit/browser tests, keeping one app-level integration e2e for the wiring. This removes the old client entry/import map/serialized-props cost instead of layering two implementations.

    Example: #12229's `<Frame loading="lazy">` replaced the then-removed custom `LazyFrame`. The custom `rootMargin`/`pauseAnimationsWhenInactive` options had no production call sites, so the 204-line entry and its 331-line browser suite were deleted; `lazy-frames.test.e2e.ts` still guards the deferral contract. A smaller scoped `app/ui/lazy-frame.browser.tsx` was later reintroduced (2026-12-08) only for the recent-activity fan-out where a list would otherwise mount a Frame and `FrameFallback` per row; the built-in `loading="lazy"` remains the default. Preserve app-specific traps the built-in does not encode — here `name` remains load-bearing for the sub-frame 401 path.

5. **Verify with typecheck + tests:**
   ```bash
   npm run typecheck
   npm test
   ```

**Blame triage:** before blaming a bump for a failing test, prove it — see § When a bump breaks a test.

### When a bump breaks a test {#regression-triage}

**Reproduce on both pins before reading any source.** pnpm keeps the previous pin's virtual-store tree (§"Keep the lock" in `docs/pnpm-remix-preview-installs.md`), so the old build is still on disk. Repoint the top-level `remix` link — its own `node_modules/@remix-run/*` symlinks pull in the whole old tree — rerun the failing test, then restore it:

```bash
ORIG=$(readlink node_modules/remix)
ln -sfn .pnpm/remix@<old-pin-dir>/node_modules/remix node_modules/remix
NODE_ENV=test node node_modules/remix/dist/cli-entry.js test <file> --only '<test name>'
ln -sfn "$ORIG" node_modules/remix && readlink node_modules/remix   # must be the current pin
```

Old/new flips the result → the bump introduced the change; identical on both → app-side. Restore the link before doing anything else: any test run in the window silently uses the old build, and a forgotten link makes later debugging lie.

**Pick the old pin's dir.** `ls -d node_modules/.pnpm/remix@*` prints each pin's tag prefix (long names are truncated after ~55 chars with a hash). For a package whose own dir name lost the tag (`@remix-run+component@…v0.2026111_<hash>`), resolve it through a pin's tree: `readlink -f node_modules/.pnpm/remix@<dir>/node_modules/@remix-run/component`.

**Get the commit range.** `curl -sS https://api.github.com/repos/remix-run/remix/compare/<old>...<new>` lists commits and touched files; run it in one shell call into `node -e`. The JSON exceeds the `web_fetch` 100 KB cap and comes back truncated (invalid JSON). A package whose `src`/`dist` are identical but whose `package.json` dependency URLs changed has no source delta — don't report it as touched.

**Diff the installed trees without erasing the result.** Every `diff -rq` line contains `/node_modules/`, so `diff -rq … | grep -v node_modules` drops *all* of them and reads as "no diff" — in this repo it hid the `render-middleware` and `fetch-router` changes behind the #12153 regression. Use `diff -rq --exclude=node_modules <old>/src <new>/src`, or resolve both with `readlink -f` and don't filter.

**Then diff the runner:** `git diff --stat <old> <new> -- packages/test packages/cli`. If that subsystem is unchanged and both pins reproduce the failure, the regression is app-side — the `document.dispatchEvent` failure here predated the bump.

**Classify it in the pin record.** A patch changeset plus README/guide wording is still a compatibility change for apps that relied on timing: #12153 makes `render()` complete the shell before returning, which turned an accidental ordering (the session save cleared the flash before an inlined frame read it) into a duplicate banner. Fix the implicit dependency rather than pinning back, and record old→new behavior in `docs/remix-pin-history.md` plus the owning learned delta.

**Close the docs/regression loop after the bump lands.** A green install does not finish the bump:

- `refreshPinDocs()` now refreshes the mechanical `Current range summary: N commits.` count alongside the `Current pin` endpoint; the prose bullets below it stay editorial. If `update:remix -- --verify` still aborts at `analysis doc check`, fix the line shape or the `Current install`/`Current pin` fields named in the error, then rerun `npm run update:remix -- --verify` — no reinstall is needed.
- Re-grep version-pinned line anchors in learned deltas for every touched package. Line numbers drift even when behavior and exports do not:
  ```bash
  grep -RIn --exclude-dir=node_modules \
    -E '@remix-run/assets[^` ]*:[0-9]+|asset-server\.(ts|js):[0-9]+' \
    .opencode/skills/learned
  ```
  Re-locate the exact error string or symbol in the installed `src/` and `dist/` trees. #12469 moved the HMR fingerprint guard from `dist/lib/asset-server.js:820` to `:811` and `src/lib/asset-server.ts:1334` to `:1342`.
- Add a focused regression test for any new observable contract. #12469 added `Content-Length` on asset `200`/`HEAD` responses and `Cache-Control` on `304`; `app/assets.test.ts` now checks emitted byte length, HEAD parity, and the 304 cache-policy echo.
- **Test the reachable seam when the upstream path is not reachable.** A vendor fix can be real while the app cannot reproduce its exact trigger: `fetch` strips `#fragment`, the fixed signal is internal, or the event only fires in a private runtime branch. Do not force an e2e that navigates away or asserts a vacuous outcome. Identify the app-owned boundary that carries the state (a response header, frame handle, resolver override, or abort signal) and pin that boundary; if the runtime contract itself is the subject, add a browser test with the synthetic `Response`/URL shape the runtime accepts (see the vendor model tests) and record why the e2e is unreachable. In the `d0a8767a` bump, the hash-redirect e2e was unreachable because `defaultResolveFrame`'s `fetch` drops fragments; `app/middleware/frame-redirect.test.ts` pins `X-Remix-Redirect-To` carrying the hash, while the runtime redirect path stays covered by the vendor model test.
- Diff every file the app forked from the CLI template when `@remix-run/cli` moves. The app owns `hmr.ts`, whose startup/shutdown is a manual port of `template/hmr.ts` with app-only divergences (`HOST`, `createHmrFetch` timeout, and same-origin fetch-mode event mounting instead of a separate `hmrEventServer`), so template fixes never install with the pin. Compare `node_modules/.pnpm/@remix-run+cli@*/node_modules/@remix-run/cli/template/hmr.ts` against `hmr.ts`; #12472 is the current example (listen before `run()`, optional runner on shutdown), `hmr-startup.test.ts` guards the ordering, and `hmr.bun.ts` follows the same shape with `@remix-run/bun-hmr`.
- Keep `docs/remix-pin-history.md` insertable: all dated entries must stay above `**Pin history (newest first).**`, with the newest table row below the table header. Without that marker, `insertPinHistoryEntry()` appends the next entry after the table instead of into the history section.

Key focus areas when reviewing diffs:
- **New opaque types** — classes hiding previously public internals (e.g. `RoutePattern` making `.pathname` opaque)
- **Changed default behavior** — cookie codecs, encoding, serialization
- **New runtime validation** — a helper that now throws on invalid input can turn an existing unchecked `as` cast at a boundary into a 500; audit the cast adapters that feed it before updating (see `typescript-gotchas` → `dev-gotchas/references/typescript-gotchas/testable-imports-and-adapters.md`)
- **New features** — generally safe but may need opt-in adoption
- **Renamed exports** — look for `renamed|moved|deleted` in changelogs

### Current pin and history

Current install: `remix` 3.5.0 / `@remix-run/ui` 0.16.0 / `@remix-run/component` 1.5.0 / `component-hmr` 1.1.0 at preview release `v0.0.20261221-main-9ab112e2` (source `9ab112e2`). The two `package.json` specs are the release asset URLs; the lock has 282 release tarball refs at that tag.

Current pin: `4d083615` → `9ab112e2` (1 commit).

Current range summary: 1 commit.

- **#12330** (`fetch-router`, `remix` guides/READMEs): adds opt-in `errorHandler(error, context)` to `createRouter()` for errors thrown by route actions, action middleware, `defaultHandler`, and custom matchers; it runs inside router middleware and its response passes back through the normal middleware pipeline. Errors from router middleware, aborted requests, and `errorHandler` itself still reject `router.fetch()`. Also fixes stored `defaultHandler` typing with `NoInfer`, refreshes the fetch-router README, and updates guides 02/03/14 plus `INDEX.md` ranges.
- Installed-tree diff: all 282 lock refs move to `v0.0.20261221-main-9ab112e2`; package versions are unchanged (`remix` 3.5.0 / `@remix-run/ui` 0.16.0 / `@remix-run/component` 1.5.0 / `component-hmr` 1.1.0). Of 56 installed package trees, 19 are byte-identical, 35 differ only in `package.json` asset URLs, `fetch-router` changes 6 files (`src`/`dist` `lib/router.*` and `README.md`), and `remix` changes 6 files (`INDEX.md`, guides 02/03/14, `src/fetch-router/README.md`). No other runtime `src`/`dist` files changed.

App state: prefetch/resolve hooks delegate to the vendor defaults (`app/assets/frame-response.browser.tsx`, `app/assets/frame-prefetch.browser.ts`). `run({ prefetch })` in `app/assets/entry.tsx` calls the app's `prefetchFrame()`, which delegates to `defaultPrefetch(src, options, { fetch, processFrame })`; the #12552 listener and named-frame lifecycle fixes therefore reach the app without production wiring. The app's `fetch` override deliberately deletes `init.signal` and checks `callerSignal.aborted` before caching, so a target-unmount caller abort prevents a stale warm from being claimed while keeping the shared response body readable for a navigation that is already consuming it (#12277 guard). The #12553/#12546 mixin and abort paths are exercised by the app's `on()` handlers, `ref()` callbacks, `handle.signal` abort listeners, and custom `createMixin()` (`app/actions/lists/public/lists-drag-mixin.ts`, now returned by `ListsDragController[toMixin]()`); both changes are internal (allocation and retention) and behavior-compatible, so no production wiring or guard is required. The #12567 `toMixin`/`Mixable` protocol is adopted by `ListsDragController` (`app/actions/lists/public/lists-drag.ts`): the stateful class is constructed once in `ListsClient` and passed directly as `ListsView.drag: Mixable<HTMLElement>`; its `[toMixin]()` returns the browser-only host-wiring descriptor, and `wireListsDragHost` stays exported for the browser guard. The scoped admin-lists grid ⇄ editor swap uses the commit hook; no production code passes a `clientEntry()` as a prop/child, uses `handle.context` from serialized props, or builds `css()` at-rules through descriptors; `SuperHeaders` call sites assign typed headers and replace `setCookie` arrays rather than using the removed traps; `server.ts` starts through `serve()`; browser tests use `t.waitFor()` and property/accessor mocks. The #12524 autocomplete change is additive: the app imports `@remix-run/ui/autocomplete` in `app/ui/appointment-title-autocomplete.browser.tsx`, `app/ui/filter-autocomplete.browser.tsx`, and `app/actions/lists/public/lists-view.tsx` (controlled values resynced from `defaultValue` across frame reloads), imports no `@remix-run/ui/popover` directly, and passes no `ignoreOutsideClick` option, so no production wiring change is required. The #12535 change is docs-only: the app already emits one shared `@layer rmx` block and keeps `!important` only on the documented load-bearing overrides, so the corrected guide now matches the installed runtime and app behavior; no production source change is required. `hmr.ts` adopted `serve()` from #12558 with async `shutdown()` (awaiting `stop(true)` then `hmrRunner.close()`), preserving `configuredPort`, custom event/app ports, `HOST: '127.0.0.1'`, a 503-before-fetch guard, and the bounded `createHmrFetch` readiness wrapper while passing `hmrProxyServer.port` to the child. The #12559 graceful-shutdown fix lets `hmrRunner.close()` finish on SIGINT/SIGTERM; new `hmr-shutdown.test.ts` guards ephemeral-port serving, SIGTERM exit 0, and port release (while `hmr-startup.test.ts` covers occupied-port startup). The component README changes are docs-only: the queueTask audit found no render-queued async prop-keyed work in `app/`, and the non-blocking-Frame audit found no essential no-JS content hidden in `<template>` (fallbacks carry noscript copy or are hidden/JS-only). The #12561 406 response body is guarded both directly (`app/middleware/compression-vary.test.ts`) and through the installed `compression()` middleware (`app/middleware/compression.test.ts`); #12562 is unreachable because `app/middleware/skip-csrf.ts` passes a function origin resolver (its `/i` Cloudflare regex is non-stateful); #12563 preserves the existing `staticFiles('./public')` escape checks, and the follow-up fixed the mirrored pre-fix `startsWith('..')` false negative in the app's `app/storage.ts` `isInside()` public-directory guard (`app/storage.test.ts`), with the same containment rule in `scripts/skills-sync-lib.ts` (`scripts/skills-sync-lib.test.ts`). The #12557 link-only rule reaches the app through `defaultPrefetch`: `prefetchFrame`'s `processFrame` now receives only link elements in `context.assets`; the app's standalone 4xx fragment fallback (`prefetchFrameAssets`) was updated to parse only `link[href]`/`<template>` and skip `<script src>`, while `prefetchFrameAssetElements` retains explicit script selection for a custom hook. `app/assets/frame-asset-prefetch.test.browser.ts` guards both paths. #12564 changes only the test assertion library, and #12565 is unreachable because the app is `"type": "module"` with no CommonJS TypeScript modules. For #12543 the app now mounts fetch-mode browser HMR same-origin on the dev proxy at `/__remix_hmr` (default `browserHmrChannel: 'fetch'`), so there is no separate `hmrEventServer`/`HMR_EVENT_PORT` or CSP port exception; `hmr.ts` calls `createHmrFetch(createHmrReadyFetch, runner, proxyFetch, ...)`, serves `hmrRunner.fetch(request)` before the readiness gate, and stops only the proxy then the runner. The follow-up also wired the #12502 `bun-hmr` package: `npm run hmr:bun` runs `hmr.bun.ts` (`transforms: ['remix/component-hmr/bun-hmr']`, same-origin fetch mode), `app/assets.ts` selects `remix/bun-hmr/runtime` when `REMIX_BUN_HMR=1`, `server.bun.ts` emits server ready, exits on disconnect, logs the proxy port, and rebuilds the request URL from trusted forwarded headers via `rewriteTrustedProxyOrigin()` (`app/utils/hmr-proxy-origin.ts`, because `Bun.serve()` has no `trustProxy`). `hmr-shutdown.test.ts`/`hmr-startup.test.ts` guard both Node and Bun scripts, and `app/utils/hmr-proxy-origin.test.ts` covers origin rewriting. The #12569/#12570/#12571/#12572 HMR fixes are dev-only internals reached via `remix/component-hmr/node`, `remix/component-hmr/bun-hmr`, `remix/node-hmr`, and `remix/bun-hmr`; #12519/#12566/#12568/#12573 need no app action. The previous `39339fae` bump needed no production source change: #12596 is internal `@remix-run/component` client-rendering scripting work in `vdom.ts`/`vnode.ts` with unchanged public APIs and a patch changeset. The `b6da231c` bump needed no production source change either: #12597 is docs/guides-only, and the newly authored chapter 12 was re-audited against the app's cookie/session/auth/CSRF/CSP seams (`app/middleware/{session,auth,skip-csrf,root}.ts`, `app/actions/auth/**`) with no drift found. This `de73497a` bump needs no production source change: #12609 is guides/docs-only (chapter 16 authored, chapter 01 quickstart consolidated) and #12608 is test-only and excluded from published tarballs. Chapter 16 was re-audited against the app: `remix.json` is loaded through `loadConfig()` and spread into `createAssetServer()` (`app/assets.ts`); `app/routes.ts` and `app/actions/**` controller ownership match `remix routes`/`doctor`; `scripts/db.ts` calls `runRemix()`; and `tsconfig.json` matches the guide's `node-tsx` block while the app intentionally carries a separate `tsconfig.bun.json`. This `4d083615` bump needs no production source change: #12612 and #12613 are guides/READMEs-only (chapter 14 authored; guides 01/03 drop Deno; `INDEX.md` ranges updated). Chapter 14 was re-audited against the error/cancellation seams (`server.ts`, `server.bun.ts`, `app/utils/server-handler.ts`, `app/middleware/{root,api-errors,request-timeout,query-abort}.ts`, `app/assets/{entry,frame-response.browser}.tsx`, and `handle.signal` consumers); the remaining deviations (pre-shell render failures logged by both render and server hooks, in-slot frame recovery card, unused `app.ready()`) are recorded in `docs/guide-skill-coverage.md`. This `9ab112e2` bump itself needed no production source change, and the same-day follow-up adopted its two router features: `app/router.ts` now wires named `defaultHandler: notFound` (`app/ui/not-found-page.tsx`) and `errorHandler: serverError` (`app/ui/server-error-page.tsx`), each typed with only the context values it uses instead of `AppContext` (avoiding the circular reference the stored-handler `NoInfer` fix enables). `serverError` renders the app-styled 500 document or frame fragment for route action, action middleware, `defaultHandler`, and custom matcher throws, logs once via `console.error`, and rethrows `/api/*` failures so `apiJsonErrors()` keeps its JSON body, request id, and structured log. Router middleware throws, pre-shell render failures, aborts, and `errorHandler` throws still reach `handleServerError()` / Bun's catch; the browser frame resolver keeps its in-slot 5xx recovery card. Guard: `app/ui/server-error-page.test.tsx`. Deliberate deviations remain: `SameSite=Strict` on the session cookie, no OAuth/OIDC provider, no `cop()`/`cors()`, and the Bearer-token API authenticates via `apiTokenAuth()` outside `auth({ schemes })`.

Per-bump records (build/source pairs, PR ranges, runtime deltas, app-clearance notes, verification) live in [`docs/remix-pin-history.md`](../../../../../../docs/remix-pin-history.md). The chapter-to-skill registry is [`docs/guide-skill-coverage.md`](../../../../../../docs/guide-skill-coverage.md). Operational pnpm recipes are in [`docs/pnpm-remix-preview-installs.md`](../../../../../../docs/pnpm-remix-preview-installs.md) (current release-asset flow); old `github:…#path:` recipes are in [`docs/history/pnpm-git-hosted-installs.md`](../../../../../../docs/history/pnpm-git-hosted-installs.md).

### Preview release assets (2026-11-04+)

Since #12174 the app pins the two tarball assets from the latest
`remix-run/previews` main release, not `t/preview.json` or
`github:…#branch&path:`. Each `main` commit gets a release tagged
`v0.0.<date>-main-<source-sha-8>` since #12319 (older builds use
`v0.<date>.<counter>-main-<sha>`; main builds used counter `0`); every package
tarball rewrites its `@remix-run/*` dependencies to the same release's asset
URLs, so the lock stays content-addressed and one build cannot drift from
another. Both tag shapes are parsed by `scripts/preview-release-tag.ts`.

- Resolve the latest main release with
  `GET https://api.github.com/repos/remix-run/previews/releases/latest` (PR
  previews are prereleases and are skipped); validate the tag's 8-hex suffix and
  both asset URLs.
- Since #12311 main preview releases are retained for 30 days (the latest
  publication is kept indefinitely), so an old lock's release URL can 404 after
  retention. Refresh before then; `remix:pin:check` warns at 25 days.
- The older retained-tarball flow (`preview/main` + `t/preview.json`) is frozen
  at `t/1bb19a01`; the `github:…#preview/main&path:` flow is older still and no
  longer installable because `packages/*/dist` is not committed. Both are
  historical; `scripts/update-remix.ts` migrates them in place. Its historical
  race: pnpm resolved the top-level `path:` entries and the transitive
  `@remix-run/*` paths independently, so a mixed lock could run a newer
  `component` than the top-level pin. The pin history has dated examples.

`npm run update:remix` automates the release flow: read `releases/latest`,
rewrite both specs, install, verify one release tag, frozen check, skill links,
current-pin string refresh (historical `Since …` lines skipped; the analysis
`Current pin` line is refreshed too; `--no-docs` opts out), guide-delta refresh
(hash the installed `node_modules/remix/guides/NN-*.md` before and after the
install and rewrite the guide-coverage anchor's `Guide delta for this bump:`
sentence), analysis-doc gate, typecheck/lint/format/tests, then the pin-history
entry + newest-first table row (editorial bullets remain TODO). `npm run
remix:pin:check` verifies lock/tag unification and the analysis `Current
install`/`Current pin` lines, HEADs the assets, and warns when the pin is not
the newest main release or is older than five days. Install retries use the
universal `--config.fetch-retries=…` / `--config.fetch-retry-*-timeout=…` form
because pnpm 12 removed the dedicated `--fetch-retries`/`--fetch-retry-*` flags.

#### Bumping across a breaking change (`update:remix` is not atomic)

The script installs and refreshes docs **before** it runs the checks, so a
consumer-breaking bump stops it at `== Checks ==` with the pin already applied.
It prints the modified files, the failing step with its last 20 output lines, a
resume command, and the pin-history scaffold; `--verify` re-runs the analysis
gate plus typecheck/lint/format/tests without network or install, then writes
the missing pin-history entry from the persisted abort context.

- Expect the stop at `typecheck`. `package.json`, `pnpm-lock.yaml`, the skill
  symlinks, the current-pin strings, and the analysis `Current pin` line are
  already at the new tag; lint, format, tests, and the pin-history write are what
  did not run. `--no-tests` does not skip `typecheck`.
- Expect a docs-gate stop even when the install and code are clean. The refresh
  rewrites the pin sentence plus the analysis `Current pin`/`Current range
  summary` lines, but AGENTS's editorial `Current bump (old → new): N commits`
  paragraph and the analysis bullets still describe the old range. Until they
  are rewritten, `scripts/remix-pin-docs.test.ts` → "keeps the real AGENTS
  current bump on the current install" fails inside the first
  `npm run test:parallel`, after the install and before the pin-history write.
  Add the new Current-bump paragraph, demote the previous ones, rewrite the
  analysis bullets, then run `npm run update:remix -- --verify`; no reinstall is
  needed.
- Do not re-run `update:remix` to finish. When the tag already matches and the lock
  is unified it prints `Already up to date; nothing to do.` and returns **before**
  the checks, so it cannot rerun them.
- Fix the source, then run `npm run update:remix -- --verify` (or the individual
  checks). A successful update writes the history entry/table row; a resumed
  `--verify` writes the same entry from the persisted abort context once its
  checks pass. A preflight failure happens before install, prints the step/tail
  without a scaffold, and leaves the tree untouched, so the plain command can be
  re-run after fixing.
- **Re-targeting after a newer preview publishes:** restore the tracked tree
  (`git restore .`), delete `tmp/remix-pin-update.json`, and re-run from the
  committed pin. `git restore` does **not** roll back `node_modules`: if the
  aborted run already installed a newer build, `snapshotGuideHashes()` takes
  its "before" snapshot from that stale tree and can report "all 17 chapters
  byte-identical" even when the upstream package diff changed a guide. Reset
  `node_modules` to the committed lock (`pnpm install --frozen-lockfile`) before
  re-running, or cross-check the guide delta against the upstream
  compare/tarball diff and correct `docs/guide-skill-coverage.md` by hand.
- **`--no-tests` + `--verify` postscript:** `--no-tests` writes the pin-history
  entry with `tests skipped (--no-tests)` and clears the resume context. A later
  `--verify` leaves that existing entry unchanged (`No matching aborted-update
  context; pin-history entry not written`), so copy the final
  `Verification at …` summary from the `--verify` log into `AGENTS.md` and
  `docs/remix-pin-history.md` yourself.
- Re-audit the learned anchors by hand: the docs refresh rewrites current-pin
  strings, the mechanical `Current pin` line, and the `Current range summary`
  commit count only, so `Revalidated: <date>`, the summary prose, and every
  `file.ts:NNN` anchor stay stale. List
  candidates with
  `grep -rnE '(frame|navigation|component|diff-dom|frame-runtime|form-navigation)\.ts:[0-9]' .opencode/skills/learned`,
  resolve the installed tree with
  `readlink -f node_modules/.pnpm/node_modules/@remix-run/component`, and check
  each hit with `sed -n '<start>,<end>p'` before changing the number.
- Map a moved anchor by content instead of guessing. Read the old install's
  line, then search the new file for that text and cite the match:
  ```sh
  OLD=$(ls -dt node_modules/.pnpm/@remix-run+component@*<old-sha>* | head -1)
  NEW=$(node -e "console.log(require.resolve('@remix-run/component/package.json',{paths:[require.resolve('remix/package.json')]}))")
  sed -n '<old-line>p' "$OLD/src/runtime/frame.ts"
  grep -n '<distinctive code from that line>' "$(dirname "$NEW")/src/runtime/frame.ts"
  ```
  Resolve the new package with `require.resolve` (or the newest `.pnpm` dir);
  an older hashed `@remix-run+component@…` copy otherwise wins and reports a
  bogus “no move”. Prefix the package when the basename is ambiguous
  (`frame.ts`, `server/stream.ts`, `database.ts` exist in several packages).
  If the text is gone, the code moved or was deleted — grep the symbol
  (`renderComponent`, `handle.update`, `EXEC_URL_ATTR`, `createControlledState`)
  and rewrite the claim, do not keep the stale line. Re-pin the provenance
  string (`at source <sha>`) only for anchors actually re-checked; historical
  mentions in `AGENTS.md`/`remix-pin-history.md` stay as written.
- Review the lines the refresher reports as skipped (`Left N historical/ambiguous
  line(s) unchanged`) instead of assuming they are current.
- `refreshPinDocs()` replaces every non-whitelisted occurrence of the old tag
  and source; only lines matching `Since|Revalidated|Validated|Current range|
  older than` are protected. Audit every `git diff` hunk that mentions the
  retired tag/source before committing: it also rewrites historical prose such
  as `chapter N was authored at <sha>`, `Fixed: … at pin <sha>`, `Re-tested …
  unchanged in the <sha> range`, a dated `Chapter N re-audit (… preview <tag>)`,
  and `This <sha> bump …`. Restore those historical values, or rephrase them so
  they no longer carry the retired token; otherwise an old event appears to
  have happened at the new pin. Keep active provenance pointers (`at source
  <sha>`) at the new pin only for anchors actually re-checked.
- `npm run remix:pin:check` validates the mechanical drift in this reference and
  `AGENTS.md`: installed versions/tag/source, the lock's release-tarball ref
  count, the `Current pin` endpoint, the `Current range summary` commit count,
  and the AGENTS `Current bump` endpoint. It does not validate the summary's PR
  list/prose, the package-delta claims, or the pin-history editorial bullets, so
  those still need a real diff and review at bump time. Observed 2026-11-25
  (`d593e542` → `8a8adc7b`): the refreshed doc claimed “2 commits” while the
  install was 18 commits ahead. Cross-check the commit count and PR list when
  filling the history entry, and diff the installed trees before writing the
  package delta.

#### Add an app-level guard for behavior the bump fixes

The upstream range usually ships its own regression test, but the app suite does
not run vendor tests, so a later bump can silently regress interaction the app
depends on. When the range fixes such behavior, port the **observable** case
into a minimal app-level browser guard (e.g. `#12461` frame-reload focus and
`#12462` dialog guard focus at `81d4bfb4`):

- Read the upstream test at the new ref
  (`gh api repos/remix-run/remix/contents/<path>?ref=<sha>`), keep its trigger
  and assertion, and drop vendor fixtures.
- Use the smallest app seam: `run()` + `clientEntry` + `renderToStream` for
  frame/runtime behavior (`app/ui/frame-reload-focus.test.browser.tsx`), or the
  installed primitive with real layout for UI behavior
  (`app/ui/dialog-focus-guard.test.browser.tsx`).
- Install a streamed document without replacing the runner shell: append parsed
  `<head>` children to `document.head`, `replaceChildren` the body, and remove
  `style[data-rmx-style]` / `script[data-rmx-import-map]` in `afterEach`.
- For focus guards, select `[data-rmx-focus-guard][tabindex="0"]`; inactive
  boundaries (`tabindex="-1"`) also carry the bare attribute.
- Assert the user-visible property (same node focused, selection/value kept,
  redirected target inside the surface), not vendor internals. Wait two
  `requestAnimationFrame`s before Firefox scroll assertions; Firefox replays a
  stale scroll after the guard's `focus()`.
- Prove the guard fails on the old pin when practical, run it on Chromium and
  Firefox, then update the bump record and AGENTS browser counts.

A provenance label rewritten by a global pin replacement is not a revalidation:
audit every `at source <new-sha>` against the installed symbol/line before
trusting it, and resolve opaque hashed packages through
`readlink -f node_modules/.pnpm/node_modules/@remix-run/<pkg>` (a top-level real
directory can be stale, and `ls … | head -1` can pick an old copy).

### Preview release pair

Only two top-level entries are needed — `remix` and `@remix-run/ui`. Do not
declare `@remix-run/component`(-hmr) directly; they arrive transitively and
dedupe to one copy:

```jsonc
"remix": "https://github.com/remix-run/previews/releases/download/v0.0.20261221-main-9ab112e2/remix.tgz",
"@remix-run/ui": "https://github.com/remix-run/previews/releases/download/v0.0.20261221-main-9ab112e2/ui.tgz"
```

Both must come from the same release. Do not hand-pin one and leave the other
on an older release tag.

**Released npm versions instead.** If the app leaves the preview line for
published versions, `^3.2.0` / `^0.13.1` are the release-day pair. On a `0.x`
package, `^0.13.1` means `>=0.13.1 <0.14.0` — it locks the minor and allows only
patches, which is correct because a `0.x` minor can be breaking (0.11 -> 0.12
deleted the styled `button`/`breadcrumbs`/`checkbox`/`input`/`radio` modules plus
the package-root runtime and JSX exports; 0.12 -> 0.13 removed the styled
wrapper prop types and renamed `toggle.control` to `toggle`). Do not widen the
range across a `0.x` minor boundary.

### When to Use

- A project pins Remix previews as release asset tarballs (or, historically,
  retained `t/<sha>` tarballs / `github:owner/repo#branch&path:subdir`) and
  upstream has moved
- Before running `npm run update:remix`, `pnpm update <dep>` or `npm update <dep>`
- When debugging regressions after a dependency update
