// A small panel beside the button that opened it. There is only one at a time.
import { place } from './menu'

export function createPopover() {
  let shown: { panel: HTMLElement; anchor: HTMLElement } | null = null

  function close() {
    if (!shown) return
    const { panel, anchor } = shown
    const inside = panel.contains(document.activeElement)
    shown = null
    panel.remove()
    anchor.setAttribute('aria-expanded', 'false')
    if (inside) anchor.focus({ preventScroll: true })
  }

  /** What is in it or around it has changed. */
  function check() {
    if (!shown) return
    const { panel, anchor } = shown
    if (!anchor.isConnected) return close()
    const { left, top } = place(anchor.getBoundingClientRect(), { width: panel.offsetWidth, height: panel.offsetHeight }, { width: innerWidth, height: innerHeight }, false)
    panel.style.left = `${left}px`
    panel.style.top = `${top}px`
  }

  // Before the click reaches what was clicked: that may open another one. The button itself closes its own.
  document.addEventListener('click', event => {
    const target = event.target as Node
    if (shown && !shown.panel.contains(target) && !shown.anchor.contains(target)) close()
  }, true)
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close() })
  window.addEventListener('resize', check)

  return {
    close, check,
    /** Opens what `draw` makes, or closes it if it belongs to this very button. */
    toggle(anchor: HTMLElement, draw: () => HTMLElement): void {
      const again = shown?.anchor === anchor
      close()
      if (again) return
      const panel = draw()
      panel.classList.add('popover')
      shown = { panel, anchor }
      anchor.setAttribute('aria-expanded', 'true')
      document.body.append(panel)
      check()
      panel.querySelector('button')?.focus({ preventScroll: true })
    },
  }
}
export type Popover = ReturnType<typeof createPopover>
