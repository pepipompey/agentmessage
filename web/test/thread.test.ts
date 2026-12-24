// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import type { History, Member, Message, OpenQuestion } from '../../shared/protocol'
import { setLanguage } from '../src/i18n'
import type { Waiting } from '../src/outbox'
import { renderThread, settle, type Extra } from '../src/thread'

setLanguage('cs')

const m = (more: Partial<Message> = {}): Message =>
  ({ seq: 1, room: 'r', from: 'petr/eshop', kind: 'agent', to: null, text: 'ahoj', ts: Date.UTC(2026, 11, 14, 10), ...more })
const history = (messages: Message[], more: Partial<History> = {}): History =>
  ({ messages, more: false, reactions: [], cursors: [], listening: [], paused: false, members: [], ...more })
const draw = (h: History, extra?: Extra, el = document.createElement('div')) => {
  renderThread(el, h, 'anna', [], extra)
  return el
}
const keys = (el: HTMLElement) => ([...el.children] as HTMLElement[]).map(child => child.dataset.key)
const waiting = (more: Partial<Waiting> = {}): Waiting => ({ id: 'x1', room: 'r', text: 'nazdar', at: m().ts + 1000, ...more })
const receipts = (el: HTMLElement) => [...el.querySelectorAll('.receipt')].map(r => r.textContent)

it('draws code and links in a bubble, once', () => {
  const h = history([m({ text: 'viz `a` https://a.cz' })])
  const el = draw(h)
  const link = el.querySelector('.bubble a')
  expect([el.querySelector('.bubble code')!.textContent, link!.textContent]).toEqual(['a', 'https://a.cz'])
  draw(h, {}, el)
  expect(el.querySelector('.bubble a')).toBe(link)
})

it('shows a message on its way at once, after everything else', () => {
  const el = draw(history([m()]))
  draw(history([m()]), { waiting: [waiting()] }, el)
  expect(keys(el).slice(-2)).toEqual(['row:w-x1', 'receipt:w-x1'])
  const row = el.querySelector<HTMLElement>('.row.mine')!
  expect([row.classList.contains('right'), row.classList.contains('waiting'), row.classList.contains('enter'), row.textContent]).toEqual([true, true, true, 'nazdar'])
  expect(receipts(el)).toEqual(['Odesílá se…'])
})

it('is the same bubble once it was delivered, and does not arrive again', () => {
  const el = draw(history([m()]))
  draw(history([m()]), { waiting: [waiting()] }, el)
  const row = el.querySelector('.row.mine')!
  row.classList.remove('enter')
  settle(el, 'x1', 2)
  draw(history([m(), m({ seq: 2, from: 'anna', kind: 'human', text: 'nazdar', ts: m().ts + 1500 })]), {}, el)
  expect(el.querySelector('.row.mine')).toBe(row)
  expect([row.classList.contains('enter'), row.classList.contains('waiting'), (row as HTMLElement).dataset.key]).toEqual([false, false, 'row:2'])
  expect(receipts(el)).toEqual(['Doručeno'])
})

it('offers to send again what was not delivered, and says why when that is known', () => {
  const el = draw(history([m()]), { waiting: [waiting()] })
  draw(history([m()]), { waiting: [waiting({ failed: true }), waiting({ id: 'x2', failed: true, reason: 'tooMany' }), waiting({ id: 'x3' })] }, el)
  expect(receipts(el)).toEqual(['Nedoručeno. Zkusit znovu', 'Nedoručeno. Moc zpráv za sebou. Počkej minutu. Zkusit znovu', 'Odesílá se…'])
  expect([...el.querySelectorAll<HTMLElement>('.receipt.failed button')].map(b => b.dataset.retry)).toEqual(['x1', 'x2'])
  expect(el.querySelector('.row')!.classList.contains('waiting')).toBe(false)
  draw(history([m()]), { waiting: [waiting()] }, el)
  expect([receipts(el), el.querySelector('.receipt')!.classList.contains('failed')]).toEqual([['Odesílá se…'], false])
})

it('shows the first message of an empty conversation while it is on its way', () => {
  expect(draw(history([]), { waiting: [waiting()] }).querySelector('.empty')).toBeNull()
})

it('puts the line above the first message others wrote after what was read, and moves it', () => {
  const messages = [m({ seq: 1 }), m({ seq: 2, from: 'anna', kind: 'human' }), m({ seq: 3 }), m({ seq: 4 })]
  const el = draw(history(messages), { line: 1 })
  expect(keys(el).slice(-6)).toEqual(['row:2', 'receipt:2', 'new:line', 'sender:3', 'row:3', 'row:4'])
  const line = el.querySelector('.new')!
  expect(line.textContent).toBe('Nové zprávy')
  draw(history(messages), { line: 3 }, el)
  expect(keys(el).slice(-4)).toEqual(['row:3', 'new:line', 'sender:4', 'row:4'])
  draw(history(messages), { line: 4 }, el)
  expect(el.querySelector('.new')).toBeNull()
  expect(draw(history(messages)).querySelector('.new')).toBeNull()
})

