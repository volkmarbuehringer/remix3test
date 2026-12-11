import * as fs from 'node:fs'
import * as path from 'node:path'
import { createHash } from 'node:crypto'

type PinChange = {
  oldTag: string
  oldSource: string
  newTag: string
  newSource: string
  /** Commits between the old and new source, for the mechanical analysis line. */
  commits: number | undefined
}

/** Installed guide chapters that differ between two installs. */
export type GuideDelta = {
  /** Chapter ids (`01`, `02`, …) whose bytes changed. */
  changed: string[]
  /** Chapter ids whose bytes are identical (or were absent on both sides). */
  unchanged: string[]
}

type PinDocsResult = {
  /** Files whose current-pin strings were rewritten, relative to the root. */
  updated: string[]
  /** Historical or ambiguous lines left untouched, as `file:line` (or a note). */
  skipped: string[]
}

const LEARNED_DIR = path.join('.opencode', 'skills', 'learned')
const AGENTS_FILE = 'AGENTS.md'
// Docs whose "**Anchor:**" line names the current install. Only that line is
// refreshed; the audit entries around it are history and must not be rewritten.
const DOC_ANCHOR_FILES = [path.join('docs', 'guide-skill-coverage.md')]
const DOC_ANCHOR_MARKER = '**Anchor:**'
const GUIDE_DELTA_MARKER = 'Guide delta for this bump:'
const GUIDE_CHAPTER_FILE = /^(\d{2})-[^/]+\.md$/

/**
 * Hash the installed guide chapters (`01-start-here.md`, …) by chapter id so a
 * bump can report which guides actually changed instead of guessing. Returns
 * `undefined` when the install does not expose a guides directory.
 */
export function snapshotGuideHashes(directory: string): Map<string, string> | undefined {
  if (!fs.existsSync(directory)) return undefined

  let hashes = new Map<string, string>()
  for (let entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    let chapter = GUIDE_CHAPTER_FILE.exec(entry.name)?.[1]
    if (!chapter) continue
    let bytes = fs.readFileSync(path.join(directory, entry.name))
    hashes.set(chapter, createHash('sha256').update(bytes).digest('hex'))
  }
  return hashes
}

/** Compare two snapshots; a chapter present on only one side counts as changed. */
export function compareGuideHashes(
  before: Map<string, string>,
  after: Map<string, string>,
): GuideDelta {
  let chapters = [...new Set([...before.keys(), ...after.keys()])].toSorted()
  let changed = chapters.filter((chapter) => before.get(chapter) !== after.get(chapter))
  let unchanged = chapters.filter((chapter) => before.get(chapter) === after.get(chapter))
  return { changed, unchanged }
}

/** The sentence written at the end of the guide-coverage anchor line. */
export function formatGuideDelta(delta: GuideDelta): string {
  let total = delta.changed.length + delta.unchanged.length
  if (total === 0) return `${GUIDE_DELTA_MARKER} no installed guide chapters were found.`

  if (delta.changed.length === 0) {
    return `${GUIDE_DELTA_MARKER} all ${total} installed chapters are byte-identical.`
  }

  let suffix =
    delta.unchanged.length === 0
      ? 'no chapters are unchanged.'
      : `the remaining ${delta.unchanged.length} are byte-identical.`
  return (
    `${GUIDE_DELTA_MARKER} ${delta.changed.length} of ${total} chapters changed ` +
    `(${delta.changed.join(', ')}); ${suffix}`
  )
}

// Lines such as "Since preview build `3273a048` (#12153)",
// "Since #12183 (pin `848e2fbe`)", "since #12290 (preview `5af14d52`)",
// "Since the `b4a0aa9a` pin …", or "on a pin older than `5af14d52`" describe
// when a behavior landed; bumping the pin must not rewrite that history. The
// same applies to "Revalidated: … against preview release `…`" headers: they
// record when a skill was last checked, so a later bump is not a revalidation.
// "Current range summary:" mixes a mechanical commit count with hand-authored
// prose: only the count is refreshed, the prose stays editorial. The separate
// "Current pin:" line below it is the mechanical endpoint. Clearance
// paragraphs name historical ranges, so the bump must not rewrite them either.
const RANGE_SUMMARY_LINE = /^Current range summary: (\d+) commits?\./
const HISTORICAL_LINE = /\b(?:Since|Re-?validated|Validated|Current range)\b|\bolder\s+than\b/i
const CLEARANCE_LINE = /\b(?:Current|Previous)-range(?: app)? clearance\b/i
const PIN_LINE = /Current pin: `([0-9a-f]{8})` → `([0-9a-f]{8})` \((\d+) commits?\)/
// A historical commit range such as `8a8adc7b` → `0add353d`. The old source
// is the *end* of such a range on the guide-coverage anchor, so replacing it
// blindly would rewrite history to point at the new pin.
const SOURCE_RANGE = /(`(?:[0-9a-f]{8}|[0-9a-f]{40})`\s*→\s*`(?:[0-9a-f]{8}|[0-9a-f]{40})`)/gi

