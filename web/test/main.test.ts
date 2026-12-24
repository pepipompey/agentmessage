// @vitest-environment happy-dom
// The page as a whole, against a server made here. One page serves all tests, so each has a conversation of its own.
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import html from '../index.html?raw'
import type { History, Message, ServerFrame, Trash } from '../../shared/protocol'
import { PROTOCOL } from '../../shared/protocol'

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

const m = (room: string, seq: number, more: Partial<Message> = {}): Message =>
  ({ seq, room, from: 'petr/web', kind: 'agent', to: null, text: `m${seq}`, ts: 1_800_000_000_000 + seq, ...more })
const histories: Record<string, Partial<History>> = {}
const older: Record<string, Message[]> = {}
let deleted: Trash[] = []
let build = 'old'
const reload = vi.fn()
type Call = { path: string; body: any }
let calls: Call[] = []
let answer: (call: Call) => unknown = () => undefined
/** How long the server takes to send a conversation, as it was when it was asked. */
let delay = (_room: string) => 0
const posted = (path: string) => calls.filter(c => c.path === path && c.body).map(c => c.body)

let socket: FakeSocket
class FakeSocket extends EventTarget {
  static OPEN = 1
  readyState = 1
  sent: any[] = []
  constructor() {
    super()
    socket = this
    setTimeout(() => this.dispatchEvent(new Event('open')))
  }
  send(data: string) { this.sent.push(data === 'ping' ? data : JSON.parse(data)) }
  close() {}
}
const frame = (f: ServerFrame | object) => socket.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(f) }))

// A window of 400 px in which every row is 50 px tall.
let top = 0, focused = true, visible = 'visible'
const height = () => $('#thread').children.length * 50
const scrollTo = (value: number) => { $('#thread').scrollTop = value; $('#thread').dispatchEvent(new Event('scroll')) }

const go = async (room: string) => { location.hash = room; await wait(5) }
const rows = () => [...document.querySelectorAll<HTMLElement>('#thread .row')]
const receipts = () => [...document.querySelectorAll('#thread .receipt')].map(r => r.textContent)
const seenIn = (room: string) => JSON.parse(localStorage.getItem('agentmessage.seen') ?? '{}')[room]
const inList = (room: string) => [...document.querySelectorAll('#rooms a')].find(a => a.getAttribute('href') === `#${room}`)!
const isUnread = (room: string) => !inList(room).querySelector('.dot')!.classList.contains('off')
const write = (value: string) => {
  const text = $<HTMLTextAreaElement>('#text')
  text.value = value
  text.dispatchEvent(new Event('input', { bubbles: true }))
  $<HTMLFormElement>('#composer').requestSubmit()
}
const menuFor = (key: string) => {
  $(`[data-key="${key}"] .bubble`).dispatchEvent(new Event('dblclick', { bubbles: true }))
  return [...document.querySelectorAll<HTMLButtonElement>('.menu .actions button')]
}
const many = (room: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => m(room, from + i))

