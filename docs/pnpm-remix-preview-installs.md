# Remix Preview Installs (Preview Releases)

**Extracted:** 2026-10-23
**Updated:** 2026-11-21 (analysis-doc fast-fail and failed-step reporting; the 2026-11-17
preview-release assets/#12319 tag notes and the pre-2026-11-04 retained-tarball and
pre-2026-11-03 `github:…&path:` recipes remain in
[`history/pnpm-git-hosted-installs.md`](history/pnpm-git-hosted-installs.md) and
`docs/remix-pin-history.md`)
**Context:** the app pins `remix` and `@remix-run/ui` to tarball assets on a
`remix-run/previews` GitHub release at
`https://github.com/remix-run/previews/releases/download/<tag>/<pkg>.tgz`.
Upstream #12174 replaced the `preview/main` retained-tarball branch with one
release per `main` commit, so the lock is still content-addressed and cannot mix
builds, but the URL host and retention mechanism changed.

**Automation:** `npm run update:remix` (`scripts/update-remix.ts`) resolves the
latest main preview release, runs a typecheck/lint/format preflight on the
unmodified tree, rewrites the two tarball specs, runs `pnpm install`, verifies
the lock has one release tag, runs a frozen-install check, repoints the vendor
skill links, refreshes the current-pin strings in `AGENTS.md` and the learned
skills (historical `Since preview build …` lines are left alone), refreshes the
mechanical `Current pin` line and the `Current range summary:` commit count in
the "Upstream Dependency Change Impact Analysis" section of `build-and-tooling.md`
(the summary prose stays editorial), then
typecheck/lint/format/tests, writes the pin-history entry + newest-first table
row (editorial bullets are TODOs), and prints the residual editorial list. A
failed step prints its last output lines before the resume command. Use `--dry-run`, `--no-tests`,
`--no-docs`, `--allow-dirty`, or `--verify` (re-run the analysis-doc gate plus
checks/tests on the current pin without network or install, and finish the
pin-history write from the persisted abort context; it allows a dirty tree so
it can resume a half-applied update). It still migrates the old
`github:` and `t/<sha>/` specs on the first run.

## Current release-asset flow (2026-11-04+)

Every push to `remix` `main` publishes a release in `remix-run/previews`,
tagged `v0.0.<date>-main-<source-sha-8>` since #12319 (older pins use
`v0.<date>.<counter>-main-<sha>`; main builds used counter `0`). The assets are
one tarball per package (`remix.tgz`, `ui.tgz`, `component.tgz`, …) plus
`remix.url`; each tarball rewrites its `@remix-run/*` dependencies to the same
release's asset URLs. The update script:

1. `git ls-remote` the `remix` `main` tip for reporting.
2. Read `https://api.github.com/repos/remix-run/previews/releases/latest`; PR
   previews are prereleases and are not selected. Validate the tag, the source
   SHA suffix, and that both pinned assets have the expected names and URLs.
   If `main` has advanced past the latest published build, the script says so
   and pins the latest available release.
3. Run `typecheck`/`lint`/`format` on the unmodified tree; a pre-existing
   failure aborts before `package.json` or the lockfile is touched.
4. Rewrite the `remix` and `@remix-run/ui` dependency specs to the release asset
   URLs.
5. Run `pnpm install --no-frozen-lockfile`; there is no git-hosted prepare, so
   the nested `pnpm install` / `ERR_PNPM_PREPARE_PACKAGE` failure mode is gone.
6. Verify every preview ref in the lock is the same release tag and no
   `codeload.github.com` or `raw.githubusercontent.com/…/t/` refs remain.
7. Run the frozen-install check, repoint `.agents/skills/remix` and
   `.opencode/skills/remix`, refresh current-pin strings and the analysis
   `Current pin` line (`--no-docs` opts out), then typecheck/lint/format/tests,
   write the pin-history entry + table row, and print the editorial TODOs.

**Failure handling.** The preflight keeps pre-existing lint/type failures from
mutating the tree. A consumer-breaking bump still stops at the post-install
checks with the pin already applied; the script then prints the failing step,
its last 20 output lines (install steps keep inherited stdio, so they show the
step name only), the modified files, a resume command, and the pin-history
scaffold (`tests not run (update aborted)`); a successful run writes the entry
instead, and a resumed `--verify` writes it from the persisted abort context
after its checks pass. A stale `Current install`/`Current pin` line fails the
analysis-doc gate immediately rather than in the server suite. Fix the source and run `npm run update:remix -- --verify` to re-run the
gate plus typecheck/lint/format/tests on the current pin, print the
verification line, and finish the history write; re-running the plain command
would print `Already up to date; nothing to do.` and skip the checks.

