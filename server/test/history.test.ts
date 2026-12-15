import { env, exports } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import type { ClientFrame, History, Older, RoomSummary, ServerFrame } from '../../shared/protocol'

type Who = 'anna' | 'petr'
const api = (path: string, who: Who | null, body?: unknown) =>
  exports.default.fetch(`https://am.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: who ? { authorization: `Bearer test-${who}` } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
const send = (room: string, who: Who, text: string, agent?: string) => api('/api/messages', who, { room, agent, text })
const history = async (room: string) => (await api(`/api/messages?room=${room}`, 'anna')).json<History>()
const older = async (room: string, before: number) => (await api(`/api/messages?room=${room}&before=${before}`, 'anna')).json<Older>()
const rooms = async () => (await (await api('/api/rooms', 'anna')).json<RoomSummary[]>()).map(r => r.room)

/** One person may write 30 a minute to a conversation, so the clock jumps ahead now and then. */
async function fill(room: string, count: number): Promise<void> {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    for (let i = 0; i < count; i++) {
      if (i % 25 === 0) vi.setSystemTime(Date.now() + 61_000)
      expect((await send(room, 'anna', `m${i}`)).status).toBe(200)
    }
  } finally {
    vi.useRealTimers()
  }
}

it('shows the last 200 messages and lets the page go back through the older ones', async () => {
  await fill('long', 450)
  const latest = await history('long')
  expect([latest.messages.length, latest.messages[0].text, latest.more]).toEqual([200, 'm250', true])
  const second = await older('long', latest.messages[0].seq)
  expect([second.messages.length, second.messages[0].text, second.messages.at(-1)!.text, second.more]).toEqual([100, 'm150', 'm249', true])
  const third = await older('long', second.messages[0].seq)
  expect([third.messages[0].text, third.more]).toEqual(['m50', true])
  const last = await older('long', third.messages[0].seq)
  expect([last.messages.length, last.messages[0].text, last.more]).toEqual([50, 'm0', false])
  expect((await older('long', last.messages[0].seq)).messages).toEqual([])
})

it('says there is nothing older when everything fits', async () => {
  await send('short', 'anna', 'one')
  expect((await history('short')).more).toBe(false)
})

it('refuses an older page without a plain number', async () => {
  for (const before of ['abc', '-1', '1.5', '']) expect((await api(`/api/messages?room=short&before=${before}`, 'anna')).status).toBe(400)
})

it('deletes a conversation with everything that belongs to it, and tells the pages that show it', async () => {
  await send('gone', 'anna', 'hello', 'a')
  await api('/api/status', 'anna', { room: 'gone', agent: 'a', state: 'working' })
  await api('/api/read', 'petr', { room: 'gone', agent: 'b' })
  await send('stays', 'anna', 'still here')
  const response = await exports.default.fetch('https://am.test/api/ws', { headers: { upgrade: 'websocket' } })
  const socket = response.webSocket!
  socket.accept()
  const frames: ServerFrame[] = []
  socket.addEventListener('message', event => { if (event.data !== 'pong') frames.push(JSON.parse(event.data as string)) })
  socket.send(JSON.stringify({ type: 'hello', token: 'test-petr', role: 'web' } satisfies ClientFrame))
  await vi.waitFor(() => expect(frames.some(f => f.type === 'ready')).toBe(true))

  expect((await api('/api/delete', 'petr', { room: 'gone' })).status).toBe(204)
  expect(await rooms()).toContain('stays')
  expect(await rooms()).not.toContain('gone')
  expect(await history('gone')).toMatchObject({ messages: [], cursors: [], members: [], more: false })
  expect((await history('stays')).messages).toHaveLength(1)
  await vi.waitFor(() => expect(frames).toContainEqual({ type: 'deleted', room: 'gone' }))
  // The conversation can be started again, from nothing.
  await send('gone', 'anna', 'again')
  expect((await history('gone')).messages.map(m => m.text)).toEqual(['again'])
  expect((await api('/api/delete', null, { room: 'gone' })).status).toBe(401)
  expect((await api('/api/delete', 'anna', { room: '' })).status).toBe(400)
  socket.close(1000)
})

it('forgets messages older than the retention, and conversations that become empty', async () => {
  const hub = env.HUB.getByName('hub')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    await send('old-room', 'anna', 'ancient')
    await send('mixed', 'anna', 'ancient too')
    vi.setSystemTime(Date.now() + 40 * 86_400_000)
    await send('mixed', 'anna', 'fresh')
    await hub.purge(30)
  } finally {
    vi.useRealTimers()
  }
  expect(await rooms()).not.toContain('old-room')
  expect((await history('mixed')).messages.map(m => m.text)).toEqual(['fresh'])
})
