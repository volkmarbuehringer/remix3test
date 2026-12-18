/**
 * Media-query tokens used by app-authored CSS. Media queries cannot read CSS
 * custom properties, so these live in a plain TS module rather than the theme
 * contract. `media.lower`/`media.higher` are literal query strings for `css()`
 * computed keys; use the preferred scale (480/640/768/900/1024/1200) for new
 * rules.
 */
export const media = {
  lower: {
    xs: '@media (max-width: 480px)',
    sm: '@media (max-width: 640px)',
    md: '@media (max-width: 768px)',
    lg: '@media (max-width: 900px)',
    xl: '@media (max-width: 1024px)',
    xxl: '@media (max-width: 1200px)',
  },
  higher: {
    xs: '@media (min-width: 481px)',
    sm: '@media (min-width: 641px)',
    md: '@media (min-width: 769px)',
    lg: '@media (min-width: 901px)',
    xl: '@media (min-width: 1025px)',
    xxl: '@media (min-width: 1201px)',
  },
  hoverHigher: {
    lg: '@media (hover: hover) and (min-width: 901px)',
    xxl: '@media (hover: hover) and (min-width: 1200px)',
  },
  hoverNoneOrLower: {
    lg: '@media (hover: none), (max-width: 900px)',
    /** Complementary to `hoverHigher.xxl`: coarse pointer or viewport <=1199px. */
    xxl: '@media (hover: none), (max-width: 1199px)',
  },
} as const