beforeAll(async () => {
  document.body.innerHTML = html.match(/<body>([\s\S]*)<script/)![1]
  const thread = $('#thread')
  Object.defineProperties(thread, {
    clientHeight: { get: () => 400 },
    scrollHeight: { get: height },
    scrollTop: { get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, height() - 400)) } },
  })
  thread.scrollTo = (({ top: value }: ScrollToOptions) => scrollTo(value!)) as typeof thread.scrollTo
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const i = [...thread.children].indexOf(this)
    return { top: i < 0 ? 0 : i * 50 - top, left: 0, width: 100, height: i < 0 ? 0 : 50 } as DOMRect
  }
  document.hasFocus = () => focused
  Object.defineProperty(document, 'visibilityState', { get: () => visible })
  Object.defineProperty(document, 'hidden', { get: () => visible !== 'visible' })
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const url = new URL(path, 'http://x')
    const room = url.searchParams.get('room') ?? ''
    const call = { path: url.pathname, body: init.body ? JSON.parse(String(init.body)) : undefined }
    calls.push(call)
    if (path === '/api/rooms') return Response.json(Object.entries(histories).map(([name, { messages = [], members = [], open }]) => ({ room: name, lastSeq: messages.at(-1)?.seq ?? 0, lastTs: 0, lastText: messages.at(-1)?.text ?? '', paused: false, members, open })))
    if (path === '/build.json') return Response.json({ build })
    if (path === '/api/trash') return Response.json(deleted)
    if (url.searchParams.has('before')) {
      const before = Number(url.searchParams.get('before'))
      const all = (older[room] ?? []).filter(x => x.seq < before)
      return Response.json({ messages: all.slice(-10), more: all.length > 10, reactions: [] })
    }
    if (call.path === '/api/messages' && !call.body) {
      const history = Response.json({ messages: [], more: !!older[room], reactions: [], cursors: [], listening: [], paused: false, members: [], ...histories[room] })
      if (delay(room)) await wait(delay(room))
      return history
    }
    const result = await answer(call)
    return result instanceof Response ? result : result === undefined ? new Response(null, { status: 204 }) : Response.json(result)
  })
  localStorage.setItem('agentmessage.token', 'test')
  localStorage.setItem('agentmessage.lang', 'cs')
  localStorage.setItem('agentmessage.seen', JSON.stringify({ line: 10, away: 1, quote: 60, watch: 20, again: 30 }))
  histories.line = { messages: many('line', 1, 40) }
  histories.away = { messages: [m('away', 1)] }
  histories.other = { messages: [m('other', 1)] }
  histories.new = { messages: many('new', 1, 30), pins: [], open: [] }
  histories.quote = { messages: [...many('quote', 40, 59), m('quote', 60, { replyTo: 5 }), m('quote', 61, { replyTo: 1 })] }
  older.quote = many('quote', 4, 39)
  histories.watch = { messages: many('watch', 1, 20) }
  histories.again = { messages: many('again', 1, 30) }
  vi.stubGlobal('BUILD', 'old')
  location.reload = reload
  await import('../src/main')
  await wait(1)
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
})

beforeEach(() => {
  calls = []
  answer = () => undefined
  delay = () => 0
  focused = true
  visible = 'visible'
  $('#send-error').textContent = ''
})

it('says which protocol it speaks', () => {
  expect(socket.sent[0]).toMatchObject({ type: 'hello', role: 'web', v: PROTOCOL })
})

it('opens a conversation at the line of new messages, and calls it read only at its end', async () => {
  expect(isUnread('line')).toBe(true)
  await go('line')
  const line = $('#thread .new')
  expect(line.nextElementSibling!.getAttribute('data-key')).toBe('sender:11')
  expect(line.getBoundingClientRect().top).toBe(0)
  expect([seenIn('line'), isUnread('line')]).toEqual([10, true])
  expect([$('#down').hidden, $('#down b').textContent, $('#down').getAttribute('aria-label')]).toEqual([false, '30', 'Na nejnovější zprávy, nových: 30'])
  $('#down').click()
  expect([$('#down').hidden, seenIn('line'), isUnread('line')]).toEqual([true, 40, false])
  // The line stays where it was while the conversation is open.
  expect($('#thread .new')).toBe(line)
})

it('opens a conversation never opened before at its end, without a line', async () => {
  await go('new')
  expect([$('#thread .new'), $('#down').hidden, seenIn('new')]).toEqual([null, true, 30])
})

it('does not call read what came while nobody was looking, though the conversation was open', async () => {
  await go('away')
  focused = false
  frame({ type: 'message', message: m('away', 2) })
  frame({ type: 'message', message: m('away', 3) })
  expect([seenIn('away'), isUnread('away')]).toEqual([1, true])
  expect($('#thread .new').nextElementSibling!.getAttribute('data-key')).toBe('sender:2')
  focused = true
  window.dispatchEvent(new Event('focus'))
  expect([seenIn('away'), isUnread('away')]).toEqual([3, false])
  // Read to the end since: the next time nobody looks, the line goes further down.
  focused = false
  frame({ type: 'message', message: m('away', 4) })
  expect($('#thread .new').nextElementSibling!.getAttribute('data-key')).toBe('sender:4')
})