function source8(source: string): string {
  return /^[0-9a-f]{8,}$/i.test(source) ? source.slice(0, 8) : source
}

function walkMarkdown(dir: string): string[] {
  let files: string[] = []
  for (let entry of fs.readdirSync(dir, { withFileTypes: true })) {
    let full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkMarkdown(full))
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(full)
  }
  return files
}

function replacePins(
  line: string,
  change: PinChange,
  oldSource: string,
  newSource: string,
): string {
  let next = change.oldTag ? line.split(change.oldTag).join(change.newTag) : line
  // Sources are 8- or 40-hex; anything else (a tag used as a fallback when the
  // GitHub lookup failed) must not be interpolated into a RegExp.
  if (oldSource && /^[0-9a-f]{8,}$/i.test(oldSource)) {
    let source = new RegExp(`\\b${oldSource}\\b`, 'g')
    // Keep `old` → `new` commit ranges intact, even when their endpoint is the
    // source being retired. The capture group makes split() retain each range.
    next = next
      .split(SOURCE_RANGE)
      .map((part, index) => (index % 2 === 1 ? part : part.replace(source, newSource)))
      .join('')
  }
  return next
}

/**
 * Rewrites the mechanical "current pin" strings in the learned skills, the
 * AGENTS.md pin sentence, and the guide-coverage anchor. Historical statements
 * ("Since preview build …"), commit ranges, clearance paragraphs, and the
 * editorial bump summaries are left alone; the caller prints those TODOs.
 *
 * When `guideDelta` is supplied (the bump script hashes the installed guides
 * before and after the install), the anchor's generated `Guide delta for this
 * bump:` sentence is replaced too.
 *
 * `dryRun` reports what would change without writing anything.
 */