**Retention matters.** Since #12311 main preview releases are retained for 30
days (the latest publication is kept indefinitely), so a lockfile that points
at an old release tag can 404 after retention. Refresh the pin before the
assets disappear; an expired release needs a newer tag and lock update.
`.github/workflows/pin-check.yml` runs `remix:pin:check` daily (plus manual
dispatch) as the only scheduled workflow; it is network-only, so a pruned pin
fails the job before anyone's install does.

Run `npm run remix:pin:check` to verify the pin: it checks that every
`@remix-run/*` ref in `pnpm-lock.yaml` uses the same release tag as
`package.json` (mixed tags, retained-tarball refs, and leftover codeload refs
fail), verifies that the "Upstream Dependency Change Impact Analysis" section of
`build-and-tooling.md`'s "Current install" versions and "Current pin" endpoint match the pin (the pin line is refreshed
automatically; the `Current range summary:` below it is editorial), then HEADs both tarball
URLs and reads the latest main preview release to warn when the pin is not the
newest or is older than five days. The check is
dependency-free and treats network failures as warnings, so it is safe offline
(and is what the daily `pin-check.yml` workflow runs);
add `-- --strict` to make the refresh warning a failure.

## Keep the lock; old build dirs are not pruned

A normal `pnpm install` leaves the previous build's `node_modules/.pnpm/*`
entries in place. They are unreferenced but still occupy disk; a clean
`rm -rf node_modules && pnpm install --frozen-lockfile` relinks only the lock's
packages. `pnpm store prune` then reclaims unreferenced store content.

Keep `pnpm-lock.yaml`: a frozen install relinks from the store, while deleting
the lock re-resolves every ref. Inspect `git diff package.json` after any
update: `pnpm update <pkg>` can float an unrelated direct dependency without
completing the lock importer.

## Sandbox store notes (still apply)

### `ERR_PNPM_EROFS` writing the global store

Writes outside the workspace may be denied. Install into a workspace store:

```sh
pnpm install --store-dir "$PWD/.pnpm-store"
```

Add `.pnpm-store/` to `.git/info/exclude` (local) or `.gitignore`, and keep it
alongside `node_modules`. The lockfile's tarball refs/integrity are unaffected.
`scripts/update-remix.ts` exports both `pnpm_config_store_dir` /
`pnpm_config_cache_dir` (pnpm 12) and `npm_config_store_dir` /
`npm_config_cache_dir` (older pnpm / nested installs) so pnpm and any child
process agree on the store; pass `--store-dir <path>` to use a different one
(for example the currently linked global store).

### Plain `pnpm update` picks the global store

Once `node_modules` is linked from `.pnpm-store`, every pnpm command must keep
passing that store. `pnpm update` does not remember it from
`node_modules/.modules.yaml`; without the flag it falls back to
`~/.local/share/pnpm/store/v11` and exits with `ERR_PNPM_UNEXPECTED_STORE`
("currently linked from …/.pnpm-store/v11"). Rerun the same command with the
store:

```sh
pnpm update --store-dir "$PWD/.pnpm-store"
```

The same applies to `pnpm add`, `pnpm remove`, and any other lockfile-changing
command in this workspace.

### `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK` in a sandbox

pnpm 12 keeps its store-operation locks in `$XDG_RUNTIME_DIR` when that is a
user-only directory, and in `/tmp` otherwise. A sandbox that denies writes
outside the workspace fails with
`Failed to open the store operation lock at "pnpm-store-operation-locks"` /
`EROFS`. Point pnpm at a writable runtime directory (mode `0700`):

```sh
mkdir -p .pnpm-home/run && chmod 700 .pnpm-home/run
XDG_RUNTIME_DIR="$PWD/.pnpm-home/run" pnpm update --store-dir "$PWD/.pnpm-store"
```

`scripts/update-remix.ts` exports the store/cache dirs and points
`XDG_RUNTIME_DIR` at `<store>/cache/runtime` (created with mode `0700`) for the
pnpm child processes, so a sandboxed `npm run update:remix` keeps the locks
inside the workspace.

### `ERR_PNPM_UNEXPECTED_STORE` after switching `--store-dir`

`node_modules` was linked from the old store. Plain `pnpm install` does **not**
relink while `node_modules/.pnpm/lock.yaml` matches the root lockfile — it
prints "Already up to date" even after removing `node_modules/.modules.yaml`.
Remove `node_modules` and run a frozen install, or use a lockfile-changing
command, to force a full re-link into the new store.

## When to Use

- You need to bump the preview pin or debug the release-asset update flow.
- `npm run remix:pin:check` reports a mixed tag, a legacy tarball/codeload ref,
  or a release older than the refresh window.
- `pnpm install` or `pnpm update` fails with `EROFS` or `UNEXPECTED_STORE`.
- `pnpm install` says "Already up to date" but `node_modules` still points at
  the old store/build.
- You are debugging an old pin that still uses `github:…#path:` or
  `t/<sha>/` specs.
