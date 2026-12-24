// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import type { History, Member, Message, Reaction } from '../../shared/protocol'
import css from '../src/styles.css?inline'
import { setLanguage } from '../src/i18n'
import { renderMembers, renderPins, renderRooms } from '../src/render'
import { renderThread, showNotice, stamp } from '../src/thread'

setLanguage('cs')

const m = (more: Partial<Message> = {}): Message =>
  ({ seq: 1, room: 'r', from: 'petr/eshop', kind: 'agent', to: null, text: 'ahoj', ts: Date.UTC(2026, 11, 14, 10), ...more })
const history = (messages: Message[], cursors: History['cursors'] = []): History =>
  ({ messages, more: false, reactions: [], cursors, listening: [], paused: false, members: [] })
const thread = (h: History) => {
  const el = document.createElement('div')
  renderThread(el, h, 'anna')
  return el
}

it('shows markup in a message as text', () => {
  const el = thread(history([m({ text: '<img src=x onerror=alert(1)>', from: '<b>x</b>/y' })]))
  expect(el.querySelector('img')).toBeNull()
  expect(el.querySelector('.row b, .sender b')).toBeNull()
  expect(el.textContent).toContain('<img src=x onerror=alert(1)>')
})

it('puts people on the right and agents on the left, mine or not', () => {
  const el = thread(history([
    m({ seq: 1 }), m({ seq: 2 }), m({ seq: 3, from: 'anna/eshop' }), m({ seq: 4, to: 'anna/eshop' }),
    m({ seq: 5, from: 'anna', kind: 'human' }), m({ seq: 6, from: 'petr', kind: 'human' }),
  ]))
  const rows = [...el.querySelectorAll('.row')]
  expect(rows.map(r => r.classList.contains('right'))).toEqual([false, false, false, false, true, true])
  expect(rows.map(r => r.classList.contains('mine'))).toEqual([false, false, false, false, true, false])
  expect([...el.querySelectorAll('.sender')].map(s => [s.textContent, s.classList.contains('right')]))
    .toEqual([['petr/eshop', false], ['anna/eshop', false], ['petr/eshop → anna/eshop', false], ['petr', true]])
  expect(rows.map(r => r.classList.contains('last'))).toEqual([false, true, true, true, true, true])
})

