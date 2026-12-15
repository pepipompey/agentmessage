import { exports } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import type { ClientFrame, History, Older, ReadResult, ServerFrame } from '../../shared/protocol'

type Who = 'anna' | 'petr'
const api = (path: string, who: Who | null, body?: unknown) =>
  exports.default.fetch(`https://am.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: who ? { authorization: `Bearer test-${who}` } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
const send = async (room: string, who: Who, text: string, agent?: string) =>
  (await (await api('/api/messages', who, { room, agent, text })).json<{ seq: number }>()).seq
const react = (room: string, who: Who, seq: number, emoji?: string, agent?: string, remove?: boolean) =>
  api('/api/react', who, { room, seq, emoji, agent, remove })
const history = async (room: string) => (await api(`/api/messages?room=${room}`, 'anna')).json<History>()
const taken = (r: History['reactions']) => r.map(x => [x.seq, x.from, x.emoji])
// What the plugin does: take what is there, then say it arrived.
const read = async (room: string, who: Who, agent: string) => {
  const result = await (await api('/api/read', who, { room, agent })).json<ReadResult>()
  const last = result.messages.at(-1)
  const id = result.reactions.at(-1)?.id
  if (last || id) await api('/api/ack', who, { room, agent, seq: last?.seq ?? 0, reactions: id })
  return result
}

it('lets a person and an agent react, shows it in the history, and replaces or takes back what a sender chose', async () => {
  const seq = await send('tap1', 'anna', 'ahoj', 'shop')
  expect((await react('tap1', 'petr', seq, '👍', 'web')).status).toBe(204)
  expect((await react('tap1', 'petr', seq, '❤️')).status).toBe(204)
  expect(taken((await history('tap1')).reactions)).toEqual([[seq, 'petr/web', '👍'], [seq, 'petr', '❤️']])
  await react('tap1', 'petr', seq, '😂', 'web')
  expect(taken((await history('tap1')).reactions)).toEqual([[seq, 'petr', '❤️'], [seq, 'petr/web', '😂']])
  expect((await react('tap1', 'petr', seq, undefined, 'web', true)).status).toBe(204)
  expect(taken((await history('tap1')).reactions)).toEqual([[seq, 'petr', '❤️']])
  expect((await history('tap1')).messages).toHaveLength(1)
})

it('accepts one emoji and nothing else', async () => {
  const seq = await send('tap2', 'anna', 'ahoj')
  for (const emoji of ['👍', '❤️', '‼️', '👍🏽', '🇨🇿', '👨‍👩‍👧', '1️⃣']) expect((await react('tap2', 'petr', seq, emoji)).status, emoji).toBe(204)
  for (const emoji of ['a', 'ab', '👍👍', '', ' ', '<b>', '👍x', '\u0000']) expect((await react('tap2', 'petr', seq, emoji)).status, JSON.stringify(emoji)).toBe(400)
  expect((await react('tap2', 'petr', seq)).status).toBe(400)
  expect((await react('tap2', 'petr', 0, '👍')).status).toBe(400)
  expect((await react('tap2', 'petr', seq, '👍', 'x/y')).status).toBe(400)
})

it('refuses a message that is not in the conversation, and a request without a token', async () => {
  const seq = await send('tap3', 'anna', 'ahoj')
  await send('tap3b', 'anna', 'jiná')
  expect((await react('tap3b', 'petr', seq, '👍')).status).toBe(404)
  expect((await react('tap3', 'petr', seq + 1000, '👍')).status).toBe(404)
  expect((await react('tap3', 'petr', seq + 1000, undefined, undefined, true)).status).toBe(404)
  expect((await react('tap3', null as unknown as Who, seq, '👍')).status).toBe(401)
})

it('tells the author of a message about reactions to it once, without waking anyone, and not about its own', async () => {
  const mine = await send('tap4', 'anna', 'otázka', 'shop')
  const theirs = await send('tap4', 'petr', 'odpověď', 'web')
  await react('tap4', 'petr', mine, '👍', 'web')
  await react('tap4', 'anna', theirs, '❤️', 'shop')
  await react('tap4', 'anna', mine, '😂', 'shop')
  const first = await read('tap4', 'anna', 'shop')
  expect(first.messages.map(m => m.seq)).toEqual([theirs])
  expect(first.reactions.map(r => [r.seq, r.from, r.emoji])).toEqual([[mine, 'petr/web', '👍']])
  expect(first.reactions[0].id).toBeGreaterThan(0)
  const again = await read('tap4', 'anna', 'shop')
  expect([again.messages, again.reactions]).toEqual([[], []])
  // A changed reaction counts as news; one taken back does not.
  await react('tap4', 'petr', mine, '❓', 'web')
  expect((await read('tap4', 'anna', 'shop')).reactions.map(r => r.emoji)).toEqual(['❓'])
  await react('tap4', 'petr', mine, undefined, 'web', true)
  expect((await read('tap4', 'anna', 'shop')).reactions).toEqual([])
})

it('keeps handing out a reaction until the reader says it arrived', async () => {
  const seq = await send('tap5', 'anna', 'ahoj', 'shop')
  await react('tap5', 'petr', seq, '👍', 'web')
  const peek = async () => (await (await api('/api/read', 'anna', { room: 'tap5', agent: 'shop' })).json<ReadResult>()).reactions
  const [one] = await peek()
  expect((await peek()).map(r => r.id)).toEqual([one.id])
  // It cannot be acknowledged beyond what exists.
  await api('/api/ack', 'anna', { room: 'tap5', agent: 'shop', seq: 0, reactions: one.id + 500 })
  expect(await peek()).toEqual([])
  await react('tap5', 'petr', seq, '❤️', 'web')
  expect((await peek()).map(r => r.emoji)).toEqual(['❤️'])
})

it('sends reactions to the pages that show the conversation, and leaves waiters without a new message', async () => {
  const seq = await send('tap6', 'anna', 'ahoj')
  const response = await exports.default.fetch('https://am.test/api/ws', { headers: { upgrade: 'websocket' } })
  const socket = response.webSocket!
  socket.accept()
  const frames: ServerFrame[] = []
  socket.addEventListener('message', event => { if (event.data !== 'pong') frames.push(JSON.parse(event.data as string)) })
  socket.send(JSON.stringify({ type: 'hello', token: 'test-anna', role: 'web' } satisfies ClientFrame))
  await vi.waitFor(() => expect(frames.some(f => f.type === 'ready')).toBe(true))
  await react('tap6', 'petr', seq, '👍', 'web')
  await react('tap6', 'petr', seq, undefined, 'web', true)
  await vi.waitFor(() => expect(frames.filter(f => f.type === 'reaction')).toEqual([
    { type: 'reaction', room: 'tap6', seq, from: 'petr/web', emoji: '👍' },
    { type: 'reaction', room: 'tap6', seq, from: 'petr/web', emoji: null },
  ]))
  socket.close(1000)
})

it('carries reactions with older pages, and forgets them with their conversation', async () => {
  const first = await send('tap7', 'anna', 'jedna')
  await react('tap7', 'petr', first, '👍')
  const second = await send('tap7', 'anna', 'dvě')
  const older = await (await api(`/api/messages?room=tap7&before=${second}`, 'anna')).json<Older>()
  expect(older.reactions.map(r => r.seq)).toEqual([first])
  expect((await (await api(`/api/messages?room=tap7&before=${first}`, 'anna')).json<Older>()).reactions).toEqual([])
  await api('/api/delete', 'anna', { room: 'tap7' })
  await send('tap7', 'anna', 'znovu')
  expect((await history('tap7')).reactions).toEqual([])
})

it('lets one person react only so much in a minute', async () => {
  const seq = await send('tap8', 'anna', 'ahoj')
  // The earlier tests reacted too; what counts is the last minute.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 120_000)
  for (let i = 0; i < 60; i++) expect((await react('tap8', 'petr', seq, i % 2 ? '👍' : '❤️', `a${i}`)).status).toBe(204)
  const refused = await react('tap8', 'petr', seq, '👍', 'extra')
  expect([refused.status, await refused.json()]).toEqual([429, { error: 'rate_limited' }])
  expect((await react('tap8', 'anna', seq, '👍')).status).toBe(204)
  vi.useRealTimers()
})