it('leaves somebody who reads further up where they are, and counts what came', async () => {
  await go('watch')
  scrollTo(100)
  expect([$('#down').hidden, $('#down b').textContent]).toEqual([false, ''])
  frame({ type: 'message', message: m('watch', 21) })
  frame({ type: 'message', message: m('watch', 22, { from: 'anna', kind: 'human' }) })
  expect([top, $('#down b').textContent, isUnread('watch')]).toEqual([100, '1', true])
})

it('keeps a hidden page at the line, so that nothing goes by unseen', async () => {
  await go('new')
  visible = 'hidden'
  for (const message of many('new', 31, 50)) frame({ type: 'message', message })
  expect([$('#thread .new').getBoundingClientRect().top, $('#down').hidden, seenIn('new')]).toEqual([0, false, 30])
  visible = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  expect(seenIn('new')).toBe(30)
})

it('stays at the end on a hidden page when nothing after the line is unread', async () => {
  histories.hidden = { messages: many('hidden', 1, 30) }
  await go('hidden')
  focused = false
  for (const message of many('hidden', 31, 50)) frame({ type: 'message', message })
  focused = true
  window.dispatchEvent(new Event('focus'))
  expect([!!$('#thread .new'), seenIn('hidden')]).toEqual([true, 50])
  visible = 'hidden'
  const end = top
  frame({ type: 'members', room: 'hidden', members: [{ agent: 'petr/web', kind: 'claude', status: 'working' }] })
  expect([top, $('#down').hidden]).toEqual([end, true])
  // Mine from another window is nothing to read; what comes after it is.
  frame({ type: 'message', message: m('hidden', 51, { from: 'anna', kind: 'human' }) })
  for (const message of many('hidden', 52, 70)) frame({ type: 'message', message })
  expect([$('#thread .new').nextElementSibling!.getAttribute('data-key'), $('#thread .new').getBoundingClientRect().top]).toEqual(['sender:52', 0])
})

it('keeps the place and the conversation when the connection comes back, and shows what was missed', async () => {
  await go('again')
  scrollTo(100)
  const first = rows()[0]
  histories.again = { messages: many('again', 1, 32) }
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  expect([rows()[0], rows().length, top, $('#down b').textContent]).toEqual([first, 32, 100, '2'])
  expect($('#thread .new').nextElementSibling!.getAttribute('data-key')).toBe('sender:31')
})

it('shows my message at once and turns it into the stored one', async () => {
  await go('other')
  let store!: (value: unknown) => void
  answer = ({ path }) => path === '/api/messages' ? new Promise(resolve => { store = resolve }) : undefined
  write('ahoj')
  const mine = rows().at(-1)!
  expect([mine.textContent, receipts()]).toEqual(['ahoj', ['Odesílá se…']])
  await wait(1)
  expect(posted('/api/messages')).toMatchObject([{ room: 'other', text: 'ahoj', id: expect.stringMatching(/^[0-9a-f]{32}$/) }])
  store({ seq: 100, listening: [] })
  await wait(1)
  expect([rows().at(-1), mine.dataset.key, receipts()]).toEqual([mine, 'row:100', ['Doručeno']])
  frame({ type: 'message', message: m('other', 100, { from: 'anna', kind: 'human', text: 'ahoj' }) })
  expect(rows().filter(r => r.textContent === 'ahoj')).toEqual([mine])
})

it('does not show it twice when the server announces it before it answers', async () => {
  await go('other')
  let store!: (value: unknown) => void
  answer = ({ path }) => path === '/api/messages' ? new Promise(resolve => { store = resolve }) : undefined
  write('podruhé')
  const mine = rows().at(-1)!
  await wait(1)
  frame({ type: 'message', message: m('other', 101, { from: 'anna', kind: 'human', text: 'podruhé' }) })
  expect([rows().filter(r => r.textContent === 'podruhé'), receipts()]).toEqual([[mine], ['Doručeno']])
  store({ seq: 101, listening: [] })
  await wait(1)
  expect(rows().filter(r => r.textContent === 'podruhé')).toEqual([mine])
})

