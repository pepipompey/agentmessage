import { env, exports } from 'cloudflare:workers'
import { runInDurableObject } from 'cloudflare:test'
import { expect, vi } from 'vitest'
import { PROTOCOL, type ClientFrame, type History, type Member, type PostBody, type PostResult, type ReadResult, type RoomSummary, type ServerFrame } from '../../shared/protocol'
import type { Hub } from '../src/hub'

export type Who = 'anna' | 'petr'
export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR

export const api = (path: string, who: Who, body?: unknown) =>
  exports.default.fetch(`https://am.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer test-${who}` },
    body: body ? JSON.stringify(body) : undefined,
  })
/** The answer of a request, with its status when it was refused. */
export const answer = async (path: string, who: Who, body?: unknown) => {
  const response = await api(path, who, body)
  return [response.status, response.status === 204 ? null : await response.json()]
}
export const post = (room: string, from: string, text: string, more: Partial<PostBody> & Record<string, unknown> = {}) => {
  const [who, agent] = from.split('/') as [Who, string | undefined]
  return api('/api/messages', who, { room, agent, text, ...more })
}
export const send = async (room: string, from: string, text: string, more: Partial<PostBody> = {}) => {
  const response = await post(room, from, text, more)
  expect(response.status, text).toBe(200)
  return response.json<PostResult>()
}
export const read = async (room: string, agent: string) => {
  const [who, name] = agent.split('/') as [Who, string]
  const result = await (await api('/api/read', who, { room, agent: name })).json<ReadResult>()
  if (result.messages.length) await api('/api/ack', who, { room, agent: name, seq: result.messages.at(-1)!.seq })
  return result
}
export const report = (room: string, from: string, state: string, more: Record<string, unknown> = {}) => {
  const [who, agent] = from.split('/') as [Who, string]
  return api('/api/status', who, { room, agent, state, ...more })
}
export const history = async (room: string) => (await api(`/api/messages?room=${room}`, 'anna')).json<History>()
export const rooms = async () => (await api('/api/rooms', 'anna')).json<RoomSummary[]>()
export const member = async (room: string, agent: string): Promise<Member | undefined> =>
  (await history(room)).members.find(m => m.agent === agent)

export async function connect(hello: ClientFrame) {
  const response = await exports.default.fetch('https://am.test/api/ws', { headers: { upgrade: 'websocket' } })
  const socket = response.webSocket!
  socket.accept()
  const frames: ServerFrame[] = []
  let code: number | undefined
  socket.addEventListener('message', event => { if (event.data !== 'pong') frames.push(JSON.parse(event.data as string)) })
  socket.addEventListener('close', event => { code = event.code })
  socket.send(JSON.stringify(hello))
  await vi.waitFor(() => expect(frames.some(f => f.type === 'ready') || code !== undefined).toBe(true))
  return {
    socket, frames, code: () => code,
    of: <T extends ServerFrame['type']>(type: T) => frames.filter((f): f is Extract<ServerFrame, { type: T }> => f.type === type),
  }
}
export const page = (who: Who, v: number | null = PROTOCOL) =>
  connect({ type: 'hello', token: `test-${who}`, role: 'web', ...(v !== null && { v }) })
export const waiter = (room: string, name: string, v: number | null = PROTOCOL) => {
  const [who, agent] = name.split('/')
  return connect({ type: 'hello', token: `test-${who}`, role: 'waiter', room, agent, since: Date.now(), ...(v !== null && { v }) })
}

/** Lets the clock run ahead for the length of `run`; `ahead` moves it, counted from now. */
export async function later<T>(run: (ahead: (ms: number) => void) => Promise<T>): Promise<T> {
  const now = Date.now()
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    return await run(ms => { vi.setSystemTime(now + ms) })
  } finally {
    vi.useRealTimers()
  }
}

export const hub = () => env.HUB.getByName('hub')
/** For what only the object itself can show or change. */
export const runInHub = <T>(run: (instance: Hub) => T): Promise<T> => runInDurableObject(hub(), (instance: Hub) => run(instance))
export const inHub = <T>(run: (sql: SqlStorage) => T): Promise<T> => runInDurableObject(hub(), (_, state) => run(state.storage.sql))
