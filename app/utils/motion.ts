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
type StaticExitConfig = Exclude<ExitConfig, (node: Element) => unknown>

/**
 * Entrance config. Call this where the mixin is created (render), not at module
 * load: guide 07 §"Reduced-motion behavior" and the vendor animation README
 * both require the preference to be read at the moment the node is inserted.
 * A module constant would keep animating WAAPI work after the OS preference
 * changes mid-session (the shell's CSS guard cannot stop WAAPI).
 */
export function entrance(config: AnimationConfig): AnimationConfig {
  return prefersReducedMotion() ? false : config
}

/**
 * Exit config. Returns the lazy callback form (#12481) so
 * `prefersReducedMotion()` is read when removal begins, not when the entry
 * module loads — a live preference change then takes effect on the next exit.
 * Returning `false` skips the animation and removes the node immediately.
 */
export function exit(config: StaticExitConfig): (node: Element) => StaticExitConfig {
  return () => (prefersReducedMotion() ? false : config)
}
