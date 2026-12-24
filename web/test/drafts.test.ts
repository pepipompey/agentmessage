// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import { clearDrafts, loadDraft, saveDraft } from '../src/drafts'

beforeEach(() => localStorage.clear())

it('keeps what was being written in each conversation', () => {
  saveDraft('eshop', { text: 'ahoj', to: 'petr/web', replyTo: 5 })
  saveDraft('blog', { text: 'jiné' })
  expect(loadDraft('eshop')).toEqual({ text: 'ahoj', to: 'petr/web', replyTo: 5 })
  expect(loadDraft('blog')).toEqual({ text: 'jiné' })
  expect(loadDraft('nic')).toEqual({ text: '' })
  // A conversation may be called anything.
  expect(loadDraft('constructor')).toEqual({ text: '' })
})

it('forgets a draft that is empty, but not one that still says to whom', () => {
  saveDraft('eshop', { text: 'ahoj' })
  saveDraft('eshop', { text: '' })
  expect(localStorage.getItem('agentmessage.drafts')).toBe('{}')
  saveDraft('eshop', { text: '', to: 'petr/web' })
  expect(loadDraft('eshop').to).toBe('petr/web')
  clearDrafts()
  expect(loadDraft('eshop')).toEqual({ text: '' })
})

it('starts anew when what is stored cannot be read', () => {
  localStorage.setItem('agentmessage.drafts', '{oops')
  expect(loadDraft('eshop')).toEqual({ text: '' })
  saveDraft('eshop', { text: 'x' })
  expect(loadDraft('eshop')).toEqual({ text: 'x' })
})
