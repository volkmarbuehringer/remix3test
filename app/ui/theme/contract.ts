import type { Handle, RemixElement } from 'remix/component'

export interface ThemeVariableTree {
  [key: string]: string | ThemeVariableTree
}

type ThemeVariableGroup<key extends string> = Readonly<Record<key, string>>
type ThemeActionVariableGroup = ThemeVariableGroup<
  'background' | 'backgroundHover' | 'backgroundActive' | 'foreground' | 'border'
>
type ThemeBrandVariableGroup = ThemeActionVariableGroup &
  ThemeVariableGroup<'accent' | 'accentHover' | 'subtle'>

type ThemeVariableNames = {
  readonly space: ThemeVariableGroup<'none' | 'px' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl'>
  readonly radius: ThemeVariableGroup<'none' | 'sm' | 'md' | 'lg' | 'xl' | 'full'>
  readonly fontFamily: ThemeVariableGroup<'sans' | 'mono' | 'display'>
  readonly fontSize: ThemeVariableGroup<
    'xxxs' | 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl' | 'displaySm' | 'displayMd'
  >
  readonly lineHeight: ThemeVariableGroup<'none' | 'tight' | 'normal' | 'relaxed'>
  readonly letterSpacing: ThemeVariableGroup<'tight' | 'normal' | 'meta' | 'wide'>
  readonly fontWeight: ThemeVariableGroup<'normal' | 'medium' | 'semibold' | 'bold'>
  readonly control: {
    readonly height: ThemeVariableGroup<'sm' | 'md' | 'lg'>
  }
  readonly surface: ThemeVariableGroup<
    | 'lvl0'
    | 'lvl1'
    | 'lvl2'
    | 'lvl3'
    | 'lvl4'
    | 'dangerBg'
    | 'dangerText'
    | 'dangerBorder'
    | 'successBg'
    | 'successText'
    | 'successBorder'
  >
  readonly shadow: ThemeVariableGroup<'xs' | 'sm' | 'md' | 'lg' | 'xl'>
  readonly colors: {
    readonly text: ThemeVariableGroup<'primary' | 'secondary' | 'muted' | 'link'>
    readonly border: ThemeVariableGroup<'subtle' | 'default' | 'strong' | 'control'>
    readonly focus: ThemeVariableGroup<'ring'>
    readonly overlay: ThemeVariableGroup<'scrim'>
    readonly brand: ThemeBrandVariableGroup
    readonly action: {
      readonly primary: ThemeActionVariableGroup
      readonly secondary: ThemeActionVariableGroup
      readonly danger: ThemeActionVariableGroup
    }
    readonly success: ThemeActionVariableGroup
    readonly warning: ThemeActionVariableGroup
  }
}