it('offers to send again what did not go through, in its own conversation', async () => {
  await go('other')
  answer = () => new Response('{}', { status: 500 })
  write('nejde')
  await wait(1)
  expect(receipts().at(-1)).toBe('Nedoručeno. Zkusit znovu')
  await go('new')
  expect(rows().some(r => r.textContent === 'nejde')).toBe(false)
  await go('other')
  answer = () => ({ seq: 102, listening: [] })
  $('[data-retry]').click()
  await wait(1)
  const [first, second] = posted('/api/messages')
  expect(second.id).toBe(first.id)
  expect([rows().at(-1)!.dataset.key, receipts().at(-1)]).toEqual(['row:102', 'Doručeno'])
})

it('can throw away a message that will never be delivered', async () => {
  await go('other')
  answer = () => Response.json({ error: 'unknown_recipient', known: [] }, { status: 400 })
  write('nikomu')
  await wait(1)
  expect(receipts().at(-1)).toBe('Nedoručeno. Tento agent v konverzaci není. Zkusit znovu')
  const items = menuFor(rows().at(-1)!.dataset.key!)
  expect([items.map(b => b.textContent), document.querySelector('.tapback-picker')]).toEqual([['Kopírovat', 'Zkusit znovu', 'Zahodit'], null])
  items[2].click()
  expect(rows().some(r => r.textContent === 'nikomu')).toBe(false)
})

it('offers in the menu what the server knows how to do', async () => {
  histories.menu = { messages: [m('menu', 1), m('menu', 2, { to: 'anna/x', ask: true, git: { branch: 'main', sha: 'a1b2c3d4e5', pushed: false, unpushed: 2 } })], pins: [], open: [{ seq: 2, room: 'menu', from: 'petr/web', to: 'anna/x', text: 'm2', ts: 0, owner: false }] }
  await go('menu')
  expect(menuFor('row:1').map(b => b.textContent)).toEqual(['Odpovědět', 'Kopírovat', 'Připnout'])
  expect(document.querySelector('.menu .stamp')).toBeNull()
  const items = menuFor('row:2')
  expect(items.map(b => b.textContent)).toEqual(['Odpovědět', 'Kopírovat', 'Připnout', 'Označit jako zodpovězené'])
  expect($('.menu .stamp').textContent).toBe('main · a1b2c3d · neodesláno · neodeslané soubory: 2')
  items[3].click()
  await wait(1)
  expect(posted('/api/close')).toEqual([{ room: 'menu', seq: 2 }])
  frame({ type: 'questions', room: 'menu', open: [] })
  expect(menuFor('row:2')).toHaveLength(3)
  // A server from before does not send what is pinned, and would drop what a reply belongs to.
  histories.old = { messages: [m('old', 1)] }
  await go('old')
  expect(document.querySelector('.menu')).toBeNull()
  expect(menuFor('row:1').map(b => b.textContent)).toEqual(['Kopírovat'])
  $('.menu .pick').click()
  await wait(1)
  expect(posted('/api/react')).toEqual([{ room: 'old', seq: 1, emoji: '❤️' }])
})

it('pins and unpins, shows what is pinned, and goes to it', async () => {
  await go('menu')
  menuFor('row:1')[2].click()
  await wait(1)
  expect(posted('/api/pin')).toEqual([{ room: 'menu', seq: 1 }])
  expect($('#pins').hidden).toBe(true)
  const pin = (seq: number) => ({ seq, room: 'menu', from: 'petr/web', text: `p${seq}`, ts: 0, by: 'anna', at: seq })
  frame({ type: 'pins', room: 'menu', pins: [pin(1), pin(2)] })
  expect([$('#pins').hidden, $('#pins .pin span').textContent, $('#pins small').textContent]).toEqual([false, 'p2', '1/2'])
  $('#pins .pin').click()
  await wait(1)
  expect([$('[data-key="row:2"]').classList.contains('flash'), $('#pins .pin span').textContent]).toEqual([true, 'p1'])
  expect(menuFor('row:1')[2].textContent).toBe('Odepnout')
  $('#pins .unpin').click()
  await wait(1)
  expect(posted('/api/pin').at(-1)).toEqual({ room: 'menu', seq: 1, remove: true })
  answer = () => Response.json({ error: 'too_many_pins' }, { status: 400 })
  frame({ type: 'pins', room: 'menu', pins: [] })
  menuFor('row:1')[2].click()
  await wait(1)
  expect($('#send-error').textContent).toBe('Připnout jde nejvýš 10 zpráv.')
})

