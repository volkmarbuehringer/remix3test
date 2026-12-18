import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url))
const APP_DIR = path.join(PROJECT_ROOT, 'app')
const THEME_DIR = path.join(APP_DIR, 'ui', 'theme')
const THEME_FILE = path.join(APP_DIR, 'theme.tsx')
const RAW_VAR_RE = /var\(--rmx-/
// A `var(--name)` that is neither a theme token (`--rmx-*`) nor a documented
// page-local namespace (`--home-*`, see app/ui/scaffold-home-page.tsx). These
// bypass the typed contract and silently fall back to whatever hardcoded value
// sits beside them (e.g. the former `var(--color-danger, #e53e3e)`).
const NON_THEME_VAR_RE = /var\(--(?!rmx-|home-)([a-zA-Z0-9_-]+)/
// Literal colour values outside the theme bypass the typed contract and do not
// follow the light/dark token pairs. The negative lookbehind keeps HTML
// entities such as `&#039;` from matching as 3-digit hex colours.
const COLOR_LITERAL_RES = [
  /(?<![&\w])#(?:[0-9a-fA-F]{3,8})\b/g,
  /(?<![-\w])(?:rgba?|hsla?)\([^)]*\)/g,
]
// Typography and corner geometry have tokens too; keep style strings and
// css() objects from drifting back to one-off pixel/rem values.
const RAW_TYPE_OR_RADIUS_RES = [
  /\bborder(?:-[a-z]+)*-radius:\s*[0-9.]/g,
  /\bborderRadius\s*(?::|=)\s*['"]?[0-9.]/g,
  /\bfont-size:\s*[0-9.]/g,
  /\bfontSize\s*(?::|=)\s*['"]?[0-9.]/g,
]

type AllowlistEntry = {
  match: (relativeFile: string) => boolean
  reason: string
}

// Every exception is explicit and has a reason a reviewer can re-check. New
// product UI must use the typed theme instead of adding another entry here.
const COLOR_LITERAL_ALLOWLIST: AllowlistEntry[] = [
  {
    match: (file) => file === 'app/theme.tsx',
    reason: 'theme token values are the single source of truth',
  },
  {
    match: (file) => /^app\/ui\/home-(colors|styles)\.tsx?$/.test(file),
    reason: 'marketing landing palette (documented exception in DESIGN.md)',
  },
  {
    match: (file) => file === 'app/actions/ui/css/static-frame.css',
    reason: 'standalone /ui gallery demo frame',
  },
  {
    match: (file) => file.startsWith('app/actions/scroll-restoration/public/'),
    reason: 'scroll-restoration showcase fixture',
  },
  {
    match: (file) =>
      file === 'app/utils/server-handler.ts' || file === 'app/middleware/global-rate-limit.ts',
    reason: 'standalone 429/500 error HTML mirrors theme light-dark() values without the app shell',
  },
  {
    match: (file) =>
      /^app\/utils\/[^/]+-pdf\.ts$/.test(file) ||
      file === 'app/actions/verwaltung/pdf/controller.tsx' ||
      file === 'app/actions/mastra/tools/support-tools.ts' ||
      file === 'app/actions/mastra/workflows/user-management-workflow.ts',
    reason: 'print/PDF utilities (PDFKit colours, documented exception in DESIGN.md)',
  },
  {
    match: (file) => file.includes('.test.') || file.includes('.demo.'),
    reason: 'tests and component demos may assert literal colours',
  },
]

function isAllowedColorLiteralFile(relativeFile: string): boolean {
  return COLOR_LITERAL_ALLOWLIST.some((entry) => entry.match(relativeFile))
}

async function* walk(dir: string): AsyncGenerator<string> {
  let entries = await fs.readdir(dir, { withFileTypes: true })
  for (let entry of entries) {
    if (entry.isDirectory()) {
      yield* walk(path.join(dir, entry.name))
    } else if (entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name)) {
      yield path.join(dir, entry.name)
    }
  }
}

/**
 * Strip comments while preserving string/template literals so issue references
 * like `#12121` or `#12481` in comments are not mistaken for hex colours.
 */
function stripComments(source: string): string {
  let output = ''
  let index = 0
  let quote: string | null = null

  while (index < source.length) {
    let char = source[index]!
    let next = source[index + 1]

    if (quote) {
      output += char
      if (char === '\\') {
        output += next ?? ''
        index += 2
        continue
      }
      if (char === quote) quote = null
      index += 1
      continue
    }

    if (char === "'" || char === '"' || char === '`') {
      quote = char
      output += char
      index += 1
      continue
    }

    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1
      continue
    }

    if (char === '/' && next === '*') {
      index += 2
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        if (source[index] === '\n') output += '\n'
        index += 1
      }
      index += 2
      continue
    }

    output += char
    index += 1
  }

  return output
}

const violations: string[] = []

for await (let file of walk(APP_DIR)) {
  let relativeFile = path.relative(PROJECT_ROOT, file)
  let content = await fs.readFile(file, 'utf8')
  let isAllowedLiteralFile = isAllowedColorLiteralFile(relativeFile)
  if (isAllowedLiteralFile) continue

  // Keep the existing var() guard scoped exactly as before: theme files and
  // the theme directory own theme variable declarations/internal vars.
  let isThemeOwned = file === THEME_FILE || file.startsWith(THEME_DIR + path.sep)
  if (!isThemeOwned) {
    for (let [index, line] of content.split('\n').entries()) {
      if (RAW_VAR_RE.test(line)) {
        violations.push(`${relativeFile}:${index + 1} — direct var(--rmx-*) reference`)
        continue
      }
      let nonTheme = NON_THEME_VAR_RE.exec(line)
      if (nonTheme) {
        violations.push(`${relativeFile}:${index + 1} — var(--${nonTheme[1]}) is not a theme token`)
      }
    }
  }

  let withoutComments = stripComments(content)
  for (let [index, line] of withoutComments.split('\n').entries()) {
    for (let regex of COLOR_LITERAL_RES) {
      regex.lastIndex = 0
      let match = regex.exec(line)
      if (match) {
        violations.push(`${relativeFile}:${index + 1} — raw colour literal ${match[0]}`)
      }
    }
    for (let regex of RAW_TYPE_OR_RADIUS_RES) {
      regex.lastIndex = 0
      let match = regex.exec(line)
      if (match) {
        violations.push(
          `${relativeFile}:${index + 1} — raw typography/radius literal ${match[0]} (use theme.fontSize/theme.radius)`,
        )
      }
    }
  }
}

if (violations.length > 0) {
  console.error('Theme conformance violations:')
  for (let v of violations) console.error('  ' + v)
  console.error('Use the typed `theme` object from app/ui/theme/theme.ts instead.')
  process.exit(1)
}

console.log(
  'Theme conformance: OK (no raw/theme-bypassing var(...) references or unallowlisted colour, typography, or radius literals)',
)