const themeVariableNamesSource: ThemeVariableNames = {
  space: {
    none: '--rmx-space-none',
    px: '--rmx-space-px',
    xs: '--rmx-space-xs',
    sm: '--rmx-space-sm',
    md: '--rmx-space-md',
    lg: '--rmx-space-lg',
    xl: '--rmx-space-xl',
    xxl: '--rmx-space-xxl',
  },
  radius: {
    none: '--rmx-radius-none',
    sm: '--rmx-radius-sm',
    md: '--rmx-radius-md',
    lg: '--rmx-radius-lg',
    xl: '--rmx-radius-xl',
    full: '--rmx-radius-full',
  },
  fontFamily: {
    sans: '--rmx-font-family-sans',
    mono: '--rmx-font-family-mono',
    display: '--rmx-font-family-display',
  },
  fontSize: {
    xxxs: '--rmx-font-size-xxxs',
    xxs: '--rmx-font-size-xxs',
    xs: '--rmx-font-size-xs',
    sm: '--rmx-font-size-sm',
    md: '--rmx-font-size-md',
    lg: '--rmx-font-size-lg',
    xl: '--rmx-font-size-xl',
    xxl: '--rmx-font-size-xxl',
    displaySm: '--rmx-font-size-display-sm',
    displayMd: '--rmx-font-size-display-md',
  },
  lineHeight: {
    none: '--rmx-line-height-none',
    tight: '--rmx-line-height-tight',
    normal: '--rmx-line-height-normal',
    relaxed: '--rmx-line-height-relaxed',
  },
  letterSpacing: {
    tight: '--rmx-letter-spacing-tight',
    normal: '--rmx-letter-spacing-normal',
    meta: '--rmx-letter-spacing-meta',
    wide: '--rmx-letter-spacing-wide',
  },
  fontWeight: {
    normal: '--rmx-font-weight-normal',
    medium: '--rmx-font-weight-medium',
    semibold: '--rmx-font-weight-semibold',
    bold: '--rmx-font-weight-bold',
  },
  control: {
    height: {
      sm: '--rmx-control-height-sm',
      md: '--rmx-control-height-md',
      lg: '--rmx-control-height-lg',
    },
  },
  surface: {
    lvl0: '--rmx-surface-lvl0',
    lvl1: '--rmx-surface-lvl1',
    lvl2: '--rmx-surface-lvl2',
    lvl3: '--rmx-surface-lvl3',
    lvl4: '--rmx-surface-lvl4',
    // Status surfaces exist in app/theme.tsx's light/dark `surface` values;
    // they must be present in the contract tree or createTheme omits them and
    // every css() declaration that reads them resolves to undefined.
    dangerBg: '--rmx-surface-danger-bg',
    dangerText: '--rmx-surface-danger-text',
    dangerBorder: '--rmx-surface-danger-border',
    successBg: '--rmx-surface-success-bg',
    successText: '--rmx-surface-success-text',
    successBorder: '--rmx-surface-success-border',
  },
  shadow: {
    xs: '--rmx-shadow-xs',
    sm: '--rmx-shadow-sm',
    md: '--rmx-shadow-md',
    lg: '--rmx-shadow-lg',
    xl: '--rmx-shadow-xl',
  },
  colors: {
    text: {
      primary: '--rmx-color-text-primary',
      secondary: '--rmx-color-text-secondary',
      muted: '--rmx-color-text-muted',
      link: '--rmx-color-text-link',
    },
    border: {
      subtle: '--rmx-color-border-subtle',
      default: '--rmx-color-border-default',
      strong: '--rmx-color-border-strong',
      control: '--rmx-color-border-control',
    },
    focus: {
      ring: '--rmx-color-focus-ring',
    },
    overlay: {
      scrim: '--rmx-color-overlay-scrim',
    },
    brand: {
      accent: '--rmx-color-brand-accent',
      accentHover: '--rmx-color-brand-accent-hover',
      background: '--rmx-color-brand-background',
      backgroundHover: '--rmx-color-brand-background-hover',
      backgroundActive: '--rmx-color-brand-background-active',
      foreground: '--rmx-color-brand-foreground',
      border: '--rmx-color-brand-border',
      subtle: '--rmx-color-brand-subtle',
    },
    action: {
      primary: {
        background: '--rmx-color-action-primary-background',
        backgroundHover: '--rmx-color-action-primary-background-hover',
        backgroundActive: '--rmx-color-action-primary-background-active',
        foreground: '--rmx-color-action-primary-foreground',
        border: '--rmx-color-action-primary-border',
      },
      secondary: {
        background: '--rmx-color-action-secondary-background',
        backgroundHover: '--rmx-color-action-secondary-background-hover',
        backgroundActive: '--rmx-color-action-secondary-background-active',
        foreground: '--rmx-color-action-secondary-foreground',
        border: '--rmx-color-action-secondary-border',
      },
      danger: {
        background: '--rmx-color-action-danger-background',
        backgroundHover: '--rmx-color-action-danger-background-hover',
        backgroundActive: '--rmx-color-action-danger-background-active',
        foreground: '--rmx-color-action-danger-foreground',
        border: '--rmx-color-action-danger-border',
      },
    },
    success: {
      background: '--rmx-color-success-background',
      backgroundHover: '--rmx-color-success-background-hover',
      backgroundActive: '--rmx-color-success-background-active',
      foreground: '--rmx-color-success-foreground',
      border: '--rmx-color-success-border',
    },
    warning: {
      background: '--rmx-color-warning-background',
      backgroundHover: '--rmx-color-warning-background-hover',
      backgroundActive: '--rmx-color-warning-background-active',
      foreground: '--rmx-color-warning-foreground',
      border: '--rmx-color-warning-border',
    },
  },
} satisfies ThemeVariableTree

export const themeVariableNames: ThemeVariableNames = themeVariableNamesSource

type MapLeaves<source, leaf> = source extends string
  ? leaf
  : {
      [key in keyof source]: MapLeaves<source[key], leaf>
    }

type ThemeValue = string | number
type ThemeContract = MapLeaves<ThemeVariableNames, string>
export type ThemeValues = MapLeaves<typeof themeVariableNames, ThemeValue>
export type ThemeVars = Readonly<Record<string, string>>
export type CreateThemeOptions = {
  selector?: string
  reset?: boolean
}
export type ThemeStyleProps = {
  nonce?: string | undefined
}

type ThemeRenderer = (handle: Handle<ThemeStyleProps>) => () => RemixElement

export type ThemeComponent = ThemeRenderer & {
  Style: ThemeRenderer
  cssText: string
  selector: string
  values: ThemeValues
  vars: ThemeVars
}

export const theme: ThemeContract = createThemeContract(themeVariableNames)

function createThemeContract<tree extends ThemeVariableTree>(tree: tree): MapLeaves<tree, string> {
  return mapTreeLeaves(tree, (variableName) => `var(${variableName})`) as MapLeaves<tree, string>
}

function mapTreeLeaves(
  tree: ThemeVariableTree,
  mapLeaf: (value: string) => string,
): ThemeVariableTree {
  let output: ThemeVariableTree = {}

  for (let [key, value] of Object.entries(tree)) {
    if (typeof value === 'string') {
      output[key] = mapLeaf(value)
      continue
    }

    output[key] = mapTreeLeaves(value, mapLeaf)
  }

  return output
}
