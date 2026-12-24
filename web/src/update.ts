// A page left open for days would go on running old code, so it loads itself again once the server has a newer one.
import { store, stored } from './storage'

declare const BUILD: string | undefined

const BUILD_KEY = 'agentmessage.build'

/** `busy`: something would be lost or cut off by a reload. */
export function createUpdater(busy: () => boolean, reload: () => void = () => location.reload()) {
  const mine = typeof BUILD === 'undefined' ? undefined : BUILD
  let newer = ''

  function apply() {
    const tried = () => stored<string>(BUILD_KEY, sessionStorage).id === newer
    if (!newer || busy() || tried()) return
    // Once for each: if it does not help, or cannot be noted, the page must not go round in circles.
    store(BUILD_KEY, { id: newer }, sessionStorage)
    if (tried()) reload()
  }
  // Whoever was writing is gone or done, and nobody sees the page blink.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') apply() })

  return {
    async check(): Promise<void> {
      if (!mine) return
      try {
        const build = (await (await fetch('/build.json', { cache: 'no-store' })).json() as { build?: unknown } | null)?.build
        newer = typeof build === 'string' && build !== mine ? build : ''
        apply()
      } catch {
        // A server from before there were numbers, or no connection. The next one is asked again.
      }
    },
  }
}
