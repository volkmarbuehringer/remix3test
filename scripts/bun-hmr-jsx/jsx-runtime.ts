import { fileURLToPath } from 'node:url'

import type * as RemixJsxRuntime from 'remix/component/jsx-runtime'

type BunHmrLoader = {
  createMeta(
    file: string,
    meta: ImportMeta,
  ): {
    __import(specifier: string): Promise<typeof RemixJsxRuntime>
  }
}

/**
 * jsxImportSource shim for the Bun HMR child (`tsconfig.bun-hmr.json`).
 *
 * Bun's automatic JSX transform injects `import ... from "<jsxImportSource>/jsx-runtime"`
 * after the bun-hmr loader's source transform, so that import resolves natively and
 * loads a second copy of `@remix-run/component` (a second `Fragment` identity). The
 * server renderer then treats the JSX `Fragment` as an ordinary component, whose
 * render returns null, and drops any component whose root is a fragment (e.g. MainNav).
 *
 * Load the JSX runtime through the bun-hmr loader's own module resolver so JSX and the
 * server renderer share one component module instance.
 */
const loader = (globalThis as { __remixBunHmrLoader?: BunHmrLoader }).__remixBunHmrLoader
if (!loader) {
  throw new Error('bun-hmr JSX shim requires the Bun HMR module loader')
}

const meta = loader.createMeta(fileURLToPath(import.meta.url), import.meta)
const runtime = await meta.__import('remix/component/jsx-runtime')

export const Fragment = runtime.Fragment
export const jsx = runtime.jsx
export const jsxs = runtime.jsxs
export const jsxDEV = runtime.jsxDEV
