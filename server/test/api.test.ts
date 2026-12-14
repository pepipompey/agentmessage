import { exports } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import type { History, ReadResult, RoomSummary } from '../../shared/protocol'

type Who = 'anna' | 'petr'
const api = (path: string, who: Who | null, body?: unknown) =>
  exports.default.fetch(`https://am.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: who ? { authorization: `Bearer test-${who}` } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
const send = (room: string, who: Who, agent?: string, text = 'ahoj', to?: string) =>
  api('/api/messages', who, { room, agent, text, to })
const peek = async (room: string, who: Who, agent: string) =>
  (await api('/api/read', who, { room, agent })).json<ReadResult>()
const ack = (room: string, who: Who, agent: string, seq: number) => api('/api/ack', who, { room, agent, seq })
// What the plugin does: take the messages, then say they arrived.
const read = async (room: string, who: Who, agent: string) => {
  const result = await peek(room, who, agent)
  if (result.messages.length) await ack(room, who, agent, result.messages.at(-1)!.seq)
  return result
}
const history = async (room: string) => (await api(`/api/messages?room=${room}`, 'anna')).json<History>()

it('401 without or with wrong token', async () => {
  expect((await api('/api/rooms', null)).status).toBe(401)
  const wrong = await exports.default.fetch('https://am.test/api/rooms', { headers: { authorization: 'Bearer test-nobody' } })
  expect(wrong.status).toBe(401)
})

it('composes sender from token and rejects a person inside agent', async () => {
  await send('r1', 'anna', 'eshop')
  expect((await read('r1', 'petr', 'eshop')).messages[0].from).toBe('anna/eshop')
  expect((await send('r1', 'anna', 'petr/eshop')).status).toBe(400)
})

it('returns others messages once, in order, never own', async () => {
  await send('r2', 'anna', 'a', 'one'); await send('r2', 'anna', 'a', 'two')
  expect((await read('r2', 'petr', 'b')).messages.map(m => m.text)).toEqual(['one', 'two'])
  expect((await read('r2', 'petr', 'b')).messages).toEqual([])
  expect((await read('r2', 'anna', 'a')).messages).toEqual([])
})

it('new reader starts 20 back but keeps messages addressed to it', async () => {
  await send('r3', 'anna', undefined, 'for-you', 'petr/late')
  for (let i = 0; i < 25; i++) await send('r3', 'anna', undefined, `m${i}`)
  const first = await read('r3', 'petr', 'late')
  expect(first.messages[0].text).toBe('for-you')
  expect(first.messages).toHaveLength(20); expect(first.remaining).toBe(6)
  expect((await read('r3', 'petr', 'other')).messages[0].text).toBe('m5')
})

it('loses nothing when a batch is longer than one page', async () => {
  await send('batch', 'anna', undefined, 'first')
  await read('batch', 'petr', 'b')
  for (let i = 0; i < 25; i++) await send('batch', 'anna', undefined, `n${i}`)
  const one = await read('batch', 'petr', 'b')
  const two = await read('batch', 'petr', 'b')
  expect([one.remaining, two.remaining]).toEqual([5, 0])
  expect([...one.messages, ...two.messages].map(m => m.text)).toEqual(Array.from({ length: 25 }, (_, i) => `n${i}`))
})

it('refuses the 11th agent message until a human steps in', async () => {
  for (let i = 0; i < 10; i++) expect((await send('r4', 'anna', 'a')).status).toBe(200)
  expect((await send('r4', 'petr', 'b')).status).toBe(429)
  expect((await history('r4')).paused).toBe(true)
  expect((await api('/api/continue', 'anna', { room: 'r4' })).status).toBe(204)
  expect((await send('r4', 'petr', 'b')).status).toBe(200)
  for (let i = 0; i < 9; i++) await send('r4', 'anna', 'a')
  expect((await send('r4', 'anna', 'a')).status).toBe(429)
  await send('r4', 'anna')
  expect((await send('r4', 'anna', 'a')).status).toBe(200)
})

it('413 over 8192 bytes', async () => {
  expect((await send('r5', 'anna', 'a', 'č'.repeat(4097))).status).toBe(413)
  expect((await send('r5', 'anna', 'a', 'č'.repeat(4096))).status).toBe(200)
})

it('400 on bad input', async () => {
  expect((await send('Bad Room', 'anna', 'a')).status).toBe(400)
  expect((await send('r6', 'anna', 'a', '')).status).toBe(400)
  expect((await send('r6', 'anna', 'a', 'x', 'petr')).status).toBe(400)
  expect((await api('/api/read', 'anna', { room: 'r6' })).status).toBe(400)
  const notJson = await exports.default.fetch('https://am.test/api/messages', {
    method: 'POST', headers: { authorization: 'Bearer test-anna' }, body: 'x',
  })
  expect(notJson.status).toBe(400)
  expect((await api('/api/nothing', 'anna')).status).toBe(404)
})

it('history carries messages and read positions, rooms list the last message', async () => {
  await send('r7', 'anna', 'a', 'hello', 'petr/b')
  await send('r7', 'anna', undefined, 'from a person')
  await read('r7', 'petr', 'b')
  const h = await history('r7')
  expect(h.messages.map(m => [m.from, m.kind, m.to, m.text])).toEqual([
    ['anna/a', 'agent', 'petr/b', 'hello'],
    ['anna', 'human', null, 'from a person'],
  ])
  expect(h.cursors).toEqual([{ agent: 'petr/b', initial: 0, seq: h.messages[1].seq }])
  expect(h.paused).toBe(false)
  const rooms = await (await api('/api/rooms', 'petr')).json<RoomSummary[]>()
  expect(rooms.find(r => r.room === 'r7')).toMatchObject({ lastSeq: h.messages[1].seq, lastText: 'from a person', paused: false })
})

it('keeps a page of long messages small enough to reach Claude', async () => {
  await send('big', 'anna', undefined, 'first')
  await read('big', 'petr', 'b')
  for (let i = 0; i < 5; i++) await send('big', 'anna', undefined, 'x'.repeat(8000))
  const pages = [await read('big', 'petr', 'b'), await read('big', 'petr', 'b'), await read('big', 'petr', 'b')]
  expect(pages.map(p => [p.messages.length, p.remaining])).toEqual([[2, 3], [2, 1], [1, 0]])
})

it('gives the same messages again until they are acknowledged', async () => {
  await send('ack1', 'anna', 'a', 'do not lose me')
  expect((await peek('ack1', 'petr', 'b')).messages).toHaveLength(1)
  expect((await history('ack1')).cursors).toEqual([{ agent: 'petr/b', initial: 0, seq: 0 }])
  const again = await peek('ack1', 'petr', 'b')
  expect(again.messages.map(m => m.text)).toEqual(['do not lose me'])
  expect((await ack('ack1', 'petr', 'b', again.messages[0].seq)).status).toBe(204)
  expect((await peek('ack1', 'petr', 'b')).messages).toEqual([])
})

it('never moves a read position back, or past what exists', async () => {
  await send('ack2', 'anna', 'a', 'one'); await send('ack2', 'anna', 'a', 'two')
  const { messages: [one, two] } = await peek('ack2', 'petr', 'b')
  await ack('ack2', 'petr', 'b', 999999)
  await ack('ack2', 'petr', 'b', one.seq)
  expect((await history('ack2')).cursors[0].seq).toBe(two.seq)
  await send('ack2', 'anna', 'a', 'three')
  expect((await peek('ack2', 'petr', 'b')).messages.map(m => m.text)).toEqual(['three'])
  expect((await ack('ack2', 'petr', 'b', -1)).status).toBe(400)
  expect((await api('/api/ack', 'petr', { room: 'ack2', seq: 1 })).status).toBe(400)
})

it('strips characters that could drive a terminal or reorder text', async () => {
  await send('ctl', 'anna', 'a', 'a\u001b]52;c;aGk=\u0007b\r\n\tc\u0000\u009b‮d')
  expect((await history('ctl')).messages[0].text).toBe('a]52;c;aGk=b\n\tcd')
  expect((await send('ctl', 'anna', 'a', '\u001b\u0007')).status).toBe(400)
})

it('stops one address from flooding the API, without touching others', async () => {
  const from = (ip: string) => exports.default.fetch('https://am.test/api/rooms', { headers: { 'cf-connecting-ip': ip } })
  const statuses = new Set<number>()
  for (let i = 0; i < 300; i++) statuses.add((await from('203.0.113.7')).status)
  expect([...statuses]).toEqual([401])
  const limited = await from('203.0.113.7')
  expect([limited.status, await limited.json()]).toEqual([429, { error: 'rate_limited' }])
  expect((await from('203.0.113.8')).status).toBe(401)
})

it('lets one person write only so much to a conversation in a minute', async () => {
  for (let i = 0; i < 30; i++) expect((await send('busy', 'anna')).status).toBe(200)
  const refused = await send('busy', 'anna')
  expect([refused.status, await refused.json()]).toEqual([429, { error: 'rate_limited' }])
  expect((await send('busy', 'petr')).status).toBe(200)
  expect((await send('calm', 'anna')).status).toBe(200)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.now() + 61_000)
    expect((await send('busy', 'anna')).status).toBe(200)
  } finally {
    vi.useRealTimers()
  }
})
