// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import type { Member, OpenQuestion, RoomSummary } from '../../shared/protocol'
import { setLanguage } from '../src/i18n'
import { renderWaiting, waitingFor } from '../src/waiting'

setLanguage('cs')
const MINUTE = 60_000, NOW = 1_800_000_000_000
const member = (agent: string, status: Member['status'], since?: number): Member => ({ agent, kind: 'claude', status, since })
const question = (seq: number, from: string, to: string, more: Partial<OpenQuestion> = {}): OpenQuestion =>
  ({ seq, room: 'eshop', from, to, text: `q${seq}`, ts: NOW - 5 * MINUTE, owner: false, ...more })
const room = (more: Partial<RoomSummary> = {}): RoomSummary => ({ room: 'eshop', lastSeq: 9, lastTs: NOW, lastText: '', paused: false, members: [], open: [], ...more })
const kinds = (rooms: RoomSummary[], now = NOW) => waitingFor(rooms, 'anna', now).map(w => [w.kind, w.agent ?? w.room, w.seq])

let box: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div id="waiting" hidden><h2></h2><ul></ul></div>'
  box = document.querySelector('#waiting')!
})

it('lists my agents that wait for approval, not those of others', () => {
  expect(kinds([room({ members: [member('anna/web', 'approval'), member('petr/web', 'approval'), member('anna/x', 'working'), member('annabela/x', 'approval')] })]))
    .toEqual([['approval', 'anna/web', undefined]])
})

it('lists questions handed to me, not those my agent still has', () => {
  expect(kinds([room({ open: [
    question(1, 'petr/web', 'anna/web', { owner: true }), question(2, 'petr/web', 'anna/web'),
    question(3, 'petr/web', 'dan/x', { owner: true }), question(4, 'petr/web', 'anna'),
  ] })])).toEqual([['asked', 'petr/web', 1], ['asked', 'petr/web', 4]])
})

it('lists what my agents asked once nobody answered for ten minutes', () => {
  const rooms = [room({ open: [question(1, 'anna/web', 'petr/web', { ts: NOW }), question(2, 'petr/web', 'dan/x', { ts: 0 })] })]
  expect([kinds(rooms, NOW + 10 * MINUTE), kinds(rooms, NOW + 10 * MINUTE + 1)]).toEqual([[], [['unanswered', 'anna/web', 1]]])
})

it('lists a question between my own agents once, as mine to decide', () => {
  expect(kinds([room({ open: [question(1, 'anna/web', 'anna/api', { owner: true, ts: 0 })] })])).toEqual([['asked', 'anna/web', 1]])
})

it('lists paused conversations, and manages with an older server that sends no questions', () => {
  expect(kinds([room({ paused: true, open: undefined }), room({ room: 'blog', open: undefined })])).toEqual([['paused', 'eshop', undefined]])
})

it('puts what holds an agent up first, the longest wait on top', () => {
  expect(kinds([
    room({ paused: true, open: [question(5, 'anna/web', 'petr/x', { ts: NOW - 60 * MINUTE }), question(6, 'petr/x', 'anna/web', { owner: true })] }),
    room({ room: 'blog', members: [member('anna/b', 'approval', NOW - MINUTE), member('anna/c', 'approval', NOW - 9 * MINUTE)] }),
  ])).toEqual([['approval', 'anna/c', undefined], ['approval', 'anna/b', undefined], ['asked', 'petr/x', 6], ['paused', 'eshop', undefined], ['unanswered', 'anna/web', 5]])
})

it('shows nothing when nothing waits', () => {
  renderWaiting(box, waitingFor([room()], 'anna', NOW), NOW)
  expect(box.hidden).toBe(true)
})

it('says who waits, for what and how long, as text, and keeps the item when time goes on', () => {
  const rooms = [room({ paused: true, members: [member('anna/<b>', 'approval', NOW - 12 * MINUTE), member('anna/old', 'approval')], open: [
    question(3, 'petr/web', 'anna/<b>', { owner: true, text: '<img src=x>\n```ts\nwhat?```' }), question(4, 'anna/<b>', 'petr/web', { ts: NOW - 25 * MINUTE }),
  ] })]
  renderWaiting(box, waitingFor(rooms, 'anna', NOW), NOW)
  expect(box.hidden).toBe(false)
  expect(box.querySelector('img, b')).toBeNull()
  const lines = () => [...box.querySelectorAll('a')].map(a => [...a.querySelectorAll('strong, time, .preview')].map(p => p.textContent))
  expect(lines()).toEqual([
    ['anna/old', '', 'eshop · čeká na tvoje schválení ve svém terminálu'],
    ['anna/<b>', '12 min', 'eshop · čeká na tvoje schválení ve svém terminálu'],
    ['petr/web', '5 min', 'eshop · potřebuje tvoje rozhodnutí: <img src=x> what?'],
    ['eshop', '', 'agenti čekají, až jim povolíš pokračovat'],
    ['anna/<b> → petr/web', '25 min', 'eshop · bez odpovědi: q4'],
  ])
  const links = [...box.querySelectorAll('a')]
  expect(links.map(a => [a.getAttribute('href'), a.dataset.seq])).toEqual([['#eshop', undefined], ['#eshop', undefined], ['#eshop', '3'], ['#eshop', undefined], ['#eshop', '4']])
  // Nothing here may look like a way to approve.
  expect(box.querySelector('button')).toBeNull()
  renderWaiting(box, waitingFor(rooms, 'anna', NOW + MINUTE), NOW + MINUTE)
  expect([...box.querySelectorAll('a')]).toEqual(links)
  expect(lines()[1][1]).toBe('13 min')
})
