import { exports } from 'cloudflare:workers'
import { expect, it, vi } from 'vitest'
import { CLOSE_AUTH, CLOSE_REPLACED, type ClientFrame, type History, type PostResult, type ServerFrame } from '../../shared/protocol'

type Who = 'anna' | 'petr'
const api = (path: string, who: Who, body?: unknown) =>
  exports.default.fetch(`https://am.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer test-${who}` },
    body: body ? JSON.stringify(body) : undefined,
  })
const send = async (room: string, who: Who, agent?: string, to?: string) =>
  (await api('/api/messages', who, { room, agent, to, text: 'secret words' })).json<PostResult>()

const open = async () => {
  const response = await exports.default.fetch('https://am.test/api/ws', { headers: { upgrade: 'websocket' } })
  const socket = response.webSocket!
  socket.accept()
  const frames: ServerFrame[] = []
  const raw: string[] = []
  let code: number | undefined
  socket.addEventListener('message', event => {
    raw.push(event.data as string)
    if (event.data !== 'pong') frames.push(JSON.parse(event.data as string))
  })
  socket.addEventListener('close', event => { code = event.code })
  return {
    socket, frames, raw,
    code: () => code,
    say: (frame: ClientFrame) => socket.send(JSON.stringify(frame)),
    of: <T extends ServerFrame['type']>(type: T) => frames.filter((f): f is Extract<ServerFrame, { type: T }> => f.type === type),
  }
}
type Client = Awaited<ReturnType<typeof open>>
const ready = (client: Client) => vi.waitFor(() => expect(client.of('ready')).toHaveLength(1))
const closed = (client: Client, code: number) => vi.waitFor(() => expect(client.code()).toBe(code))

const web = async (who: Who = 'anna') => {
  const client = await open()
  client.say({ type: 'hello', token: `test-${who}`, role: 'web' })
  await ready(client)
  return client
}
const waiter = async (room: string, who: Who, agent: string, since = 1) => {
  const client = await open()
  client.say({ type: 'hello', token: `test-${who}`, role: 'waiter', room, agent, since })
  return client
}

it('closes 4003 on bad token', async () => {
  const client = await open()
  client.say({ type: 'hello', token: 'test-nobody', role: 'web' })
  await closed(client, CLOSE_AUTH)
  expect(client.frames).toEqual([])
})

it('closes a socket that sends a malformed hello', async () => {
  const client = await open()
  client.say({ type: 'hello', token: 'test-anna', role: 'waiter', room: 'Bad Room', agent: 'a', since: 1 })
  await closed(client, 1008)
})

it('no broadcast before hello', async () => {
  const silent = await open()
  const listener = await web()
  await send('quiet', 'anna', 'a')
  await vi.waitFor(() => expect(listener.of('message')).toHaveLength(1))
  expect(silent.frames).toEqual([])
})

it('waiter ready lists unread without text', async () => {
  await send('w1', 'anna', 'a')
  const client = await waiter('w1', 'petr', 'b')
  await ready(client)
  const [frame] = client.of('ready')
  expect(frame.person).toBe('petr')
  expect(Object.keys(frame.unread![0]).sort()).toEqual(['from', 'seq', 'to'])
  expect(client.raw.join()).not.toContain('secret words')
})

it('newer since wins', async () => {
  const older = await waiter('w2', 'petr', 'b', 10)
  await ready(older)
  const newer = await waiter('w2', 'petr', 'b', 20)
  await closed(older, CLOSE_REPLACED)
  const late = await waiter('w2', 'petr', 'b', 15)
  await closed(late, CLOSE_REPLACED)
  expect(newer.code()).toBeUndefined()
})

it('equal since: the newer connection wins', async () => {
  const first = await waiter('w3', 'petr', 'b', 5)
  await ready(first)
  const second = await waiter('w3', 'petr', 'b', 5)
  await closed(first, CLOSE_REPLACED)
  expect(second.code()).toBeUndefined()
})

it('web gets message, read, presence and paused', async () => {
  const listener = await web()
  const b = await waiter('w4', 'petr', 'b')
  // `joined` names who just connected: a session starts a new waiter when it finishes answering.
  await vi.waitFor(() => expect(listener.of('presence').at(-1)).toEqual({ type: 'presence', room: 'w4', listening: ['petr/b'], joined: 'petr/b' }))
  expect((await (await api('/api/messages?room=w4', 'anna')).json<History>()).listening).toEqual(['petr/b'])

  await send('w4', 'anna', 'a')
  await vi.waitFor(() => expect(listener.of('message')[0].message).toMatchObject({ from: 'anna/a', text: 'secret words' }))
  const { messages } = await (await api('/api/read', 'petr', { room: 'w4', agent: 'b' })).json<{ messages: { seq: number }[] }>()
  await api('/api/ack', 'petr', { room: 'w4', agent: 'b', seq: messages.at(-1)!.seq })
  await vi.waitFor(() => expect(listener.of('read')[0]).toMatchObject({ room: 'w4', cursor: { agent: 'petr/b', initial: 0 } }))

  for (let i = 0; i < 9; i++) await send('w4', 'anna', 'a')
  await vi.waitFor(() => expect(listener.of('paused')).toEqual([{ type: 'paused', room: 'w4', paused: true }]))
  await api('/api/continue', 'anna', { room: 'w4' })
  await vi.waitFor(() => expect(listener.of('paused').at(-1)).toEqual({ type: 'paused', room: 'w4', paused: false }))

  b.socket.close(1000)
  await vi.waitFor(() => expect(listener.of('presence').at(-1)).toEqual({ type: 'presence', room: 'w4', listening: [] }))
})

it('waiter gets only its room', async () => {
  const client = await waiter('w5', 'petr', 'b')
  await ready(client)
  await send('other', 'anna', 'a')
  await send('w5', 'anna', 'a')
  await vi.waitFor(() => expect(client.of('message')).toHaveLength(1))
  expect(client.of('message')[0].message.room).toBe('w5')
})

it('post reports listening recipients', async () => {
  expect((await send('w6', 'anna', 'a')).listening).toEqual([])
  await ready(await waiter('w6', 'petr', 'b'))
  await ready(await waiter('w6', 'anna', 'a'))
  expect((await send('w6', 'anna', 'a')).listening).toEqual(['petr/b'])
  // petr has an agent here and it is not this one, so the name is a mistake rather than somebody to wait for.
  expect(await send('w6', 'anna', 'a', 'petr/c')).toEqual({ error: 'unknown_recipient', known: ['petr/b'] })
  expect((await send('w6', 'petr', 'b', 'anna/a')).listening).toEqual(['anna/a'])
})

it('answers ping with pong', async () => {
  const client = await web()
  client.socket.send('ping')
  await vi.waitFor(() => expect(client.raw).toContain('pong'))
})

it('keeps only so many sockets waiting for their hello', async () => {
  const signedIn = await web()
  const first = await open()
  for (let i = 0; i < 32; i++) await open()
  await closed(first, 1008)
  expect(signedIn.code()).toBeUndefined()
})

it('drops a socket that never says hello', async () => {
  const silent = await open()
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.now() + 11_000)
    const next = await open()
    await closed(silent, 1008)
    expect(next.code()).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})
