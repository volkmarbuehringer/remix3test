import { createTheme } from './ui/theme/theme.ts'

// ── Brand palette (single source for brand accents and primary actions) ──
//
// Indigo is the app's one brand accent. `accent`/`accentHover` are text-safe on
// every neutral surface in their mode; the solid action values are paired with
// `foreground` and asserted by `contrast.test.ts`.

const lightBrand = {
  accent: '#4f46e5',
  accentHover: '#4338ca',
  background: '#4f46e5',
  backgroundHover: '#4338ca',
  backgroundActive: '#3730a3',
  foreground: '#ffffff',
  border: '#4f46e5',
  subtle: '#eef2ff',
}

const darkBrand = {
  accent: '#a5b4fc',
  accentHover: '#c7d2fe',
  background: '#818cf8',
  backgroundHover: '#a5b4fc',
  backgroundActive: '#c7d2fe',
  foreground: '#151515',
  border: '#818cf8',
  subtle: '#25294a',
}

// ── Control borders (WCAG 1.4.11 non-text contrast) ──
//
// These are intentionally stronger than the decorative border ramp: inputs,
// selects, textareas and other border-only control boundaries must reach 3:1
// against every neutral surface (and the secondary-control fill) in their mode.
// Keep them out of `border.subtle`/`border.default` so cards, tables and
// dividers do not get globally darkened.

const lightControlBorder = '#73787c'
const darkControlBorder = '#898e92'

// ── Light mode ──

const lightSurface = {
  lvl0: '#f7fbff',
  lvl1: '#f0f4f7',
  lvl2: '#eef2f6',
  lvl3: '#e8ecf0',
  lvl4: '#dee2e6',
  dangerBg: '#fef2f2',
  dangerText: '#991b1b',
  dangerBorder: '#fecaca',
  successBg: '#f0fdf4',
  successText: '#166534',
  successBorder: '#bbf7d0',
}

const lightColors = {
  text: {
    primary: '#313539',
    secondary: '#4b5054',
    muted: '#5b6064',
    link: '#0369a1',
  },
  border: {
    subtle: '#e8ecf0',
    default: '#d0d4d8',
    strong: '#a0a4a8',
    control: lightControlBorder,
  },
  focus: { ring: '#0369a1' },
  overlay: { scrim: 'rgba(0, 0, 0, 0.28)' },
  brand: lightBrand,
  action: {
    primary: {
      background: lightBrand.background,
      backgroundHover: lightBrand.backgroundHover,
      backgroundActive: lightBrand.backgroundActive,
      foreground: lightBrand.foreground,
      border: lightBrand.border,
    },
    secondary: {
      background: '#ffffff',
      backgroundHover: '#f7fbff',
      backgroundActive: '#eef2f6',
      foreground: '#313539',
      border: '#d0d4d8',
    },
    danger: {
      background: '#dc2626',
      backgroundHover: '#b91c1c',
      backgroundActive: '#991b1b',
      foreground: '#ffffff',
      border: '#dc2626',
    },
  },
  success: {
    background: lightSurface.successBg,
    backgroundHover: '#dffbe6',
    backgroundActive: '#c8f6d4',
    foreground: lightSurface.successText,
    border: lightSurface.successBorder,
  },
  warning: {
    background: '#fef3c7',
    backgroundHover: '#fde9a8',
    backgroundActive: '#fde08a',
    foreground: '#92400e',
    border: '#fde68a',
  },
}

// ── Shared token groups (identical between light and dark) ──