it('quotes the original above a reply, and says it is older until it is loaded', () => {
  const reply = m({ seq: 9, from: 'anna/web', replyTo: 5, text: 'ano' })
  const el = draw(history([reply]))
  const quote = el.querySelector<HTMLButtonElement>('button.quote')!
  expect([quote.textContent, quote.dataset.jump, quote.type, quote.classList.contains('right')]).toEqual(['Starší zpráva', '5', 'button', false])
  draw(history([m({ seq: 5, text: 'Jde\n```ts\nx\n``` <b>to</b>?' }), reply]), {}, el)
  expect(el.querySelector('button.quote')).toBe(quote)
  expect([...quote.children].map(c => c.textContent)).toEqual(['petr/eshop', 'Jde x <b>to</b>?'])
  expect(keys(el).slice(-4)).toEqual(['sender:9', 'quote:9', 'row:9', 'receipt:9'])
  expect(draw(history([]), { waiting: [waiting({ replyTo: 5 })] }).querySelector('.quote.right')).not.toBeNull()
})

const question = (more: Partial<OpenQuestion> = {}): OpenQuestion => ({ seq: 2, room: 'r', from: 'petr/eshop', to: 'anna/web', text: 'x', ts: 0, owner: false, ...more })

it('marks what is urgent, and a question until it is answered', () => {
  const messages = [m({ seq: 1, to: 'anna/web' }), m({ seq: 2, to: 'anna/web', ask: true }), m({ seq: 3, to: 'anna/web', urgent: true })]
  const el = draw(history(messages, { open: [question()] }))
  const senders = () => [...el.querySelectorAll('.sender')].map(s => s.textContent)
  // Each stands on its own, so that the mark has a line to be on.
  expect(senders()).toEqual(['petr/eshop → anna/web', 'petr/eshop → anna/web · čeká na odpověď', 'petr/eshop → anna/web · Spěchá'])
  expect([el.querySelectorAll('.sender .question').length, el.querySelectorAll('.sender .urgent').length]).toEqual([1, 1])
  const bubble = el.querySelector('[data-key="row:2"] .bubble')
  draw(history(messages, { open: [question({ owner: true })] }), {}, el)
  expect(senders()[1]).toBe('petr/eshop → anna/web · čeká na majitele')
  draw(history(messages, { open: [] }), {}, el)
  expect(senders()[1]).toBe('petr/eshop → anna/web')
  expect(el.querySelector('[data-key="row:2"] .bubble')).toBe(bubble)
})

it('says that a busy recipient reads what my agent wrote when it is done', () => {
  const mine = m({ seq: 1, from: 'anna/x' })
  const member = (agent: string, status: Member['status']): Member => ({ agent, kind: 'claude', status })
  const says = (message: Message, ...members: Member[]) => receipts(draw(history([message], { members })))[0]
  const later = 'Doručeno, přečte si to, až bude hotový'
  expect(says(mine, member('petr/a', 'working'), member('petr/b', 'offline'))).toBe(later)
  // Somebody who is free reads it at once.
  expect(says(mine, member('petr/a', 'working'), member('petr/b', 'online'))).toBe('Doručeno')
  expect(says({ ...mine, to: 'petr/a' }, member('petr/a', 'working'), member('petr/b', 'online'))).toBe(later)
  expect(says({ ...mine, to: 'petr/b' }, member('petr/a', 'working'), member('petr/b', 'online'))).toBe('Doručeno')
  // Written to everyone: whether it works itself, or another of mine, says nothing.
  expect(says(mine, member('anna/x', 'working'), member('anna/y', 'working'), member('petr/b', 'offline'))).toBe('Doručeno')
  // Neither an urgent one nor one from a person waits for the end.
  expect(says({ ...mine, to: 'petr/a', urgent: true }, member('petr/a', 'working'))).toBe('Doručeno')
  expect(says(m({ from: 'anna', kind: 'human', to: 'petr/a' }), member('petr/a', 'working'))).toBe('Doručeno')
})

it('lets the keyboard into the conversation at its last message only', () => {
  const el = draw(history([m({ seq: 1 }), m({ seq: 2 })]))
  const stops = () => [...el.querySelectorAll<HTMLElement>('.bubble')].map(b => b.tabIndex)
  expect(stops()).toEqual([-1, 0])
  draw(history([m({ seq: 1 }), m({ seq: 2 }), m({ seq: 3 })]), {}, el)
  expect(stops()).toEqual([-1, -1, 0])
})

it('keeps the flash of a message somebody jumped to through other changes', () => {
  const el = draw(history([m()]))
  el.querySelector('.row')!.classList.add('flash')
  draw(history([m(), m({ seq: 2 })]), {}, el)
  expect(el.querySelector('.row')!.classList.contains('flash')).toBe(true)
})