export function refreshPinDocs(
  root: string,
  change: PinChange,
  options: { dryRun?: boolean; guideDelta?: GuideDelta } = {},
): PinDocsResult {
  let oldSource = source8(change.oldSource)
  let newSource = source8(change.newSource)
  let updated: string[] = []
  let skipped: string[] = []

  let learnedRoot = path.join(root, LEARNED_DIR)
  let learnedFiles = fs.existsSync(learnedRoot) ? walkMarkdown(learnedRoot) : []
  let docAnchorFiles = DOC_ANCHOR_FILES.map((file) => path.join(root, file)).filter((file) =>
    fs.existsSync(file),
  )
  let docAnchorSet = new Set(docAnchorFiles)
  let files = [...learnedFiles, ...docAnchorFiles]

  for (let file of files) {
    let before = fs.readFileSync(file, 'utf8')
    let lines = before.split('\n')
    let changed = false

    for (let index = 0; index < lines.length; index++) {
      let line = lines[index] ?? ''
      // A doc's audit entries are history; only its Anchor line is current.
      if (docAnchorSet.has(file) && !line.startsWith(DOC_ANCHOR_MARKER)) continue

      // The analysis reference keeps its mechanical endpoint on a line of its
      // own; only the summary's commit count below it is mechanical too.
      let pin = PIN_LINE.exec(line)
      if (pin && /^[0-9a-f]{8}$/i.test(oldSource) && /^[0-9a-f]{8}$/i.test(newSource)) {
        let count = change.commits ?? Number(pin[3])
        let next =
          `Current pin: \`${oldSource}\` → \`${newSource}\` ` +
          `(${count} commit${count === 1 ? '' : 's'}).`
        if (next !== line) {
          lines[index] = next
          changed = true
        }
        continue
      }

      let summary = RANGE_SUMMARY_LINE.exec(line)
      if (summary && change.commits !== undefined) {
        let count = change.commits
        let next =
          `Current range summary: ${count} commit${count === 1 ? '' : 's'}.` +
          line.slice(summary[0].length)
        if (next !== line) {
          lines[index] = next
          changed = true
        }
        continue
      }

      let mentionsOldPin =
        (change.oldTag.length > 0 && line.includes(change.oldTag)) ||
        (oldSource.length > 0 && line.includes(oldSource))
      if (!mentionsOldPin) continue
      if (HISTORICAL_LINE.test(line) || CLEARANCE_LINE.test(line)) {
        skipped.push(`${path.relative(root, file)}:${index + 1}`)
        continue
      }

      let next = replacePins(line, change, oldSource, newSource)
      if (next !== line) {
        lines[index] = next
        changed = true
      }
    }

    if (changed) {
      updated.push(path.relative(root, file))
      if (!options.dryRun) fs.writeFileSync(file, lines.join('\n'))
    }
  }

  if (options.guideDelta) {
    let coverageFile = path.join(root, DOC_ANCHOR_FILES[0]!)
    let relative = path.relative(root, coverageFile)
    if (!fs.existsSync(coverageFile)) {
      skipped.push(`${relative}: anchor file not found`)
    } else {
      let before = fs.readFileSync(coverageFile, 'utf8')
      let lines = before.split('\n')
      let index = lines.findIndex((line) => line.startsWith(DOC_ANCHOR_MARKER))
      if (index === -1) {
        skipped.push(`${relative}: anchor line not found`)
      } else {
        let line = lines[index]!
        let markerIndex = line.indexOf(GUIDE_DELTA_MARKER)
        let sentence = formatGuideDelta(options.guideDelta)
        let next =
          markerIndex === -1
            ? `${line} ${sentence}`
            : `${line.slice(0, markerIndex).trimEnd()} ${sentence}`
        if (next !== line) {
          lines[index] = next
          if (!updated.includes(relative)) updated.push(relative)
          if (!options.dryRun) fs.writeFileSync(coverageFile, lines.join('\n'))
        }
      }
    }
  }

  let agentsPath = path.join(root, AGENTS_FILE)
  if (fs.existsSync(agentsPath)) {
    let before = fs.readFileSync(agentsPath, 'utf8')
    let phrase = `release \`${change.oldTag}\` (source \`${oldSource}\`)`
    let replacement = `release \`${change.newTag}\` (source \`${newSource}\`)`
    if (before.includes(phrase)) {
      updated.push(AGENTS_FILE)
      if (!options.dryRun) fs.writeFileSync(agentsPath, before.replace(phrase, replacement))
    } else {
      skipped.push(`${AGENTS_FILE}: pin sentence not found`)
    }
  }

  return { updated, skipped }
}

// ---------------------------------------------------------------------------
// Current-install drift check
//
// `refreshPinDocs` refreshes the analysis reference's tag/source and the
// mechanical "Current pin" line, but not its version numbers or the editorial
// "Current range summary". Compare those claims with package.json and
// pnpm-lock.yaml so `remix:pin:check` and the test suite fail loudly instead.

const ANALYSIS_DOC = path.join(
  '.opencode',
  'skills',
  'learned',
  'remix3',
  'references',
  'remix3-build-and-tooling',
  'upstream-dependency-analysis.md',
)

const LOCK_RELEASE_REF_RE = /github\.com\/remix-run\/previews\/releases\/download\/[^/]+\//g
const ANALYSIS_REF_COUNT =
  /The two `package\.json` specs are the release asset URLs; the lock has (\d+) release tarball refs at that tag\./
const SUMMARY_COMMITS = /Current range summary: (\d+) commits?\./
const AGENTS_REF_COUNT = /the (\d+)-ref unified lock are the pin\./
const AGENTS_CURRENT_BUMP =
  /\*\*Current bump \(`([0-9a-f]{8})` → `([0-9a-f]{8})`\):\*\* (\d+) commits?\./