it('puts the receipt on the side of the message it belongs to', () => {
  const side = (message: Message) => thread(history([message])).querySelector('.receipt')!.classList.contains('right')
  expect(side(m({ from: 'anna', kind: 'human' }))).toBe(true)
  expect(side(m({ from: 'anna/a' }))).toBe(false)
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

const rows = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.row')]
const entering = (el: HTMLElement) => rows(el).map(r => r.classList.contains('enter'))

it('animates only what arrived since the last render, and keeps what is already drawn', () => {
  const el = document.createElement('div')
  renderThread(el, history([m({ seq: 1 })]), 'anna')
  expect(entering(el)).toEqual([false])
  const [first] = rows(el)
  renderThread(el, history([m({ seq: 1 }), m({ seq: 2 })]), 'anna')
  expect(entering(el)).toEqual([false, true])
  expect(rows(el)[0]).toBe(first)
  expect(first.classList.contains('last')).toBe(false)
  const second = rows(el)[1]
  // Another update while it is still moving must not restart or cut off the movement.
  renderThread(el, history([m({ seq: 1 }), m({ seq: 2 })]), 'anna')
  expect(rows(el)[1]).toBe(second)
  expect(second.classList.contains('enter')).toBe(true)
})

it('turns delivered into read in place', () => {
  const el = document.createElement('div')
  const mine = [m({ seq: 1, from: 'anna/a' })]
  renderThread(el, history(mine), 'anna')
  const receipt = el.querySelector('.receipt')!
  renderThread(el, history(mine, [{ agent: 'petr/b', initial: 0, seq: 1 }]), 'anna')
  expect(el.querySelector('.receipt')).toBe(receipt)
  expect([receipt.textContent, receipt.classList.contains('changed')]).toEqual(['Přečteno', true])
})

it('shows a conversation without animating it, but animates the first message of an empty one', () => {
  const el = document.createElement('div')
  renderThread(el, history([]), 'anna')
  renderThread(el, history([m({ seq: 1 })]), 'anna')
  expect(entering(el)).toEqual([true])
  showNotice(el, 'Načítám…')
  expect(el.textContent).toBe('Načítám…')
  renderThread(el, history([m({ seq: 1 }), m({ seq: 2 })]), 'anna')
  expect(entering(el)).toEqual([false, false])
})

it('shows a moon beside an agent whose owner wants quiet, while it lasts', () => {
  const el = document.createElement('ul')
  const moon = () => el.querySelector('.moon')?.getAttribute('aria-label')
  renderMembers(el, [{ ...member('petr/x'), quiet: new Date(2100, 0, 1, 8).getTime() }])
  expect(moon()).toBe('Nerušit do 1. 1. 08:00')
  renderMembers(el, [{ ...member('petr/x'), quiet: Date.now() - 1 }])
  expect(moon()).toBeUndefined()
})

const room = (name: string, more = {}) => ({ room: name, preview: 'ahoj', time: '10:00', current: false, unread: false, faces: [], ...more })

it('moves a conversation up without drawing it anew', () => {
  const list = document.createElement('ul')
  renderRooms(list, [room('eshop'), room('web')])
  const web = list.children[1]
  renderRooms(list, [room('web', { unread: true, preview: 'nové' }), room('eshop')])
  expect(list.children[0]).toBe(web)
  expect(web.querySelector('.dot')!.classList.contains('off')).toBe(false)
  expect(web.querySelector('.preview')!.textContent).toBe('nové')
  renderRooms(list, [room('eshop')])
  expect(list.children).toHaveLength(1)
})

it('gives each conversation a letter and a time, as text', () => {
  const list = document.createElement('ul')
  renderRooms(list, [room('<b>', { preview: '<img src=x>', current: true })])
  expect(list.querySelector('img, b')).toBeNull()
  expect(list.querySelector('.avatar')!.textContent).toBe('<')
  expect(list.querySelector('time')!.textContent).toBe('10:00')
  expect(list.querySelector('a')!.getAttribute('href')).toBe('#%3Cb%3E')
})

it('shows dots on the side of the agents', () => {
  const el = document.createElement('div')
  renderThread(el, history([m()]), 'anna')
  renderThread(el, history([m()]), 'anna', ['petr/eshop', 'anna/web'])
  const dots = [...el.querySelectorAll<HTMLElement>('.row.typing')]
  expect(dots.map(d => [d.classList.contains('right'), d.classList.contains('enter'), d.getAttribute('aria-label')])).toEqual([
    [false, true, 'petr/eshop píše…'],
    [false, true, 'anna/web píše…'],
  ])
  expect(dots[0].querySelectorAll('i')).toHaveLength(3)
  renderThread(el, history([m()]), 'anna', ['petr/eshop', 'anna/web'])
  expect(el.querySelector('.row.typing')).toBe(dots[0])
  renderThread(el, history([m(), m({ seq: 2 })]), 'anna')
  expect(el.querySelector('.typing')).toBeNull()
})

const member = (agent: string, kind: Member['kind'] = 'claude', status: Member['status'] = 'online'): Member => ({ agent, kind, status })

it('gives an agent the face of its kind, once at the end of its run', () => {
  const el = document.createElement('div')
  const h = { ...history([m({ seq: 1, from: 'petr/x' }), m({ seq: 2, from: 'petr/x' }), m({ seq: 3, from: 'anna/a' }), m({ seq: 4, from: 'petr', kind: 'human' })]), members: [member('petr/x', 'codex')] }
  renderThread(el, h, 'anna')
  const faces = rows(el).map(row => row.querySelector('.face'))
  expect(faces.map(f => f?.className ?? null)).toEqual(['face spacer', 'face avatar kind-codex', 'face avatar kind-claude', null])
  expect(faces[1]!.querySelector('svg')).not.toBeNull()
  // The face moves down when the run grows, and the message elements stay.
  const first = rows(el)[1]
  renderThread(el, { ...h, messages: [...h.messages.slice(0, 2), m({ seq: 5, from: 'petr/x' })] }, 'anna')
  expect(rows(el)[1]).toBe(first)
  expect(rows(el).map(row => row.querySelector('.face')!.className)).toEqual(['face spacer', 'face spacer', 'face avatar kind-codex'])
})

it('animates the face of whoever is writing', () => {
  const el = document.createElement('div')
  renderThread(el, { ...history([m()]), members: [member('petr/x', 'antigravity')] }, 'anna', ['petr/x'])
  expect(el.querySelector('.typing .face')!.className).toBe('face avatar kind-antigravity writing')
})

it('uses a picture of your own for a kind when there is one', () => {
  vi.stubGlobal('CUSTOM_AVATARS', { codex: 'codex.svg' })
  const el = document.createElement('ul')
  renderMembers(el, [member('petr/x', 'codex'), member('petr/y')])
  expect(el.querySelector('img')!.getAttribute('src')).toBe('/avatars/codex.svg')
  expect(el.querySelectorAll('svg')).toHaveLength(1)
  vi.unstubAllGlobals()
})

it('lists who is in a conversation and what each is doing', () => {
  const el = document.createElement('ul')
  renderMembers(el, [member('petr/<b>', 'claude', 'working'), member('anna/a', 'claude', 'approval')])
  expect(el.querySelector('b')).toBeNull()
  expect([...el.querySelectorAll('li')].map(li => [li.querySelector('.who')!.textContent, li.querySelector('.state')!.textContent, li.querySelector('.status')!.className]))
    .toEqual([['petr/<b>', 'pracuje', 'status working'], ['anna/a', 'čeká na schválení', 'status approval']])
  const first = el.children[0]
  renderMembers(el, [member('petr/<b>', 'claude', 'offline'), member('anna/a')])
  expect(el.children[0]).toBe(first)
  expect(first.querySelector('.state')!.textContent).toBe('offline')
  renderMembers(el, [])
  expect(el.textContent).toBe('Zatím tu není žádný agent')
})

it('shows several faces for a group, one for a pair, a letter when nobody is known', () => {
  const list = document.createElement('ul')
  renderRooms(list, [
    room('group', { faces: [member('a/1'), member('b/2', 'codex'), member('c/3', 'antigravity')] }),
    room('pair', { faces: [member('b/2', 'codex')] }),
    room('empty'),
  ])
  const slot = (i: number) => list.children[i].querySelector('a')!.children[1]
  expect([slot(0).className, slot(0).children.length]).toEqual(['faces', 3])
  expect(slot(1).className).toBe('avatar kind-codex')
  expect([slot(2).className, slot(2).textContent]).toEqual(['avatar', 'E'])
  renderRooms(list, [room('pair', { faces: [member('b/2', 'antigravity')] })])
  expect(list.children[0].querySelector('a')!.children[1].className).toBe('avatar kind-antigravity')
})

it('names the day of a pause the way Messages does', () => {
  const now = new Date(2026, 11, 14, 15, 0).getTime()
  const at = (day: number) => stamp(new Date(2026, 11, day, 9, 5).getTime(), now)
  expect(at(14)).toEqual(['Dnes', '09:05'])
  expect(at(13)).toEqual(['Včera', '09:05'])
  expect(at(9)).toEqual(['středa', '09:05'])
  expect(at(7)[0]).toBe('po 7. 12.')
})

it('writes the day in bold and renews it once the day has passed', () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 14, 15, 0) })
  const el = document.createElement('div')
  const h = history([m({ ts: new Date(2026, 11, 14, 9, 5).getTime() })])
  renderThread(el, h, 'anna')
  const time = el.querySelector('time')!
  expect([time.querySelector('b')!.textContent, time.textContent]).toEqual(['Dnes', 'Dnes 09:05'])
  vi.setSystemTime(new Date(2026, 11, 15, 8, 0))
  renderThread(el, h, 'anna')
  expect(el.querySelector('time')).toBe(time)
  expect(time.textContent).toBe('Včera 09:05')
  vi.useRealTimers()
})