it('does not take what somebody else says for my message that was not delivered', async () => {
  histories.same = { messages: [m('same', 1)] }
  await go('same')
  answer = () => new Response('{}', { status: 500 })
  write('ano')
  await wait(1)
  frame({ type: 'message', message: m('same', 2, { from: 'petr', kind: 'human', text: 'ano' }) })
  frame({ type: 'message', message: m('same', 3, { from: 'anna/web', text: 'ano' }) })
  // Mine, but written in another window.
  frame({ type: 'message', message: m('same', 4, { from: 'anna', kind: 'human', text: 'ano' }), id: 'f'.repeat(32) })
  expect([rows().filter(r => r.textContent === 'ano').length, receipts().at(-1)]).toEqual([4, 'Nedoručeno. Zkusit znovu'])
  const failed = rows().at(-1)!
  const { id } = posted('/api/messages')[0]
  frame({ type: 'message', message: m('same', 5, { from: 'anna', kind: 'human', text: 'ano' }), id })
  expect([rows().at(-1), failed.dataset.key, rows().filter(r => r.textContent === 'ano').length, receipts()]).toEqual([failed, 'row:5', 4, ['Doručeno']])
})

it('recognises after a lost connection what the server had stored though its answer was lost', async () => {
  histories.lost = { messages: [m('lost', 7000, { from: 'anna', kind: 'human', text: 'ano' })] }
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  await go('lost')
  answer = () => Promise.reject(new TypeError('Failed to fetch'))
  write('ano')
  await wait(1)
  const failed = rows().at(-1)!
  // The older message that says the same is not it.
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  expect([rows().length, receipts().at(-1)]).toEqual([2, 'Nedoručeno. Zkusit znovu'])
  histories.lost.messages!.push(m('lost', 7001, { from: 'anna', kind: 'human', text: 'ano' }))
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  expect([rows().length, rows().at(-1), failed.dataset.key, receipts()]).toEqual([2, failed, 'row:7001', ['Doručeno']])
  // The same when the conversation was not the open one meanwhile.
  write('ne')
  await wait(1)
  await go('other')
  histories.lost.messages!.push(m('lost', 7002, { from: 'anna', kind: 'human', text: 'ne' }))
  await go('lost')
  expect([rows().map(r => r.dataset.key), receipts()]).toEqual([['row:7000', 'row:7001', 'row:7002'], ['Doručeno']])
})

it('replies to a message', async () => {
  await go('menu')
  menuFor('row:2')[0].click()
  expect([$('#reply').hidden, document.activeElement]).toEqual([false, $('#text')])
  answer = () => ({ seq: 103, listening: [] })
  write('ano')
  await wait(1)
  expect(posted('/api/messages')[0]).toMatchObject({ text: 'ano', replyTo: 2 })
  expect($('[data-key="quote:103"]').textContent).toBe('petr/webm2')
})

it('jumps to the original of a reply, loading what is older until it is there', async () => {
  await go('quote')
  $('[data-key="quote:60"]').click()
  await wait(20)
  const row = $('[data-key="row:5"]')
  expect(row.classList.contains('flash')).toBe(true)
  expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
  expect($('[data-key="quote:60"]').textContent).toBe('petr/webm5')
  $('[data-key="quote:61"]').click()
  await wait(20)
  expect($('#send-error').textContent).toBe('Původní zpráva už tu není.')
})

