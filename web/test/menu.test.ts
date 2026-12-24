// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../src/i18n'
import { messageMenu, place, type MenuOf } from '../src/menu'

setLanguage('cs')
let thread: HTMLElement, field: HTMLTextAreaElement, menu: ReturnType<typeof messageMenu>
let offer: MenuOf | undefined
const react = vi.fn(), reply = vi.fn(), copy = vi.fn()
const describe = vi.fn((_key: string) => offer)

beforeEach(() => {
  document.body.innerHTML = `<textarea></textarea><div>
    <div class="row" data-key="row:1"><div class="bubble" tabindex="-1">one <a href="https://a.cz">a</a></div></div>
    <div class="row right" data-key="row:2"><div class="bubble" tabindex="0">two</div></div>
    <div class="row typing" data-key="typing:x"><div class="bubble">…</div></div></div>`
  thread = document.querySelector('body > div')!
  field = document.querySelector('textarea')!
  vi.clearAllMocks()
  offer = { react, chosen: '👍', actions: [{ label: 'Odpovědět', run: reply }, { label: 'Kopírovat', run: copy }], footer: 'main' }
  menu = messageMenu(thread, describe)
})
afterEach(() => { menu.close(); vi.useRealTimers() })

const bubble = (i: number) => thread.querySelectorAll<HTMLElement>('.bubble')[i]
const shown = () => document.querySelector<HTMLElement>('.menu')
const items = () => [...shown()!.querySelectorAll<HTMLButtonElement>('.actions button')]
const picks = () => [...shown()!.querySelectorAll<HTMLButtonElement>('.tapback-picker button')]
const fire = (target: Element, type: string, more: object = {}) => {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), more)
  target.dispatchEvent(event)
  return event
}
const key = (name: string, target: Element = document.activeElement!) => fire(target, 'keydown', { key: name })

it('opens on a double click with six reactions, what can be done, and a footer', () => {
  fire(bubble(0), 'dblclick')
  expect(describe).toHaveBeenCalledWith('row:1')
  expect([shown()!.getAttribute('role'), shown()!.getAttribute('aria-label')]).toEqual(['menu', 'Co se zprávou'])
  expect(picks().map(b => [b.textContent, b.getAttribute('aria-checked')]).filter(([, on]) => on === 'true')).toEqual([['👍', 'true']])
  expect([picks().length, items().map(b => b.textContent), shown()!.querySelector('.stamp')!.textContent]).toEqual([6, ['Odpovědět', 'Kopírovat'], 'main'])
})

it('leaves reactions and footer out where there are none, and does not open where there is nothing to do', () => {
  offer = { actions: [{ label: 'Kopírovat', run: copy }] }
  fire(bubble(0), 'dblclick')
  expect([shown()!.querySelector('.tapback-picker'), shown()!.querySelector('.stamp')]).toEqual([null, null])
  menu.close()
  offer = undefined
  fire(bubble(0), 'dblclick')
  expect(shown()).toBeNull()
  fire(bubble(2), 'dblclick')
  expect(describe).not.toHaveBeenCalledWith('typing:x')
})

it('reacts, takes the same reaction back, and closes', () => {
  fire(bubble(0), 'dblclick')
  picks()[0].click()
  expect([react.mock.lastCall, shown()]).toEqual([['❤️'], null])
  fire(bubble(0), 'dblclick')
  picks()[1].click()
  expect(react).toHaveBeenLastCalledWith(null)
})

it('closes before it does what was chosen, so that a reply can take the cursor', () => {
  reply.mockImplementationOnce(() => { expect(shown()).toBeNull(); field.focus() })
  bubble(1).focus()
  key('Enter')
  items()[0].click()
  expect([reply.mock.calls.length, document.activeElement]).toEqual([1, field])
})

it('opens on a right click in place of the browser menu, but not over a link or selected text', () => {
  expect(fire(bubble(0), 'contextmenu').defaultPrevented).toBe(true)
  expect(shown()).not.toBeNull()
  menu.close()
  expect(fire(bubble(0).querySelector('a')!, 'contextmenu').defaultPrevented).toBe(false)
  expect(shown()).toBeNull()
  const press = () => fire(bubble(0), 'pointerdown', { pointerType: 'mouse', isPrimary: true })
  getSelection()!.selectAllChildren(bubble(0))
  press()
  expect(fire(bubble(0), 'contextmenu').defaultPrevented).toBe(false)
  getSelection()!.removeAllRanges()
  press()
  // On a Mac the press itself selects the word under it. That is not somebody's selection.
  getSelection()!.selectAllChildren(bubble(0))
  expect(fire(bubble(0), 'contextmenu').defaultPrevented).toBe(true)
  expect(getSelection()!.isCollapsed).toBe(true)
})

