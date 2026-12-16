import {
  Frame,
  clientEntry,
  css,
  ref,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
  type RemixElement,
  type RemixNode,
} from 'remix/component'

type LazyFrameProps = {
  src: string
  /** Named frame target, forwarded once the Frame mounts. */
  name?: string
  rootMargin?: string
  pauseAnimationsWhenInactive?: boolean
  fallback?: RemixElement | string | number | boolean | null
  children?: RemixNode
}

type IntersectionCallback = (entry: IntersectionObserverEntry) => void

type IntersectionObserverPool = {
  callbacks: Map<Element, Set<IntersectionCallback>>
  observer: IntersectionObserver
}

const defaultRootMargin = '320px 0px'
const activeRootMargin = '0px 0px 0px 0px'

// Cache the built-in descriptor at module scope so the conditional pause style
// reuses a stable descriptor across renders.
const pausedAnimationsStyle = css({
  '& *, & *::before, & *::after': {
    animationPlayState: 'paused !important',
  },
})

/**
 * Stateful LazyFrame behavior. Holds the render-visible deferral state and
 * wires the pooled observers through the host's `mix` prop.
 *
 * The controller is constructed once in `LazyFrame` setup and passed directly
 * to the host `<div>` as a `Mixable<HTMLElement>`. It deliberately avoids DOM
 * globals in its constructor and `[toMixin]()` so setup and SSR rendering stay
 * safe; all observer work happens through the browser-only `ref` descriptor.
 */
class LazyFrameController implements Mixable<HTMLElement> {
  readonly #handle: Handle<LazyFrameProps>
  #requested = false
  #active = false

  constructor(handle: Handle<LazyFrameProps>) {
    this.#handle = handle
  }

  get requested(): boolean {
    return this.#requested
  }

  [toMixin](): MixInput<HTMLElement> {
    return [
      ref<HTMLElement>(this.#observeHost),
      this.#handle.props.pauseAnimationsWhenInactive && !this.#active && pausedAnimationsStyle,
    ]
  }

  // The built-in `ref` descriptor type is module-scoped; reusing this callback
  // also keeps its arguments stable across renders.
  readonly #observeHost = (node: HTMLElement, signal: AbortSignal): void => {
    let stopLoading = observeIntersection(
      node,
      signal,
      (entry) => {
        if (!entry.isIntersecting) return

        stopLoading()
        this.#requested = true
        void this.#handle.update()
      },
      this.#handle.props.rootMargin ?? defaultRootMargin,
    )

    if (this.#handle.props.pauseAnimationsWhenInactive) {
      observeIntersection(
        node,
        signal,
        (entry) => {
          let nextActive = entry.isIntersecting
          if (this.#active === nextActive) return

          this.#active = nextActive
          void this.#handle.update()
        },
        activeRootMargin,
      )
    }
  }
}

/**
 * Defers mounting a Frame until its stable host approaches the viewport.
 *
 * `children` render on the server and remain in place until intersection, so a
 * long page can ship lightweight placeholders instead of one Frame instance
 * (and one vendor IntersectionObserver) per section. Instances with the same
 * `rootMargin` share one observer; a host is observed for its element lifetime
 * and the observer disconnects when the last host leaves.
 *
 * Once requested, the Frame mounts and stays mounted when it leaves the
 * viewport. `fallback` is the Frame's own pending slot; set
 * `pauseAnimationsWhenInactive` to pause descendant CSS animations while the
 * mounted Frame is offscreen without removing it.
 *
 * Ported from `~/remix/demos/lazy-frames/app/ui/public/lazy-frame.tsx`.
 */
export const LazyFrame = clientEntry(
  import.meta.url,
  function LazyFrame(handle: Handle<LazyFrameProps>) {
    let controller = new LazyFrameController(handle)

    return () => (
      <div data-lazy-frame="" mix={controller}>
        {controller.requested ? (
          <Frame
            src={handle.props.src}
            {...(handle.props.name !== undefined ? { name: handle.props.name } : {})}
            {...(handle.props.fallback !== undefined ? { fallback: handle.props.fallback } : {})}
          />
        ) : (
          handle.props.children
        )}
      </div>
    )
  },
)

const intersectionObserverPools = new Map<string, IntersectionObserverPool>()

function observeIntersection(
  node: Element,
  signal: AbortSignal,
  callback: IntersectionCallback,
  rootMargin: string,
): () => void {
  if (signal.aborted) return () => {}

  let pool = intersectionObserverPools.get(rootMargin)
  if (pool === undefined) {
    let callbacks = new Map<Element, Set<IntersectionCallback>>()
    let observer = new IntersectionObserver(
      (entries) => {
        for (let entry of entries) {
          for (let dispatch of callbacks.get(entry.target) ?? []) dispatch(entry)
        }
      },
      { rootMargin },
    )
    pool = { callbacks, observer }
    intersectionObserverPools.set(rootMargin, pool)
  }

  let callbacks = pool.callbacks.get(node)
  if (callbacks === undefined) {
    callbacks = new Set()
    pool.callbacks.set(node, callbacks)
    pool.observer.observe(node)
  }

  function unobserve() {
    signal.removeEventListener('abort', unobserve)

    let currentPool = intersectionObserverPools.get(rootMargin)
    if (currentPool === undefined) return
    let currentCallbacks = currentPool.callbacks.get(node)
    if (currentCallbacks === undefined || !currentCallbacks.delete(callback)) return

    if (currentCallbacks.size === 0) {
      currentPool.callbacks.delete(node)
      currentPool.observer.unobserve(node)
    }

    if (currentPool.callbacks.size === 0) {
      currentPool.observer.disconnect()
      intersectionObserverPools.delete(rootMargin)
    }
  }

  callbacks.add(callback)
  signal.addEventListener('abort', unobserve, { once: true })
  return unobserve
}