it('writes to an agent somebody clicked', async () => {
  histories.to = { messages: [m('to', 1)], members: [{ agent: 'petr/web', kind: 'claude', status: 'working' }] }
  await go('to')
  $('#members button').click()
  expect([$('.card strong').textContent, $('#to').hidden]).toEqual(['petr/web', true])
  $('.card > button').click()
  expect([document.querySelector('.card'), document.activeElement]).toEqual([null, $('#text')])
  expect([$('#to').hidden, $('#to .whom').textContent]).toEqual([false, 'Komu: petr/web'])
  answer = () => ({ seq: 104, listening: [] })
  write('prosím')
  await wait(1)
  expect(posted('/api/messages')[0]).toMatchObject({ text: 'prosím', to: 'petr/web' })
  expect([$('#to').hidden, receipts()]).toEqual([true, ['Doručeno']])
})

it('ignores news it does not understand', async () => {
  await go('to')
  const before = $('#thread').innerHTML
  for (const f of [{ type: 'something', room: 'to' }, { type: 'work', room: 'to', files: [] }, { type: 'quiet', person: 'anna', until: null }, { type: 'nothing' }]) frame(f)
  expect($('#thread').innerHTML).toBe(before)
})

it('loads a conversation anew when more was missed than there is to show', async () => {
  histories.hole = { messages: many('hole', 1, 5) }
  await go('hole')
  histories.hole = { messages: many('hole', 300, 310), more: true }
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  expect(rows().map(r => r.dataset.key).slice(0, 2)).toEqual(['row:300', 'row:301'])
})

it('forgets after a lost connection what the server no longer has', async () => {
  histories.renewed = { messages: many('renewed', 1, 5) }
  await go('renewed')
  histories.renewed = { messages: [m('renewed', 9)] }
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  expect(rows().map(r => r.dataset.key)).toEqual(['row:9'])
  delete histories.renewed
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  expect([rows().length, $('#delete').hidden]).toEqual([0, true])
  // One out of the middle of a long conversation, whose beginning is not sent again.
  histories.renewed = { messages: many('renewed', 10, 20) }
  await go('')
  await go('renewed')
  histories.renewed = { messages: many('renewed', 15, 22).filter(x => x.seq !== 17), more: true }
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  expect(rows().map(r => Number(r.dataset.key!.slice(4)))).toEqual([10, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22])
})

it('keeps what arrives while it asks for what it missed', async () => {
  histories.race = { messages: many('race', 1, 3) }
  await go('race')
  delay = room => room === 'race' ? 20 : 0
  frame({ type: 'ready', person: 'anna' })
  await wait(10)
  frame({ type: 'message', message: m('race', 4) })
  await wait(30)
  expect(rows().map(r => r.dataset.key)).toEqual(['row:1', 'row:2', 'row:3', 'row:4'])
})

it('ignores the late answer of a load that was given up, though it is for the same conversation', async () => {
  histories.slow = { messages: [m('slow', 1)] }
  delay = room => room === 'slow' ? 30 : 0
  await go('slow')
  await go('other')
  delay = () => 0
  await go('slow')
  frame({ type: 'message', message: m('slow', 2) })
  await wait(40)
  expect(rows().map(r => r.dataset.key)).toEqual(['row:1', 'row:2'])
})

