import { clientEntry, type Handle } from 'remix/component'
import { lockScroll } from '../utils/scroll-lock.ts'

function hasPanel(searchParams: string): boolean {
  let params = new URLSearchParams(searchParams)
  return !!(params.get('editing') || params.get('deleting') || params.get('creating') === 'true')
}

export const AppointmentsScrollLock = clientEntry(
  import.meta.url + '#AppointmentsScrollLock',
  function AppointmentsScrollLockEntry(handle: Handle) {
    let unlockScroll: (() => void) | null = null

    function update() {
      if (unlockScroll) {
        unlockScroll()
        unlockScroll = null
      }
      if (hasPanel(location.search)) {
        unlockScroll = lockScroll()
      }
    }

    // Browser-only setup runs after the client commit (guide 04 §"Server and
    // browser work"): `queueTask` is a no-op during SSR, so setup/render never
    // touch `document`/`location` (and the first client render still matches
    // the server output).
    handle.queueTask(() => {
      if (handle.signal.aborted) return
      update()
      addEventListener('popstate', update, { signal: handle.signal })
    })

    handle.signal.addEventListener('abort', () => {
      if (unlockScroll) unlockScroll()
      unlockScroll = null
    })

    return () => null
  },
)
