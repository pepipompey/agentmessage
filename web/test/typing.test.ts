import { expect, it, vi } from 'vitest'
import type { History, Message, ServerFrame } from '../../shared/protocol'
import { typingAfter, typists } from '../src/typing'

const m = (seq: number, from: string): Message => ({ seq, room: 'r', from, kind: 'agent', to: null, text: 'x', ts: 0 })
const history = (more: Partial<History> = {}): History =>
  ({ messages: [m(1, 'anna/a'), m(2, 'petr/b')], more: false, reactions: [], cursors: [], listening: ['petr/b'], paused: false, members: [], ...more })
const read = (agent: string, seq: number, initial = 0): ServerFrame => ({ type: 'read', room: 'r', cursor: { agent, initial, seq } })
const after = (frame: ServerFrame, typing: string[] = [], h = history()) => [...typingAfter(new Set(typing), frame, h)]

it('starts when an agent reads what somebody else wrote', () => {
  expect(after(read('petr/b', 2))).toEqual(['petr/b'])
})

it('does not start when there was nothing of others to read', () => {
  expect(after(read('petr/b', 2), [], history({ cursors: [{ agent: 'petr/b', initial: 0, seq: 2 }] }))).toEqual([])
  expect(after(read('petr/b', 2, 1))).toEqual([])
})

it('stops when that agent writes, and only for that one', () => {
  expect(after({ type: 'message', message: m(3, 'petr/b') }, ['petr/b', 'iva/c'])).toEqual(['iva/c'])
  expect(after({ type: 'message', message: m(3, 'anna/a') }, ['petr/b'])).toEqual(['petr/b'])
})

it('stops when the agent finishes without answering, or its session goes away', () => {
  expect(after({ type: 'presence', room: 'r', listening: ['petr/b'], joined: 'petr/b' }, ['petr/b'])).toEqual([])
  expect(after({ type: 'presence', room: 'r', listening: [] }, ['petr/b'])).toEqual([])
  // Somebody else coming or going changes nothing.
  expect(after({ type: 'presence', room: 'r', listening: ['petr/b', 'iva/c'], joined: 'iva/c' }, ['petr/b'])).toEqual(['petr/b'])
  expect(after({ type: 'presence', room: 'r', listening: [] }, ['iva/c'], history({ listening: [] }))).toEqual(['iva/c'])
})

it('follows the reported status', () => {
  const members = (status: 'working' | 'online' | 'approval' | 'offline') => ({ type: 'members' as const, room: 'r', members: [{ agent: 'petr/b', kind: 'claude' as const, status }] })
  const working = history({ members: members('working').members })
  expect(after(members('working'), ['petr/b'], working)).toEqual(['petr/b'])
  expect(after(members('online'), ['petr/b'], working)).toEqual([])
  expect(after(members('approval'), ['petr/b'], working)).toEqual([])
  expect(after(members('offline'), ['petr/b'])).toEqual([])
  // Without a report that it was working, "online" says nothing about whether it is still composing.
  expect(after(members('online'), ['petr/b'], history({ members: members('online').members }))).toEqual(['petr/b'])
})

it('takes the dots away after three minutes, whatever happened to the session', () => {
  vi.useFakeTimers()
  const gone = vi.fn()
  const typing = typists(gone)
  typing.follow(read('petr/b', 2), history())
  vi.advanceTimersByTime(179_000)
  expect([...typing.now]).toEqual(['petr/b'])
  vi.advanceTimersByTime(1000)
  expect([[...typing.now], gone.mock.calls.length]).toEqual([[], 1])
  vi.useRealTimers()
})
