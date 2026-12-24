// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import html from '../index.html?raw'
import type { Trash } from '../../shared/protocol'
import { setLanguage } from '../src/i18n'
import { createTrash } from '../src/trash'

setLanguage('cs')
const DAY = 86_400_000, NOW = 1_800_000_000_000
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const entry = (id: string, more: Partial<Trash> = {}): Trash => ({ id, room: 'eshop', by: 'anna', at: NOW - DAY, messages: 3, ...more })
const wait = () => vi.advanceTimersByTimeAsync(0)

let list: Trash[] | number
let refuse: Record<string, number>
let calls: { path: string; body?: any }[]
const gone = vi.fn(), open = vi.fn(), complain = vi.fn(), note = vi.fn()
const make = () => createTrash({ me: () => 'anna', room: () => 'eshop', gone, open, complain, note })
const items = () => [...document.querySelectorAll<HTMLElement>('#trash li')]
const buttons = (i = 0) => [...items()[i].querySelectorAll('button')]
const posted = (path: string) => calls.filter(c => c.path === path && c.body).map(c => c.body)

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.clearAllMocks()
  document.body.innerHTML = html.match(/<body>([\s\S]*)<script/)![1]
  list = []
  refuse = {}
  calls = []
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined })
    if (refuse[path]) return Response.json({ error: 'x' }, { status: refuse[path] })
    if (path === '/api/trash') return typeof list === 'number' ? new Response('{}', { status: list }) : Response.json(list)
    return new Response(null, { status: 204 })
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('shows nothing when nothing was deleted, or the server cannot restore', async () => {
  const trash = make()
  await trash.load()
  expect([$('#trash').hidden, trash.known]).toEqual([true, true])
  list = 404
  await trash.load()
  expect([$('#trash').hidden, trash.known]).toEqual([true, false])
})

it('asks before deleting, and promises only what the server can do', async () => {
  const trash = make()
  $('#delete').click()
  expect([$('#confirm').hidden, $('#confirm-text').textContent]).toEqual([false, 'Smazat tuto konverzaci pro všechny? Nejde to vrátit.'])
  $('#delete').click()
  expect($('#confirm').hidden).toBe(true)
  await trash.load()
  $('#delete').click()
  expect($('#confirm-text').textContent).toBe('Smazat tuto konverzaci pro všechny? Obnovit ji půjde 7 dní.')
  $('#confirm-no').click()
  expect([$('#confirm').hidden, posted('/api/delete')]).toEqual([true, []])
})

it('offers to undo right after deleting, for a while', async () => {
  const trash = make()
  await trash.load()
  list = [entry('b', { at: NOW, by: 'petr' }), entry('a', { at: NOW }), entry('old', { at: NOW - DAY })]
  $('#delete').click()
  $('#confirm-yes').click()
  await wait()
  expect([posted('/api/delete'), gone.mock.calls]).toEqual([[{ room: 'eshop' }], [['eshop']]])
  expect([$('#undo').hidden, $('#undo span').textContent]).toEqual([false, 'Konverzace eshop je smazaná.'])
  $('#undo button').click()
  await wait()
  // Mine, not the one somebody else deleted under the same name.
  expect([posted('/api/restore'), open.mock.calls, $('#undo').hidden]).toEqual([[{ id: 'a' }], [['eshop']], true])

  $('#confirm-yes').click()
  await wait()
  expect($('#undo').hidden).toBe(false)
  vi.advanceTimersByTime(15_000)
  expect($('#undo').hidden).toBe(true)
})

it('does not offer to undo what cannot be undone', async () => {
  list = 404
  make()
  $('#confirm-yes').click()
  await wait()
  expect([gone.mock.calls.length, $('#undo').hidden]).toEqual([1, true])
})

it('says when deleting failed', async () => {
  refuse['/api/delete'] = 500
  make()
  $('#confirm-yes').click()
  await wait()
  expect([gone.mock.calls.length, complain.mock.calls]).toEqual([0, [['Konverzaci se nepodařilo smazat.']]])
})

it('lists what was deleted, by whom and for how long yet, and restores it', async () => {
  list = [entry('a', { room: '<b>', by: 'petr' }), entry('late', { at: NOW - 7 * DAY + 1000 })]
  const trash = make()
  await trash.load()
  expect([$('#trash').hidden, $('#trash summary').textContent, $('#trash b')]).toEqual([false, 'Naposledy smazané (2)', null])
  expect([items()[0].querySelector('strong')!.textContent, items()[0].querySelector('small')!.textContent]).toEqual(['<b>', 'smazáno: petr, zmizí za 6 d'])
  const first = items()[0]
  // The time is up, though nobody said so.
  vi.setSystemTime(NOW + 1000)
  trash.draw()
  expect([items().length, items()[0]]).toEqual([1, first])
  buttons()[0].click()
  list = []
  await wait()
  expect([posted('/api/restore'), $('#trash').hidden, open.mock.calls.length]).toEqual([[{ id: 'a' }], true, 0])
})

it('asks before deleting forever', async () => {
  list = [entry('a'), entry('b')]
  await make().load()
  expect(buttons().map(b => b.textContent)).toEqual(['Obnovit', 'Smazat navždy'])
  buttons()[1].click()
  expect([posted('/api/delete'), items()[0].textContent]).toEqual([[], 'Smazat eshop navždy? Už to nepůjde vrátit.ZrušitSmazat navždy'])
  expect(buttons(1)).toHaveLength(2)
  expect(document.activeElement).toBe(buttons()[0])
  buttons()[0].click()
  expect(items()[0].textContent).toContain('Obnovit')
  buttons()[1].click()
  list = [entry('b')]
  buttons()[1].click()
  await wait()
  expect([posted('/api/delete'), items().length]).toEqual([[{ id: 'a' }], 1])
})

it('looks again when what it offered is gone', async () => {
  list = [entry('a')]
  refuse['/api/restore'] = 404
  await make().load()
  list = []
  buttons()[0].click()
  await wait()
  expect([$('#trash').hidden, note.mock.calls.at(-1)]).toEqual([true, ['Nepovedlo se to. Zkus to znovu.']])
})

it('goes by the latest question to the server, whichever answer comes last', async () => {
  const answers: ((r: Response) => void)[] = []
  vi.stubGlobal('fetch', () => new Promise(resolve => answers.push(resolve)))
  const trash = make()
  void trash.load()
  void trash.load()
  answers[1](Response.json([]))
  answers[0](Response.json([entry('a')]))
  await wait()
  expect($('#trash').hidden).toBe(true)
})

it('leaves nothing behind for whoever signs in next', async () => {
  list = [entry('a')]
  const trash = make()
  await trash.load()
  trash.clear()
  expect([$('#trash').hidden, $('#undo').hidden, trash.known]).toEqual([true, true, false])
})