const BASE_THEME_VALUES = {
  space: {
    none: '0px',
    px: '1px',
    xs: '4px',
    sm: '8px',
    md: '12px',
    lg: '16px',
    xl: '24px',
    xxl: '32px',
  },
  radius: {
    none: '0px',
    sm: '4px',
    md: '8px',
    lg: '12px',
    xl: '16px',
    full: '9999px',
  },
  fontFamily: {
    sans: "'JetBrains Mono', ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
    display: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  fontSize: {
    xxxs: '10px',
    xxs: '11px',
    xs: '12px',
    sm: '13px',
    md: '14px',
    lg: '16px',
    xl: '20px',
    xxl: '28px',
    displaySm: '36px',
    displayMd: '48px',
  },
  lineHeight: {
    none: '1',
    tight: '1.25',
    normal: '1.45',
    relaxed: '1.65',
  },
  letterSpacing: {
    tight: '-0.03em',
    normal: '0',
    meta: '0.06em',
    wide: '0.08em',
  },
  fontWeight: {
    normal: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
  },
  control: {
    height: {
      sm: '28px',
      md: '32px',
      lg: '36px',
    },
  },
}

const lightShadow = {
  xs: '0 1px 1px rgb(0 0 0 / 0.05)',
  sm: '0 1px 2px rgb(0 0 0 / 0.07)',
  md: '0 6px 18px rgb(0 0 0 / 0.08)',
  lg: '0 16px 34px rgb(0 0 0 / 0.10)',
  xl: '0 24px 52px rgb(0 0 0 / 0.14)',
}

export const Theme = createTheme({
  ...BASE_THEME_VALUES,
  surface: lightSurface,
  shadow: lightShadow,
  colors: lightColors,
})

// ── Dark mode ──

const darkSurface = {
  lvl0: '#363a3e',
  lvl1: '#313539',
  lvl2: '#2d3135',
  lvl3: '#262a2e',
  lvl4: '#1e2226',
  dangerBg: '#3b1111',
  dangerText: '#fca5a5',
  dangerBorder: '#7f1d1d',
  successBg: '#052e16',
  successText: '#86efac',
  successBorder: '#166534',
}

const darkColors = {
  text: {
    primary: '#dee2e6',
    secondary: '#b8bcc0',
    muted: '#a6aab0',
    link: '#5bc0ff',
  },
  border: {
    subtle: '#262a2e',
    default: '#3d4145',
    strong: '#5a5e62',
    control: darkControlBorder,
  },
  focus: { ring: '#5bc0ff' },
  overlay: { scrim: 'rgba(0, 0, 0, 0.7)' },
  brand: darkBrand,
  action: {
    primary: {
      background: darkBrand.background,
      backgroundHover: darkBrand.backgroundHover,
      backgroundActive: darkBrand.backgroundActive,
      foreground: darkBrand.foreground,
      border: darkBrand.border,
    },
    secondary: {
      background: '#2d3135',
      backgroundHover: '#363a3e',
      backgroundActive: '#3d4145',
      foreground: '#dee2e6',
      border: '#3d4145',
    },
    danger: {
      background: '#dc2626',
      backgroundHover: '#b91c1c',
      backgroundActive: '#991b1b',
      foreground: '#ffffff',
      border: '#ef4444',
    },
  },
  success: {
    background: darkSurface.successBg,
    backgroundHover: '#0a3d24',
    backgroundActive: '#0e4d2c',
    foreground: darkSurface.successText,
    border: darkSurface.successBorder,
  },
  warning: {
    background: '#451a03',
    backgroundHover: '#5a2204',
    backgroundActive: '#6f2a05',
    foreground: '#fcd34d',
    border: '#78350f',
  },
}

const darkShadow = {
  xs: '0 1px 2px rgb(0 0 0 / 0.4)',
  sm: '0 1px 3px rgb(0 0 0 / 0.5)',
  md: '0 6px 18px rgb(0 0 0 / 0.5)',
  lg: '0 16px 34px rgb(0 0 0 / 0.55)',
  xl: '0 24px 52px rgb(0 0 0 / 0.6)',
}

export const DarkTheme = createTheme(
  { ...BASE_THEME_VALUES, surface: darkSurface, shadow: darkShadow, colors: darkColors },
  { selector: '[data-theme="dark"]', reset: false },
)
