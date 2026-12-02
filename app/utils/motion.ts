import {
  prefersReducedMotion,
  type animateEntrance,
  type animateExit,
} from '@remix-run/ui/animation'

// Re-exported so motion call sites keep importing one app-level facade. The
// vendor helper is SSR-safe: it returns false without `window.matchMedia`.
export { prefersReducedMotion }

type AnimationConfig = Parameters<typeof animateEntrance>[0]
type ExitConfig = Parameters<typeof animateExit>[0]

export function entrance(config: AnimationConfig): AnimationConfig {
  return prefersReducedMotion() ? false : config
}

/** Exit config; returns `false` so the node is removed immediately under reduced motion. */
export function exit(config: ExitConfig): ExitConfig {
  return prefersReducedMotion() ? false : config
}