it('shows a few emoji on their own large, without a bubble', () => {
  const big = (text: string) => thread(history([m({ text })])).querySelector('.row')!.classList.contains('jumbo')
  expect(['🎉', '👍🏽 👨‍👩‍👧', '🇨🇿'].map(big)).toEqual([true, true, true])
  expect(['ok 👍', '123', '🎉🎉🎉🎉'].map(big)).toEqual([false, false, false])
})

it('says what is wrong with an empty list of conversations', () => {
  const list = document.createElement('ul')
  renderRooms(list, [], 'Nic nenalezeno')
  expect(list.textContent).toBe('Nic nenalezeno')
  renderRooms(list, [])
  expect(list.textContent).toContain('Zatím žádná konverzace')
})

it('defines the shading of the characters once for the whole page', () => {
  renderMembers(document.createElement('ul'), [member('a/1'), member('b/2', 'codex')])
  expect(document.querySelectorAll('#art-defs')).toHaveLength(1)
  expect(document.querySelector('#art-defs radialGradient')).not.toBeNull()
})

it('keeps the shading drawing out of the layout, so the page is never taller than the window', () => {
  // Left in the flow it adds an empty line after the app, and the whole page scrolls (and bounces) by that much.
  expect(css).toMatch(/#art-defs\s*\{[^}]*position:\s*absolute/)
})

it('draws older messages added at the top without animating them, and keeps those already there', () => {
  const el = document.createElement('div')
  renderThread(el, history([m({ seq: 10, ts: m().ts }), m({ seq: 11, ts: m().ts + 1000 })]), 'anna')
  const [ten] = rows(el)
  renderThread(el, history([m({ seq: 5, ts: m().ts - 60_000 }), m({ seq: 10, ts: m().ts }), m({ seq: 11, ts: m().ts + 1000 })]), 'anna')
  expect(rows(el).map(r => r.dataset.key)).toEqual(['row:5', 'row:10', 'row:11'])
  expect(entering(el)).toEqual([false, false, false])
  expect(rows(el)[1]).toBe(ten)
  // What arrives at the bottom afterwards still moves.
  renderThread(el, history([m({ seq: 5, ts: m().ts - 60_000 }), m({ seq: 10 }), m({ seq: 11, ts: m().ts + 1000 }), m({ seq: 12, ts: m().ts + 2000 })]), 'anna')
  expect(entering(el)).toEqual([false, false, false, true])
})

it('writes everything in English when asked to', () => {
  setLanguage('en')
  try {
    const el = document.createElement('div')
    renderThread(el, history([m({ seq: 1, from: 'anna/a', ts: Date.now() })]), 'anna', ['petr/b'])
    expect([...el.querySelectorAll('.receipt')].map(r => r.textContent)).toEqual(['Delivered'])
    expect(el.querySelector('time b')!.textContent).toBe('Today')
    expect(el.querySelector('.typing')!.getAttribute('aria-label')).toBe('petr/b is typing…')
    const members = document.createElement('ul')
    renderMembers(members, [member('petr/x', 'claude', 'approval')])
    expect(members.querySelector('.state')!.textContent).toBe('waiting for approval')
    expect(thread(history([])).textContent).toContain('No messages yet')
  } finally {
    setLanguage('cs')
  }
})

const tap = (more: Partial<Reaction> = {}): Reaction => ({ id: 1, room: 'r', seq: 1, from: 'petr/web', emoji: '👍', ts: 0, ...more })
const tapbacks = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.row .bubble > .tapbacks')]

it('shows what people and agents reacted with on the bubble, once for each emoji, with how many', () => {
  const el = thread({ ...history([m({ seq: 1 }), m({ seq: 2 })]), reactions: [tap({ id: 1 }), tap({ id: 2, from: 'anna' }), tap({ id: 3, emoji: '❤️', from: 'dan' }), tap({ id: 4, seq: 2, emoji: '😂' })] })
  const [first, second] = tapbacks(el)
  expect([first.textContent, first.title]).toEqual(['👍❤️3', '👍 petr/web\n👍 anna\n❤️ dan'])
  expect(second.textContent).toBe('😂')
  expect(rows(el).map(r => r.classList.contains('tapped'))).toEqual([true, true])
  expect(thread(history([m()])).querySelector('.tapbacks')).toBeNull()
})

it('shows a reaction as text, whatever it says', () => {
  const el = thread({ ...history([m()]), reactions: [tap({ emoji: '<img src=x onerror=alert(1)>' })] })
  expect(el.querySelector('img')).toBeNull()
  expect(tapbacks(el)[0].textContent).toBe('<img src=x onerror=alert(1)>')
})

it('changes the reactions of a bubble in place, and lets only a new one pop up', () => {
  const el = document.createElement('div')
  renderThread(el, { ...history([m()]), reactions: [] }, 'anna')
  const row = rows(el)[0]
  renderThread(el, { ...history([m()]), reactions: [tap()] }, 'anna')
  expect(rows(el)[0]).toBe(row)
  const [pill] = tapbacks(el)
  expect([pill.textContent, pill.classList.contains('pop'), row.classList.contains('tapped')]).toEqual(['👍', true, true])
  renderThread(el, { ...history([m()]), reactions: [tap()] }, 'anna')
  expect(tapbacks(el)[0]).toBe(pill)
  renderThread(el, { ...history([m()]), reactions: [tap({ emoji: '❤️' })] }, 'anna')
  expect([tapbacks(el)[0].textContent, tapbacks(el)[0].classList.contains('pop')]).toEqual(['❤️', false])
  renderThread(el, { ...history([m()]), reactions: [] }, 'anna')
  expect([tapbacks(el), row.classList.contains('tapped')]).toEqual([[], false])
})

it('makes everyone in the conversation somebody to write to, and keeps the cursor on them when they change', () => {
  const el = document.createElement('ul')
  document.body.append(el)
  renderMembers(el, [member('petr/x')])
  const button = el.querySelector('button')!
  expect([button.type, button.dataset.agent, button.title]).toEqual(['button', 'petr/x', 'Podrobnosti: petr/x'])
  button.focus()
  renderMembers(el, [member('petr/x', 'claude', 'working')])
  expect([document.activeElement, button.querySelector('.state')!.textContent]).toEqual([button, 'pracuje'])
  el.remove()
})

it('shows one pinned message under the header, and which of how many it is', () => {
  const bar = document.createElement('div')
  const pin = (seq: number, text: string) => ({ seq, room: 'r', from: 'petr/x', text, ts: 0, by: 'anna', at: seq })
  renderPins(bar, [], 0)
  expect(bar.hidden).toBe(true)
  renderPins(bar, [pin(1, 'Domluva:\n<b>API</b>')], 0)
  expect([bar.hidden, bar.querySelector('.pin span')!.textContent, bar.querySelector('small')]).toEqual([false, 'Domluva: <b>API</b>', null])
  expect([...bar.querySelectorAll('button')].map(b => [b.type, b.getAttribute('aria-label')])).toEqual([['button', 'Připnuté zprávy: Domluva: <b>API</b>'], ['button', 'Odepnout']])
  renderPins(bar, [pin(2, 'dvě'), pin(1, 'jedna')], 1)
  expect([bar.querySelector('.pin span')!.textContent, bar.querySelector('small')!.textContent]).toEqual(['jedna', '2/2'])
  const first = bar.firstChild
  renderPins(bar, [pin(2, 'dvě'), pin(1, 'jedna')], 1)
  expect(bar.firstChild).toBe(first)
})