const ANALYSIS_PACKAGES = [
  { label: 'remix', name: 'remix', asset: 'remix' },
  { label: '@remix-run/ui', name: '@remix-run/ui', asset: 'ui' },
  { label: '@remix-run/component', name: '@remix-run/component', asset: 'component' },
  { label: 'component-hmr', name: '@remix-run/component-hmr', asset: 'component-hmr' },
] as const

type AnalysisLabel = (typeof ANALYSIS_PACKAGES)[number]['label']

export type AnalysisExpectation = {
  tag: string
  source: string
  versions: Record<AnalysisLabel, string>
  /** Number of release-tarball URL occurrences in pnpm-lock.yaml. */
  releaseRefs: number
}

type AnalysisClaim = {
  tag: string | undefined
  source: string | undefined
  versions: Record<AnalysisLabel, string | undefined>
  releaseRefs: number | undefined
  pinFrom: string | undefined
  pinTo: string | undefined
  pinCommits: string | undefined
  summaryCommits: number | undefined
}

const INSTALL_LINE =
  /Current install: `remix` (\S+) \/ `@remix-run\/ui` (\S+) \/ `@remix-run\/component` (\S+) \/ `component-hmr` (\S+) at preview release `([^`]+)` \(source `([0-9a-f]{8})`\)/

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function lockVersion(lock: string, name: string, asset: string): string | undefined {
  // Tarball dependencies key the lock entry by their URL, not by a semver; the
  // installed version is the `version:` field that follows the resolution.
  let pattern = new RegExp(
    `^  '?${escapeRegExp(name)}@https://[^'\\n]*\\/${escapeRegExp(asset)}\\.tgz'?:\\n` +
      '    resolution: \\{[^\\n]*\\}\\n' +
      '    version: ([^\\n]+)$',
    'm',
  )
  return pattern.exec(lock)?.[1]
}

export function readAnalysisExpectation(root: string): AnalysisExpectation {
  let manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }
  let spec = manifest.dependencies?.remix ?? ''
  let tag = /releases\/download\/([^/]+)\/remix\.tgz/.exec(spec)?.[1]
  if (!tag) throw new Error(`package.json remix spec is not a preview release asset: ${spec}`)
  let source = /-main-([0-9a-f]{8})/.exec(tag)?.[1]
  if (!source) throw new Error(`cannot read the source commit from the remix pin tag: ${tag}`)

  let lock = fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8')
  let releaseRefs = [...lock.matchAll(LOCK_RELEASE_REF_RE)].length
  let versions = {} as Record<AnalysisLabel, string>
  for (let entry of ANALYSIS_PACKAGES) {
    let version = lockVersion(lock, entry.name, entry.asset)
    if (!version) {
      throw new Error(`pnpm-lock.yaml has no ${entry.name} entry at the pinned release`)
    }
    versions[entry.label] = version
  }

  return { tag, source, versions, releaseRefs }
}

export function analyzeAnalysisDoc(doc: string): AnalysisClaim {
  let claim: AnalysisClaim = {
    tag: undefined,
    source: undefined,
    versions: {
      remix: undefined,
      '@remix-run/ui': undefined,
      '@remix-run/component': undefined,
      'component-hmr': undefined,
    },
    releaseRefs: undefined,
    pinFrom: undefined,
    pinTo: undefined,
    pinCommits: undefined,
    summaryCommits: undefined,
  }

  let install = INSTALL_LINE.exec(doc)
  if (install) {
    claim.versions.remix = install[1]
    claim.versions['@remix-run/ui'] = install[2]
    claim.versions['@remix-run/component'] = install[3]
    claim.versions['component-hmr'] = install[4]
    claim.tag = install[5]
    claim.source = install[6]
  }
  let releaseRefs = ANALYSIS_REF_COUNT.exec(doc)
  if (releaseRefs) claim.releaseRefs = Number(releaseRefs[1])
  let pin = PIN_LINE.exec(doc)
  if (pin) {
    claim.pinFrom = pin[1]
    claim.pinTo = pin[2]
    claim.pinCommits = pin[3]
  }
  let summary = SUMMARY_COMMITS.exec(doc)
  if (summary) claim.summaryCommits = Number(summary[1])
  return claim
}

