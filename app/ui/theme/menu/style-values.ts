import { theme } from '../theme.ts'

type ComponentActionColors = {
  readonly background: string
  readonly backgroundHover: string
  readonly backgroundActive: string
  readonly foreground: string
  readonly border: string
}

type ComponentStyleValues = {
  readonly space: {
    readonly none: string
    readonly xs: string
    readonly sm: string
    readonly md: string
    readonly lg: string
  }
  readonly radius: {
    readonly md: string
    readonly lg: string
    readonly xl: string
    readonly full: string
  }
  readonly fontFamily: {
    readonly sans: string
  }
  readonly fontSize: {
    readonly xs: string
    readonly sm: string
    readonly md: string
  }
  readonly lineHeight: {
    readonly normal: string
    readonly relaxed: string
  }
  readonly fontWeight: {
    readonly normal: string
    readonly medium: string
  }
  readonly control: {
    readonly height: {
      readonly sm: string
      readonly md: string
      readonly lg: string
    }
  }
  readonly surface: {
    readonly lvl0: string
    readonly lvl1: string
    readonly lvl2: string
    readonly lvl3: string
    readonly lvl4: string
  }
  readonly shadow: {
    readonly xs: string
    readonly sm: string
    readonly md: string
  }
  readonly colors: {
    readonly text: {
      readonly primary: string
      readonly secondary: string
      readonly muted: string
    }
    readonly border: {
      readonly subtle: string
      readonly default: string
    }
    readonly focus: {
      readonly ring: string
    }
    readonly action: {
      readonly primary: ComponentActionColors
      readonly secondary: ComponentActionColors
      readonly danger: ComponentActionColors
    }
  }
}

// The menu wrapper keeps the vendor component's shape but reads every value
// from the app theme contract, so context menus use the same indigo brand,
// status and surface tokens as the rest of the product. Values are
// `var(--rmx-*)` references emitted through css(), so light/dark mode follows
// the document theme without a second palette.
export const componentStyleValues: ComponentStyleValues = {
  space: {
    none: theme.space.none,
    xs: theme.space.xs,
    sm: theme.space.sm,
    md: theme.space.md,
    lg: theme.space.lg,
  },
  radius: {
    md: theme.radius.md,
    lg: theme.radius.lg,
    xl: theme.radius.xl,
    full: theme.radius.full,
  },
  fontFamily: {
    sans: theme.fontFamily.sans,
  },
  fontSize: {
    xs: theme.fontSize.xs,
    sm: theme.fontSize.sm,
    md: theme.fontSize.md,
  },
  lineHeight: {
    normal: theme.lineHeight.normal,
    relaxed: theme.lineHeight.relaxed,
  },
  fontWeight: {
    normal: theme.fontWeight.normal,
    medium: theme.fontWeight.medium,
  },
  control: {
    height: {
      sm: theme.control.height.sm,
      md: theme.control.height.md,
      lg: theme.control.height.lg,
    },
  },
  surface: {
    lvl0: theme.surface.lvl0,
    lvl1: theme.surface.lvl1,
    lvl2: theme.surface.lvl2,
    lvl3: theme.surface.lvl3,
    lvl4: theme.surface.lvl4,
  },
  shadow: {
    xs: theme.shadow.xs,
    sm: theme.shadow.sm,
    md: theme.shadow.md,
  },
  colors: {
    text: {
      primary: theme.colors.text.primary,
      secondary: theme.colors.text.secondary,
      muted: theme.colors.text.muted,
    },
    border: {
      subtle: theme.colors.border.subtle,
      default: theme.colors.border.default,
    },
    focus: {
      ring: theme.colors.focus.ring,
    },
    action: {
      primary: theme.colors.action.primary,
      secondary: theme.colors.action.secondary,
      danger: theme.colors.action.danger,
    },
  },
}