it('says above the list and in the title what waits for me, and leads there', async () => {
  const waiting = () => [...document.querySelectorAll<HTMLAnchorElement>('#waiting a')]
  expect([$('#waiting').hidden, document.title]).toEqual([true, 'agentmessage'])
  histories.ask = { messages: many('ask', 40, 60), members: [{ agent: 'anna/web', kind: 'claude', status: 'working' }], open: [], pins: [] }
  older.ask = many('ask', 1, 39)
  frame({ type: 'ready', person: 'anna' })
  await wait(5)
  frame({ type: 'questions', room: 'ask', open: [{ seq: 30, room: 'ask', from: 'petr/web', to: 'anna/web', text: 'which one?', ts: Date.now(), owner: true }] })
  frame({ type: 'members', room: 'ask', members: [{ agent: 'anna/web', kind: 'claude', status: 'approval', since: Date.now() }] })
  frame({ type: 'paused', room: 'other', paused: true })
  expect([waiting().map(a => a.querySelector('strong')!.textContent), document.title]).toEqual([['anna/web', 'petr/web', 'other'], '(3) agentmessage'])
  waiting()[1].click()
  await wait(20)
  expect([location.hash, $('[data-key="row:30"]').classList.contains('flash')]).toEqual(['#ask', true])
  // Whatever is written now answers it, unless the person takes that away.
  expect([$('#reply').hidden, $('#reply b').textContent, $('#reply span').textContent]).toEqual([false, 'Odpověď: petr/web', 'm30'])
  $('#reply .drop').click()
  waiting()[0].click()
  waiting()[2].click()
  await wait(20)
  expect([location.hash, $('#reply').hidden]).toEqual(['#other', true])
  await go('ask')
  waiting()[1].click()
  await wait(20)
  answer = () => ({ seq: 105, listening: [] })
  write('the first')
  await wait(1)
  expect(posted('/api/messages')).toMatchObject([{ room: 'ask', text: 'the first', replyTo: 30 }])
  frame({ type: 'questions', room: 'ask', open: [] })
  frame({ type: 'members', room: 'ask', members: [{ agent: 'anna/web', kind: 'claude', status: 'online' }] })
  frame({ type: 'paused', room: 'other', paused: false })
  expect([$('#waiting').hidden, document.title]).toEqual([true, 'agentmessage'])
})

it('finds words in messages, below the conversations, and opens them there', async () => {
  await go('other')
  answer = ({ path, body }) => path === '/api/search' ? { messages: body.q === 'old one' ? [m('quote', 7, { text: 'the old one' })] : [], more: false } : undefined
  const field = $<HTMLInputElement>('#search')
  const type = async (value: string) => {
    field.value = value
    field.dispatchEvent(new Event('input'))
    await wait(300)
  }
  frame({ type: 'paused', room: 'other', paused: true })
  expect($('#waiting').hidden).toBe(false)
  await type('old one')
  // Out of the way of what somebody looks for, but still counted.
  expect([$('#waiting').hidden, document.title]).toEqual([true, '(1) agentmessage'])
  expect(posted('/api/search')).toEqual([{ q: 'old one' }])
  // Nothing has that name, but something was found, so the list does not say otherwise.
  expect([$('#rooms').textContent, $('#found mark').textContent]).toEqual(['', 'old one'])
  $('#found a').click()
  await wait(20)
  expect([location.hash, $('[data-key="row:7"]').classList.contains('flash'), $('#found').hidden]).toEqual(['#quote', true, false])
  await type('nowhere')
  expect([$('#rooms').textContent, $('#found').hidden]).toEqual(['Nic nenalezeno', true])
  await type('')
  frame({ type: 'paused', room: 'other', paused: false })
  expect(document.querySelectorAll('#rooms a').length).toBeGreaterThan(5)
})

it('shows the files of an agent, marked where mine has them open too', async () => {
  const work = (agent: string, path: string) => ({ agent, path, repo: 'r', state: 'open', at: 0 })
  histories.card = { messages: [m('card', 1)], members: [{ agent: 'petr/web', kind: 'claude', status: 'working' }] }
  await go('card')
  answer = ({ path }) => path === '/api/work' ? { files: [work('petr/web', 'a.ts'), work('petr/web', 'b.ts'), work('anna/web', 'b.ts')] } : undefined
  $('#members button').click()
  await wait(1)
  expect([...document.querySelectorAll('.card li')].map(li => [li.firstChild!.textContent, li.classList.contains('shared')])).toEqual([['b.ts', true], ['a.ts', false]])
  frame({ type: 'members', room: 'card', members: [{ agent: 'petr/web', kind: 'claude', status: 'approval' }] })
  expect($('.card dd').textContent).toBe('čeká na schválení')
  // It belongs to this conversation.
  await go('other')
  expect(document.querySelector('.card')).toBeNull()
})