export function compareAnalysisDoc(doc: string, expected: AnalysisExpectation): string[] {
  let claim = analyzeAnalysisDoc(doc)
  let issues: string[] = []

  if (!claim.tag) {
    issues.push('no "Current install:" line with the preview release tag and source')
  } else {
    if (claim.tag !== expected.tag) {
      issues.push(`"Current install" names ${claim.tag}; expected ${expected.tag}`)
    }
    if (claim.source !== expected.source) {
      issues.push(`"Current install" source is ${claim.source}; expected ${expected.source}`)
    }
  }

  for (let { label } of ANALYSIS_PACKAGES) {
    let actual = claim.versions[label]
    let wanted = expected.versions[label]
    if (actual !== wanted) {
      issues.push(
        `"Current install" says ${label} ${actual ?? '(missing)'}; installed version is ${wanted}`,
      )
    }
  }

  if (claim.releaseRefs === undefined) {
    issues.push('no "lock has N release tarball refs" sentence')
  } else if (claim.releaseRefs !== expected.releaseRefs) {
    issues.push(
      `"Current install" says ${claim.releaseRefs} release tarball refs; ` +
        `pnpm-lock.yaml has ${expected.releaseRefs}`,
    )
  }

  if (!claim.pinTo) {
    issues.push('no "Current pin (`old` → `new`, N commits)" line')
  } else if (claim.pinTo !== expected.source) {
    issues.push(
      `"Current pin" ends at ${claim.pinTo}; expected ${expected.source} (the pinned source)`,
    )
  }

  if (claim.summaryCommits === undefined) {
    issues.push('no "Current range summary: N commits" line')
  } else if (claim.pinCommits !== undefined && claim.summaryCommits !== Number(claim.pinCommits)) {
    issues.push(
      `"Current range summary" says ${claim.summaryCommits} commits; ` +
        `"Current pin" says ${claim.pinCommits}`,
    )
  }

  return issues
}

export function checkAnalysisDoc(root: string): string[] {
  let docPath = path.join(root, ANALYSIS_DOC)
  if (!fs.existsSync(docPath)) {
    return [`the analysis reference is missing: ${ANALYSIS_DOC}`]
  }

  let expected: AnalysisExpectation
  try {
    expected = readAnalysisExpectation(root)
  } catch (error) {
    return [
      `cannot derive the installed versions: ${error instanceof Error ? error.message : String(error)}`,
    ]
  }

  return compareAnalysisDoc(fs.readFileSync(docPath, 'utf8'), expected)
}

/**
 * AGENTS.md holds the human-facing copy of the current pin and bump. The pin
 * sentence is mechanically refreshed by refreshPinDocs(); the lock-ref count
 * and the `Current bump` endpoint are editorial, so check them as well.
 */
export function checkAgentsDoc(root: string, expected: AnalysisExpectation): string[] {
  let docPath = path.join(root, AGENTS_FILE)
  if (!fs.existsSync(docPath)) return [`AGENTS.md is missing: ${AGENTS_FILE}`]

  let doc = fs.readFileSync(docPath, 'utf8')
  let issues: string[] = []
  let refCount = AGENTS_REF_COUNT.exec(doc)
  if (!refCount) {
    issues.push('no "N-ref unified lock" sentence')
  } else if (Number(refCount[1]) !== expected.releaseRefs) {
    issues.push(
      `"N-ref unified lock" says ${refCount[1]}; ` +
        `pnpm-lock.yaml has ${expected.releaseRefs} release tarball refs`,
    )
  }

  let currentBump = AGENTS_CURRENT_BUMP.exec(doc)
  if (!currentBump) {
    issues.push('no "Current bump (`old` → `new`): N commits" line')
  } else {
    if (currentBump[2] !== expected.source) {
      issues.push(
        `"Current bump" ends at ${currentBump[2]}; expected ${expected.source} (the pinned source)`,
      )
    }

    // The analysis reference's mechanical pin line is the canonical commit
    // count; keep AGENTS.md from claiming a different range length.
    let analysisPath = path.join(root, ANALYSIS_DOC)
    let analysisPin = fs.existsSync(analysisPath)
      ? PIN_LINE.exec(fs.readFileSync(analysisPath, 'utf8'))
      : null
    if (analysisPin && Number(currentBump[3]) !== Number(analysisPin[3])) {
      issues.push(
        `"Current bump" says ${currentBump[3]} commits; ` + `"Current pin" says ${analysisPin[3]}`,
      )
    }
  }

  return issues
}
