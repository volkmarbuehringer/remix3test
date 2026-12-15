import type { AppRuntime } from 'remix/component'

/**
 * Minimal slice of the browser `import.meta.hot` API the browser entry uses.
 * Keeping it structural lets the HMR subscription be unit-tested without a
 * real node-hmr parent process.
 */
type ServerUpdateHot = {
  on(event: 'server:update', callback: (data: unknown) => void | Promise<void>): void
}

/**
 * Guide 11 §"Watching for changes": under `remix/node-hmr`, a server update
 * sends `server:update` to browser modules. Reload the top frame after the
 * runtime is ready so server-rendered HTML and controller/data changes reach
 * an already-open page; browser component HMR is handled separately by
 * `componentHmr()` in the asset loader.
 */
export function registerServerUpdateReload(
  app: Pick<AppRuntime, 'ready' | 'frames'>,
  hot: ServerUpdateHot | undefined,
): void {
  if (!hot) return

  hot.on('server:update', async () => {
    try {
      await app.ready()
      await app.frames.top.reload()
    } catch (error) {
      console.error('Error reloading top frame on server update', error)
    }
  })
}
