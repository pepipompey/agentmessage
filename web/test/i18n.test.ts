// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { dateFormat, detectLanguage, setLanguage, t, translatePage } from '../src/i18n'

afterEach(() => {
  localStorage.clear()
  setLanguage('cs')
})

it('fills in the parameters of a phrase, in either language', () => {
  setLanguage('cs')
  expect(t('typing', { agent: 'a/b' })).toBe('a/b píše…')
  setLanguage('en')
  expect(t('typing', { agent: 'a/b' })).toBe('a/b is typing…')
})

it('translates what the page marks, and marks the page with its language', () => {
  document.body.innerHTML = '<h1 data-t="navTitle"></h1><input data-t-placeholder="search"><button data-t-label="back"></button>'
  const [h1, input, button] = ['h1', 'input', 'button'].map(tag => document.querySelector(tag)!)
  setLanguage('en')
  expect([h1.textContent, input.getAttribute('placeholder'), button.getAttribute('aria-label'), document.documentElement.lang])
    .toEqual(['Messages', 'Search', 'Back to conversations', 'en'])
  setLanguage('cs')
  translatePage()
  expect([h1.textContent, input.getAttribute('placeholder'), document.documentElement.lang]).toEqual(['Zprávy', 'Hledat', 'cs'])
})

it('remembers a language chosen by hand, and only then', () => {
  setLanguage('en')
  expect(localStorage.getItem('agentmessage.lang')).toBeNull()
  setLanguage('en', true)
  expect(localStorage.getItem('agentmessage.lang')).toBe('en')
})

it('picks Czech when the browser lists it and English otherwise, unless a choice was saved', () => {
  expect(detectLanguage(null, ['cs-CZ', 'en'])).toBe('cs')
  expect(detectLanguage(null, ['en-US', 'cs'])).toBe('cs')
  expect(detectLanguage(null, ['de'])).toBe('en')
  expect(detectLanguage(null, [])).toBe('en')
  expect(detectLanguage('cs', ['en-US'])).toBe('cs')
  expect(detectLanguage('klingon', ['cs'])).toBe('cs')
})

it('writes dates the way the language does', () => {
  setLanguage('cs')
  const day = new Date(2026, 11, 7, 9, 5).getTime()
  const form = { weekday: 'short', day: 'numeric', month: 'numeric' } as const
  expect(dateFormat(form).format(day)).toBe('po 7. 12.')
  setLanguage('en')
  expect(dateFormat(form).format(day)).toBe('Mon 07/12')
})