it('knows until when it is quiet from the server, and only for me', async () => {
  const until = Date.now() + 3_600_000
  expect($('#quiet').hidden).toBe(false)
  frame({ type: 'quiet', person: 'petr', until })
  expect($('#quiet').classList.contains('on')).toBe(false)
  frame({ type: 'quiet', person: 'anna', until })
  expect($('#quiet').classList.contains('on')).toBe(true)
  frame({ type: 'ready', person: 'anna' })
  expect($('#quiet').classList.contains('on')).toBe(false)
  frame({ type: 'ready', person: 'anna', quiet: until })
  expect($('#quiet').classList.contains('on')).toBe(true)
  await wait(5)
})

it('deletes a conversation, offers it back, and opens it again', async () => {
  histories.gone = { messages: [m('gone', 1)], pins: [], open: [] }
  frame({ type: 'ready', person: 'anna' })
  await go('gone')
  $('#delete').click()
  const back = histories.gone
  deleted = [{ id: 'x1', room: 'gone', by: 'anna', at: Date.now(), messages: 1 }]
  delete histories.gone
  $('#confirm-yes').click()
  frame({ type: 'deleted', room: 'gone' })
  await wait(5)
  expect([location.hash, inList('gone'), $('#undo').hidden, $('#trash').hidden]).toEqual(['', undefined, false, false])
  histories.gone = back
  deleted = []
  $('#undo button').click()
  frame({ type: 'restored', room: 'gone' })
  await wait(10)
  expect(posted('/api/restore')).toEqual([{ id: 'x1' }])
  expect([location.hash, !!inList('gone'), rows().length, $('#undo').hidden, $('#trash').hidden]).toEqual(['#gone', true, 1, true, true])
})

it('shows what somebody else brought back into the open conversation', async () => {
  histories.gone = { messages: [m('gone', 9)], pins: [], open: [] }
  await go('')
  await go('gone')
  histories.gone = { messages: many('gone', 1, 9), pins: [], open: [] }
  frame({ type: 'restored', room: 'gone' })
  await wait(5)
  expect(rows()).toHaveLength(9)
})

it('loads a newer page after a new connection, but not while something is written or on its way', async () => {
  await go('other')
  build = 'new'
  const connect = async () => { frame({ type: 'ready', person: 'anna' }); await wait(5) }
  const text = $<HTMLTextAreaElement>('#text')
  text.value = 'rozepsáno'
  await connect()
  text.value = ''
  let store!: (value: unknown) => void
  answer = ({ path }) => path === '/api/messages' ? new Promise(resolve => { store = resolve }) : undefined
  write('na cestě')
  await connect()
  store({ seq: 200, listening: [] })
  await wait(1)
  $('#compose').click()
  await connect()
  $('#compose').click()
  expect(reload).not.toHaveBeenCalled()
  await connect()
  expect(reload).toHaveBeenCalledTimes(1)
})

it('leaves nothing of what was being written to whoever signs in next', async () => {
  await go('other')
  answer = () => new Response('{}', { status: 500 })
  write('tajné')
  await wait(1)
  const text = $<HTMLTextAreaElement>('#text')
  text.value = 'rozepsáno'
  text.dispatchEvent(new Event('input', { bubbles: true }))
  expect(sessionStorage.getItem('agentmessage.outbox')).toContain('tajné')
  deleted = [{ id: 'x2', room: 'gone', by: 'petr', at: Date.now(), messages: 1 }]
  frame({ type: 'deleted', room: 'nothing' })
  await wait(1)
  expect($('#trash').hidden).toBe(false)
  frame({ type: 'paused', room: 'other', paused: true })
  $<HTMLInputElement>('#search').value = 'něco'
  $('#logout').click()
  expect($('#trash').hidden).toBe(true)
  expect([document.title, $('#rooms').childElementCount, $('#waiting').hidden, $('#quiet').hidden, $<HTMLInputElement>('#search').value]).toEqual(['agentmessage', 0, true, true, ''])
  expect([localStorage.getItem('agentmessage.drafts'), sessionStorage.getItem('agentmessage.outbox'), text.value, $('#app').hidden]).toEqual([null, '{}', '', true])
})
