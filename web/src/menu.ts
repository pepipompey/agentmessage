// One menu for a message: reactions, what can be done with it, and where its sender's repository stood.
import { element } from './dom'
import { t } from './i18n'

/** The six reactions Messages has. */
const TAPBACKS = ['❤️', '👍', '👎', '😂', '‼️', '❓']
const HOLD_MS = 500, HOLD_SLACK = 10, GAP = 6, EDGE = 8

export type MenuOf = {
  /** Null takes back the one chosen before. */
  react?: (emoji: string | null) => void
  chosen?: string
  actions: { label: string; run: () => void; danger?: boolean }[]
  footer?: string
}
type Box = { left: number; top: number; width: number; height: number }

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))

/** Under the message, above it if it would not fit there, and whole in the window whatever happens. */
export function place(message: Box, size: { width: number; height: number }, view: { width: number; height: number }, right: boolean): { left: number; top: number } {
  const under = message.top + message.height + GAP
  const above = message.top - size.height - GAP
  const top = under + size.height > view.height - EDGE && above >= EDGE ? above : under
  return {
    left: clamp(right ? message.left + message.width - size.width : message.left, EDGE, view.width - size.width - EDGE),
    top: clamp(top, EDGE, view.height - size.height - EDGE),
  }
}

/** Opens over a bubble in `thread` on a double click, a right click, a long press or Enter. `describe` gets the key of its row. */
export function messageMenu(thread: HTMLElement, describe: (key: string) => MenuOf | null | undefined) {
  let shown: { menu: HTMLElement; bubble: HTMLElement; before: Element | null } | null = null
  let hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null
  let selected = false // some of the message was selected before the button was pressed
  let lifting = false // the finger that opened the menu is still down; its click is not a click elsewhere

  const bubbleAt = (target: EventTarget | null) => (target as HTMLElement).closest<HTMLElement>('.row:not(.typing) > .bubble')

  function close() {
    if (!shown) return
    const { menu, before } = shown
    const inside = menu.contains(document.activeElement)
    shown = null
    menu.remove()
    if (inside) (before as HTMLElement | null)?.focus({ preventScroll: true })
  }

  function follow() {
    if (!shown) return
    const { menu, bubble } = shown
    if (!bubble.isConnected) return close()
    const { left, top } = place(bubble.getBoundingClientRect(), { width: menu.offsetWidth, height: menu.offsetHeight }, { width: innerWidth, height: innerHeight }, bubble.parentElement!.classList.contains('right'))
    menu.style.left = `${left}px`
    menu.style.top = `${top}px`
  }

  function open(bubble: HTMLElement) {
    if (shown?.bubble === bubble) return
    close()
    const offer = describe(bubble.parentElement!.dataset.key ?? '')
    if (!offer) return
    const { react, chosen, actions, footer } = offer
    const button = (className: string, label: string, run: () => void) => {
      const node = element('button', className, label)
      node.type = 'button'
      node.setAttribute('role', 'menuitem')
      // Closed first: what was chosen may want the cursor somewhere else.
      node.addEventListener('click', () => { close(); run() })
      return node
    }
    const menu = element('div', 'menu')
    menu.setAttribute('role', 'menu')
    menu.setAttribute('aria-label', t('actions'))
    if (react) {
      const bar = element('div', 'tapback-picker')
      bar.append(...TAPBACKS.map(emoji => {
        const pick = button(emoji === chosen ? 'pick chosen' : 'pick', emoji, () => react(emoji === chosen ? null : emoji))
        pick.setAttribute('role', 'menuitemradio')
        pick.setAttribute('aria-checked', String(emoji === chosen))
        return pick
      }))
      menu.append(bar)
    }
    const list = element('div', 'actions')
    list.append(...actions.map(({ label, run, danger }) => button(danger ? 'danger' : '', label, run)))
    if (footer) list.append(element('p', 'stamp', footer))
    menu.append(list)
    shown = { menu, bubble, before: document.activeElement }
    // Outside the conversation, which would cut it off and scroll with it.
    document.body.append(menu)
    follow()
    menu.querySelector('button')?.focus({ preventScroll: true })
  }

  const release = () => { clearTimeout(hold?.timer); hold = null }

  thread.addEventListener('dblclick', event => {
    const bubble = bubbleAt(event.target)
    if (!bubble || (event.target as HTMLElement).closest('a, button')) return
    getSelection()?.removeAllRanges()
    open(bubble)
  })
  thread.addEventListener('contextmenu', event => {
    const bubble = bubbleAt(event.target)
    // The browser's own menu copies a link or the selected words.
    if (!bubble || (event.target as HTMLElement).closest('a') || selected) return
    event.preventDefault()
    getSelection()?.removeAllRanges()
    open(bubble)
  })
  thread.addEventListener('pointerdown', event => {
    release()
    const bubble = bubbleAt(event.target)
    // Asked now: on a Mac a right click selects the word under it before the menu is due.
    const selection = getSelection()
    selected = !!bubble && !!selection && !selection.isCollapsed && bubble.contains(selection.anchorNode)
    if (!bubble || event.pointerType === 'mouse' || !event.isPrimary) return
    hold = { x: event.clientX, y: event.clientY, timer: setTimeout(() => { hold = null; lifting = true; open(bubble) }, HOLD_MS) }
  })
  thread.addEventListener('pointermove', event => {
    if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLACK) release()
  })
  for (const type of ['pointerup', 'pointercancel']) thread.addEventListener(type, release)
  thread.addEventListener('scroll', () => { release(); follow() })
  thread.addEventListener('keydown', event => {
    const bubble = event.target as HTMLElement
    if (bubbleAt(bubble) !== bubble) return
    if (event.key === 'Enter' || event.key === ' ') open(bubble)
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const all = [...thread.querySelectorAll<HTMLElement>('.row:not(.typing) > .bubble')]
      all[all.indexOf(bubble) + (event.key === 'ArrowUp' ? -1 : 1)]?.focus()
    } else return
    event.preventDefault()
  })

  // A press elsewhere comes before any click, so the click that ends a long press is the only one let through.
  document.addEventListener('pointerdown', () => { lifting = false }, true)
  document.addEventListener('click', event => {
    if (lifting) lifting = false
    else if (shown && !shown.menu.contains(event.target as Node)) close()
  })
  window.addEventListener('resize', follow)
  document.addEventListener('keydown', event => {
    if (!shown) return
    const { menu } = shown
    const picks = [...menu.querySelectorAll<HTMLElement>('.pick')], items = [...menu.querySelectorAll<HTMLElement>('.actions button')]
    const at = document.activeElement as HTMLElement
    const step = (list: HTMLElement[], by: number) => list[(list.indexOf(at) + by + list.length) % list.length]
    // Left and right among the reactions; up and down through the list, where all the reactions are one stop.
    const column = [...picks.slice(0, 1), ...items]
    const row = picks.includes(at)
    const next = event.key === 'ArrowRight' && row ? step(picks, 1) : event.key === 'ArrowLeft' && row ? step(picks, -1)
      : event.key === 'ArrowDown' ? (row ? items[0] : step(column, 1)) : event.key === 'ArrowUp' ? (row ? items.at(-1) : step(column, -1)) : undefined
    if (event.key === 'Escape' || event.key === 'Tab') close()
    else if (!next) return
    event.preventDefault()
    next?.focus()
  })

  return { close }
}
