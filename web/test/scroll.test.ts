// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { scroller } from '../src/scroll'

/** A conversation 1000 px long in a window of 400 px; happy-dom itself measures nothing. */
function setup() {
  const el = document.createElement('div')
  let top = 0, height = 1000
  Object.defineProperties(el, {
    clientHeight: { get: () => 400 },
    scrollHeight: { get: () => height },
    scrollTop: { get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, height - 400)) } },
  })
  const smooth: number[] = []
  el.scrollTo = ((options: ScrollToOptions) => { if (options.behavior === 'smooth') smooth.push(options.top!); else el.scrollTop = options.top! }) as typeof el.scrollTo
  const moved = vi.fn()
  const scroll = scroller(el, moved)
  const to = (value: number) => { el.scrollTop = value; el.dispatchEvent(new Event('scroll')) }
  return { el, scroll, to, moved, smooth, grow: (by: number) => { height += by } }
}

it('knows whether the end is in view', () => {
  const { scroll, to, moved } = setup()
  scroll.toEnd()
  expect(scroll.atEnd).toBe(true)
  to(100)
  expect([scroll.atEnd, moved.mock.calls.length]).toEqual([false, 1])
  to(500)
  expect(scroll.atEnd).toBe(true)
})

it('still counts as being at the end while a tall message slides in', () => {
  const { scroll, to, grow, smooth } = setup()
  scroll.toEnd()
  grow(900)
  scroll.toEnd(true)
  expect(smooth).toHaveLength(1)
  to(700)
  expect(scroll.atEnd).toBe(true)
  // Until somebody scrolls the other way.
  to(650)
  expect(scroll.atEnd).toBe(false)
})

it('looks again when a block was unfolded', () => {
  const { scroll, grow } = setup()
  scroll.toEnd()
  grow(500)
  scroll.check()
  expect(scroll.atEnd).toBe(false)
})

it('keeps what is being read in place when something is added above', () => {
  const { el, scroll, to, grow } = setup()
  to(100)
  scroll.keep(() => grow(800))
  expect(el.scrollTop).toBe(900)
})

it('brings a message under the bar, or to the middle', () => {
  const { el, scroll } = setup()
  el.scrollTop = 100
  const node = document.createElement('p')
  node.getBoundingClientRect = () => ({ top: 300, height: 40 }) as DOMRect
  scroll.toNode(node, 'middle')
  expect(el.scrollTop).toBe(100 + 300 - 180)
  expect(scroll.atEnd).toBe(false)
  el.style.paddingTop = '128px'
  el.scrollTop = 100
  document.body.append(el)
  scroll.toNode(node, 'start')
  expect(el.scrollTop).toBe(100 + 300 - 128)
})
