import { expect, it } from 'vitest'
import type { History, Message, ServerFrame } from '../../shared/protocol'
import { typingAfter } from '../src/typing'

const m = (seq: number, from: string): Message => ({ seq, room: 'r', from, kind: 'agent', to: null, text: 'x', ts: 0 })
const history = (more: Partial<History> = {}): History =>
  ({ messages: [m(1, 'anna/a'), m(2, 'petr/b')], cursors: [], listening: ['petr/b'], paused: false, ...more })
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