const finger = (type: string, x = 10, y = 10) => fire(bubble(0), type, { pointerType: 'touch', isPrimary: true, clientX: x, clientY: y })

it('opens when a finger stays on a message, and stays open when it is lifted', () => {
  vi.useFakeTimers()
  finger('pointerdown')
  vi.advanceTimersByTime(499)
  expect(shown()).toBeNull()
  vi.advanceTimersByTime(1)
  const opened = shown()
  expect(opened).not.toBeNull()
  // Android announces the same press as a right click too.
  fire(bubble(0), 'contextmenu')
  expect(shown()).toBe(opened)
  finger('pointerup')
  fire(bubble(0), 'click')
  expect(shown()).toBe(opened)
  finger('pointerdown')
  finger('pointerup')
  fire(bubble(0), 'click')
  expect(shown()).toBeNull()
})

it('does not open when the finger scrolls or leaves, nor for a mouse button held down', () => {
  vi.useFakeTimers()
  finger('pointerdown')
  finger('pointermove', 10, 25)
  vi.advanceTimersByTime(600)
  finger('pointerdown')
  finger('pointermove', 12, 12)
  finger('pointercancel')
  vi.advanceTimersByTime(600)
  fire(bubble(0), 'pointerdown', { pointerType: 'mouse', isPrimary: true, clientX: 1, clientY: 1 })
  vi.advanceTimersByTime(600)
  expect(shown()).toBeNull()
})

it('works from the keyboard alone', () => {
  bubble(1).focus()
  key('ArrowUp')
  expect(document.activeElement).toBe(bubble(0))
  key('ArrowUp')
  expect(document.activeElement).toBe(bubble(0))
  key('ArrowDown')
  expect(document.activeElement).toBe(bubble(1))
  key('Enter')
  expect(document.activeElement).toBe(picks()[0])
  key('ArrowRight')
  expect(document.activeElement).toBe(picks()[1])
  key('ArrowLeft')
  key('ArrowLeft')
  expect(document.activeElement).toBe(picks()[5])
  key('ArrowDown')
  expect(document.activeElement).toBe(items()[0])
  key('ArrowDown')
  expect(document.activeElement).toBe(items()[1])
  key('ArrowDown')
  expect(document.activeElement).toBe(picks()[0])
  key('ArrowUp')
  expect(document.activeElement).toBe(items()[1])
  key('Escape')
  expect([shown(), document.activeElement]).toEqual([null, bubble(1)])
})

it('leaves the keys of a link inside a message to the link', () => {
  const link = bubble(0).querySelector('a')!
  link.focus()
  expect(key('Enter').defaultPrevented).toBe(false)
  expect(shown()).toBeNull()
})

it('closes on a click elsewhere, on Tab, and when its message is gone', () => {
  fire(bubble(0), 'dblclick')
  document.body.click()
  expect(shown()).toBeNull()
  fire(bubble(0), 'dblclick')
  key('Tab')
  expect(shown()).toBeNull()
  fire(bubble(0), 'dblclick')
  bubble(0).remove()
  fire(thread, 'scroll')
  expect(shown()).toBeNull()
})

it('stands under the message, above it when there is no room, and always whole in the window', () => {
  const view = { width: 400, height: 600 }, size = { width: 220, height: 200 }
  const at = (left: number, top: number, width: number, height: number, right = false) => place({ left, top, width, height }, size, view, right)
  expect(at(50, 100, 100, 40)).toEqual({ left: 50, top: 146 })
  expect(at(50, 500, 100, 40)).toEqual({ left: 50, top: 294 })
  expect(at(280, 100, 100, 40, true)).toEqual({ left: 160, top: 146 })
  // A message taller than the window.
  expect(at(50, -200, 100, 900)).toEqual({ left: 50, top: 392 })
  expect(at(300, 100, 90, 40)).toEqual({ left: 172, top: 146 })
  expect(at(2, 100, 20, 40, true).left).toBe(8)
})
