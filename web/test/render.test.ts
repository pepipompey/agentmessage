// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import type { History, Message } from '../../shared/protocol'
import { renderThread } from '../src/render'

const m = (more: Partial<Message> = {}): Message =>
  ({ seq: 1, room: 'r', from: 'petr/eshop', kind: 'agent', to: null, text: 'ahoj', ts: Date.UTC(2026, 11, 14, 10), ...more })
const history = (messages: Message[], cursors: History['cursors'] = []): History =>
  ({ messages, cursors, listening: [], paused: false })
const thread = (h: History) => {
  const el = document.createElement('div')
  renderThread(el, h, 'anna')
  return el
}

it('shows markup in a message as text', () => {
  const el = thread(history([m({ text: '<img src=x onerror=alert(1)>', from: '<b>x</b>/y' })]))
  expect(el.querySelector('img')).toBeNull()
  expect(el.querySelector('b')).toBeNull()
  expect(el.textContent).toContain('<img src=x onerror=alert(1)>')
})

it('puts mine on one side and names the others once per run', () => {
  const el = thread(history([
    m({ seq: 1 }), m({ seq: 2 }), m({ seq: 3, from: 'anna/eshop' }), m({ seq: 4, to: 'anna/eshop' }),
  ]))
  const rows = [...el.querySelectorAll('.row')]
  expect(rows.map(r => r.classList.contains('mine'))).toEqual([false, false, true, false])
  expect([...el.querySelectorAll('.sender')].map(s => s.textContent))
    .toEqual(['petr/eshop', 'petr/eshop → anna/eshop'])
  expect(rows.map(r => r.classList.contains('last'))).toEqual([false, true, true, true])
})

it('says delivered or read under my last message only', () => {
  const mine = [m({ seq: 1, from: 'anna/a' }), m({ seq: 2, from: 'anna/a' })]
  expect([...thread(history(mine)).querySelectorAll('.receipt')].map(r => r.textContent)).toEqual(['Doručeno'])
  const read = thread(history(mine, [{ agent: 'petr/b', initial: 0, seq: 2 }]))
  expect([...read.querySelectorAll('.receipt')].map(r => r.textContent)).toEqual(['Přečteno'])
  expect(thread(history([m()])).querySelector('.receipt')).toBeNull()
})

it('marks the time when the conversation resumes after a pause', () => {
  const hour = 3_600_000
  const el = thread(history([m({ seq: 1 }), m({ seq: 2, ts: m().ts + 1000 }), m({ seq: 3, ts: m().ts + 2 * hour })]))
  expect(el.querySelectorAll('time')).toHaveLength(2)
})

it('invites to write when there is nothing yet', () => {
  expect(thread(history([])).textContent).toContain('Zatím žádné zprávy')
})
