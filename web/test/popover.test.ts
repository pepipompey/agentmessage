// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { createPopover } from '../src/popover'

const popover = createPopover()
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const panel = () => {
  const node = document.createElement('div')
  node.id = 'panel'
  node.innerHTML = '<button>in</button>'
  return node
}
beforeEach(() => {
  popover.close()
  document.body.innerHTML = '<button id="one">1</button><button id="two">2</button>'
  for (const id of ['one', 'two']) $(`#${id}`).addEventListener('click', event => popover.toggle(event.currentTarget as HTMLElement, panel))
})

it('opens beside its button, and the same button closes it again', () => {
  $('#one').focus()
  $('#one').click()
  expect([!!$('#panel'), $('#one').getAttribute('aria-expanded'), document.activeElement]).toEqual([true, 'true', $('#panel button')])
  $('#panel button').click()
  expect($('#panel')).not.toBeNull()
  $('#one').click()
  expect([$('#panel'), $('#one').getAttribute('aria-expanded'), document.activeElement]).toEqual([null, 'false', $('#one')])
})

it('closes on Escape and on a click elsewhere; another button opens its own', () => {
  $('#one').click()
  $('#two').click()
  expect([document.querySelectorAll('#panel').length, $('#one').getAttribute('aria-expanded'), $('#two').getAttribute('aria-expanded')]).toEqual([1, 'false', 'true'])
  document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
  expect($('#panel')).toBeNull()
  $('#one').click()
  document.body.click()
  expect($('#panel')).toBeNull()
})

it('goes away with the button it belongs to', () => {
  $('#one').click()
  $('#one').remove()
  popover.check()
  expect($('#panel')).toBeNull()
})

it('does not take the cursor from a field somebody clicked', () => {
  const field = document.createElement('input')
  document.body.append(field)
  $('#one').click()
  field.focus()
  field.click()
  expect([$('#panel'), document.activeElement]).toEqual([null, field])
  vi.restoreAllMocks()
})
