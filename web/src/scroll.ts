// Where the conversation is scrolled to, and whether its end is in view.

const NEAR = 160

/** `moved` is called after every scroll, whoever caused it. */
export function scroller(thread: HTMLElement, moved: () => void) {
  let atEnd = true
  let last = thread.scrollTop
  const near = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < NEAR
  const settle = () => { atEnd = near(); last = thread.scrollTop }
  const go = (top: number, smooth: boolean) => thread.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })

  thread.addEventListener('scroll', () => {
    // On its way down past a tall message it is not near yet, but nobody has left. Only going up is leaving.
    if (near()) atEnd = true
    else if (thread.scrollTop < last) atEnd = false
    last = thread.scrollTop
    moved()
  })
  // A phone's keyboard or a longer message being written takes room from the conversation; its end stays in view.
  new ResizeObserver(() => { if (atEnd) go(thread.scrollHeight, false) }).observe(thread)

  return {
    get atEnd() { return atEnd },
    check: settle,
    toEnd(smooth = false): void {
      atEnd = true
      go(thread.scrollHeight, smooth)
      last = thread.scrollTop
    },
    /** To the first line under the bar, or to the middle. Only this element moves: `scrollIntoView` would also shift a screen that is still sliding in. */
    toNode(node: HTMLElement, place: 'start' | 'middle', smooth = false): void {
      const { top, height } = node.getBoundingClientRect()
      const offset = place === 'start' ? parseFloat(getComputedStyle(thread).paddingTop) || 0 : (thread.clientHeight - height) / 2
      atEnd = false
      go(thread.scrollTop + top - thread.getBoundingClientRect().top - offset, smooth)
      settle()
    },
    /** Draws something above what is being read without moving it. */
    keep(draw: () => void): void {
      const below = thread.scrollHeight - thread.scrollTop
      draw()
      thread.scrollTop = thread.scrollHeight - below
      last = thread.scrollTop
    },
  }
}
export type Scroller = ReturnType<typeof scroller>
