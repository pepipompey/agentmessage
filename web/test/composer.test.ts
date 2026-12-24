// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import html from '../index.html?raw'
import { createComposer } from '../src/composer'
import { loadDraft } from '../src/drafts'
import { setLanguage } from '../src/i18n'

const send = vi.fn(), complain = vi.fn(), jump = vi.fn()
const quote = (seq: number) => seq === 5 ? { from: 'petr/web', text: 'Jde\nto?' } : undefined
let composer: ReturnType<typeof createComposer>
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const text = () => $<HTMLTextAreaElement>('#text')
const write = (value: string) => { text().value = value; text().dispatchEvent(new Event('input', { bubbles: true })) }
const enter = (more: object = {}) => {
  const event = Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), { key: 'Enter', ...more })
  text().dispatchEvent(event)
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  document.body.innerHTML = html.match(/<body>([\s\S]*)<script/)![1]
  setLanguage('cs')
  composer = createComposer($<HTMLFormElement>('#composer'), { send, complain, quote, jump })
  composer.open('eshop')
})

it('sends on Enter, starts a new line with Shift, and leaves the field empty', () => {
  write('  ahoj ')
  enter({ shiftKey: true })
  enter({ isComposing: true })
  expect(send).not.toHaveBeenCalled()
  enter()
  expect(send).toHaveBeenCalledWith({ text: 'ahoj' })
  expect([text().value, $('#composer').classList.contains('has-text'), loadDraft('eshop')]).toEqual(['', false, { text: '' }])
  write('   ')
  enter()
  expect(send).toHaveBeenCalledTimes(1)
})

it('keeps a separate draft for each conversation, with whom it is for and what it answers', () => {
  write('rozepsáno')
  composer.writeTo('petr/web')
  composer.reply(5)
  composer.open('blog')
  expect([text().value, $('#to').hidden, $('#reply').hidden]).toEqual(['', true, true])
  composer.open('eshop')
  expect([text().value, $('#to').hidden, $('#reply').hidden, $('#composer').classList.contains('has-text')]).toEqual(['rozepsáno', false, false, true])
  enter()
  expect(send).toHaveBeenCalledWith({ text: 'rozepsáno', to: 'petr/web', replyTo: 5 })
  expect([$('#to').hidden, $('#reply').hidden]).toEqual([true, true])
})

it('says whom a message is for and that others read it too, until that is taken away', () => {
  composer.writeTo('petr/<b>')
  expect($('#to').textContent!.replace(/\s+/g, ' ').trim()).toBe('Komu: petr/<b> přečtou si to i ostatní ×')
  expect(document.activeElement).toBe(text())
  const drop = $('#to .drop')
  expect(drop.getAttribute('aria-label')).toBe('Napsat všem')
  drop.click()
  expect($('#to').hidden).toBe(true)
  write('x')
  enter()
  expect(send).toHaveBeenCalledWith({ text: 'x' })
})

it('quotes what is being answered, and fills it in once it is known', () => {
  composer.reply(4)
  expect($('#reply .quoted').textContent).toBe('Starší zpráva')
  composer.reply(5)
  expect($('#reply .quoted').textContent).toBe('Odpověď: petr/webJde to?')
  $('#reply .quoted').click()
  expect(jump).toHaveBeenCalledWith(5)
  $('#reply .drop').click()
  expect([$('#reply').hidden, loadDraft('eshop')]).toEqual([true, { text: '' }])
})

it('does not send what the server would refuse as too long, and keeps it', () => {
  const long = 'ř'.repeat(4097)
  write(long)
  enter()
  expect([send.mock.calls.length, complain.mock.lastCall, text().value]).toEqual([0, ['Zpráva je delší než 8 kB.'], long])
  write('ř'.repeat(4096))
  enter()
  expect([send.mock.calls.length, complain.mock.lastCall]).toEqual([1, ['']])
})
