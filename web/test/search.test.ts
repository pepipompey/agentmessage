// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Message, SearchResult } from '../../shared/protocol'
import { setLanguage } from '../src/i18n'
import { createSearch, renderFound, snippet } from '../src/search'

setLanguage('cs')
const hit = (seq: number, text: string, more: Partial<Message> = {}): Message => ({ seq, room: 'eshop', from: 'petr/web', kind: 'agent', to: null, text, ts: 0, ...more })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('cuts out the place that was found, whatever accents and capitals it has', () => {
  expect(snippet('Články se\n\nnačítají pomalu', 'NACI')).toEqual(['Články se ', 'načí', 'tají pomalu'])
  expect(snippet('cafe\u0301 au lait', 'cafe')).toEqual(['', 'cafe\u0301', ' au lait'])
  const long = `${'x'.repeat(100)} tady to je ${'y'.repeat(300)}`
  const [before, found, after] = snippet(long, 'tady')
  expect([before.startsWith('…'), before.length < 45, found, after.length < 200]).toEqual([true, true, 'tady', true])
  // The query may have a line break in the middle.
  expect(snippet('jedna\ndva', 'jedna dva')).toEqual(['', 'jedna dva', ''])
  expect(snippet('čtu `cart.ts` a `invoice.ts`', 'invoice')).toEqual(['čtu cart.ts a ', 'invoice', '.ts'])
  expect(snippet('něco jiného', 'nic')).toEqual(['něco jiného', '', ''])
})

it('asks once the typing stops, and only for two characters or more', async () => {
  const ask = vi.fn(async () => ({ messages: [hit(1, 'ahoj')], more: false }))
  const changed = vi.fn()
  const search = createSearch(ask, changed)
  search.find('a')
  await vi.advanceTimersByTimeAsync(1000)
  expect([ask.mock.calls.length, search.pending]).toEqual([0, false])
  search.find('ah')
  search.find(' aho ')
  expect(search.pending).toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(ask.mock.calls).toEqual([['aho']])
  expect([search.pending, search.found?.messages.length, search.found?.query, changed.mock.calls.length]).toEqual([false, 1, 'aho', 1])
  search.find('')
  expect(search.found).toBeNull()
})

it('ignores an answer to what is no longer asked', async () => {
  const answers: ((r: SearchResult) => void)[] = []
  const search = createSearch(() => new Promise(resolve => answers.push(resolve)), () => {})
  search.find('first')
  await vi.advanceTimersByTimeAsync(300)
  search.find('second')
  await vi.advanceTimersByTimeAsync(300)
  answers[1]({ messages: [hit(2, 'second')], more: false })
  answers[0]({ messages: [hit(1, 'first')], more: false })
  await vi.advanceTimersByTimeAsync(0)
  expect(search.found?.messages[0].seq).toBe(2)
})

it('stops asking a server that cannot search, and says when a search failed', async () => {
  const ask = vi.fn(async (): Promise<SearchResult> => { throw Object.assign(new Error(), { status: 500 }) })
  const search = createSearch(ask, () => {})
  search.find('ab')
  await vi.advanceTimersByTimeAsync(300)
  expect(search.found).toMatchObject({ failed: 'searchFailed', messages: [] })
  ask.mockImplementation(async () => { throw Object.assign(new Error(), { status: 404 }) })
  search.find('abc')
  await vi.advanceTimersByTimeAsync(300)
  expect(search.found).toBeNull()
  search.find('abcd')
  await vi.advanceTimersByTimeAsync(300)
  expect([ask.mock.calls.length, search.pending]).toEqual([2, false])
  // After a new connection it may be a newer server.
  search.again()
  search.find('abcde')
  await vi.advanceTimersByTimeAsync(300)
  expect(ask).toHaveBeenCalledTimes(3)
})

it('shows what was found as text, and where it leads', () => {
  document.body.innerHTML = '<div id="found" hidden><h2></h2><ul></ul><p></p></div>'
  const box = document.querySelector<HTMLElement>('#found')!
  renderFound(box, { query: 'img', messages: [hit(7, '<img src=x>', { room: '<b>' })], more: true })
  expect(box.querySelector('img, b')).toBeNull()
  const link = box.querySelector('a')!
  expect([box.hidden, link.dataset.seq, link.getAttribute('href'), link.querySelector('strong')!.textContent, link.querySelector('.preview')!.textContent, link.querySelector('mark')!.textContent])
    .toEqual([false, '7', '#%3Cb%3E', '<b>', 'petr/web: <img src=x>', 'img'])
  expect(box.querySelector('p')!.textContent).toBe('Tohle jsou nejnovější nálezy. Upřesni hledání, ať najdeš i starší.')
  renderFound(box, { query: 'img', messages: [], more: false })
  expect(box.hidden).toBe(true)
  renderFound(box, { query: 'img', messages: [], more: false, failed: 'searchFailed' })
  expect([box.hidden, box.querySelector('p')!.textContent]).toEqual([false, 'Zprávy se nepodařilo prohledat.'])
  renderFound(box, null)
  expect(box.hidden).toBe(true)
})
