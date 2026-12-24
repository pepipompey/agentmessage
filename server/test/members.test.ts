import { exports } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import type { ClientFrame, History, Member, RoomSummary, ServerFrame } from '../../shared/protocol'

type Who = 'anna' | 'petr'
const api = (path: string, who: Who, body?: unknown) =>
  exports.default.fetch(`https://am.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer test-${who}` },
    body: body ? JSON.stringify(body) : undefined,
  })
const report = (room: string, who: Who, agent: string, state: string, more: Record<string, unknown> = {}) =>
  api('/api/status', who, { room, agent, state, ...more })
const members = async (room: string) => (await (await api(`/api/messages?room=${room}`, 'anna')).json<History>()).members
const statusOf = async (room: string, agent: string) => (await members(room)).find(m => m.agent === agent)?.status

const connect = async (hello: ClientFrame) => {
  const response = await exports.default.fetch('https://am.test/api/ws', { headers: { upgrade: 'websocket' } })
  const socket = response.webSocket!
  socket.accept()
  const frames: ServerFrame[] = []
  socket.addEventListener('message', event => { if (event.data !== 'pong') frames.push(JSON.parse(event.data as string)) })
  socket.send(JSON.stringify(hello))
  await vi.waitFor(() => expect(frames.some(f => f.type === 'ready')).toBe(true))
  return { socket, frames, lists: () => frames.flatMap(f => f.type === 'members' ? [f.members] : []) }
}
const waiter = (room: string, who: Who, agent: string, kind?: 'codex') =>
  connect({ type: 'hello', token: `test-${who}`, role: 'waiter', room, agent, since: Date.now(), ...(kind && { kind }) })

it('shows an agent online while it listens and offline after', async () => {
  const client = await waiter('s1', 'petr', 'shop')
  // Its hello gave no version, as one of a plugin from before versions were counted.
  expect(await members('s1')).toEqual<Member[]>([{ agent: 'petr/shop', kind: 'claude', status: 'online', seen: expect.any(Number), old: true }])
  client.socket.close(1000)
  await vi.waitFor(async () => expect(await statusOf('s1', 'petr/shop')).toBe('offline'))
})

it('takes the kind of agent from its hello or report', async () => {
  await waiter('s2', 'petr', 'x', 'codex')
  await report('s2', 'anna', 'y', 'working', { kind: 'antigravity' })
  expect((await members('s2')).map(m => [m.agent, m.kind])).toEqual([['anna/y', 'antigravity'], ['petr/x', 'codex']])
})

it('follows what the agent reports, also between two waiters', async () => {
  expect((await report('s3', 'anna', 'a', 'working')).status).toBe(204)
  expect(await statusOf('s3', 'anna/a')).toBe('working')
  await report('s3', 'anna', 'a', 'approval')
  expect(await statusOf('s3', 'anna/a')).toBe('approval')
  await report('s3', 'anna', 'a', 'online')
  expect(await statusOf('s3', 'anna/a')).toBe('offline')
  await waiter('s3', 'anna', 'a')
  expect(await statusOf('s3', 'anna/a')).toBe('online')
})

it('ignores a report that is older than the last one', async () => {
  await report('s4', 'anna', 'a', 'approval', { at: 2000 })
  await report('s4', 'anna', 'a', 'working', { at: 1000 })
  expect(await statusOf('s4', 'anna/a')).toBe('approval')
})

it('stops believing "working" after half an hour of silence, and forgets members after two weeks', async () => {
  await report('s5', 'anna', 'a', 'working')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.now() + 31 * 60_000)
    expect(await statusOf('s5', 'anna/a')).toBe('offline')
    vi.setSystemTime(Date.now() + 15 * 24 * 3600_000)
    expect(await members('s5')).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

it('counts agents that only wrote, never people', async () => {
  await api('/api/messages', 'anna', { room: 's6', agent: 'a', text: 'x' })
  await api('/api/messages', 'petr', { room: 's6', text: 'x' })
  expect((await members('s6')).map(m => m.agent)).toEqual(['anna/a'])
  const rooms = await (await api('/api/rooms', 'anna')).json<RoomSummary[]>()
  expect(rooms.find(r => r.room === 's6')!.members).toEqual([{ agent: 'anna/a', kind: 'claude', status: 'offline', seen: expect.any(Number) }])
})

it('tells the web when members change', async () => {
  const web = await connect({ type: 'hello', token: 'test-anna', role: 'web' })
  const client = await waiter('s7', 'petr', 'shop')
  await vi.waitFor(() => expect(web.lists().at(-1)).toMatchObject([{ agent: 'petr/shop', kind: 'claude', status: 'online' }]))
  await report('s7', 'petr', 'shop', 'working')
  await vi.waitFor(() => expect(web.lists().at(-1)![0].status).toBe('working'))
  await report('s7', 'petr', 'shop', 'offline')
  client.socket.close(1000)
  await vi.waitFor(() => expect(web.lists().at(-1)![0].status).toBe('offline'))
})

it('refuses what it does not know', async () => {
  for (const [state, more] of [['sleeping', {}], ['working', { kind: 'gpt' }], ['working', { at: 'now' }]] as const) {
    expect((await report('s8', 'anna', 'a', state, more)).status).toBe(400)
  }
  expect((await api('/api/status', 'anna', { room: 's8', state: 'working' })).status).toBe(400)
})
