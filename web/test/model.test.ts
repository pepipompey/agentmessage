import { expect, it } from 'vitest'
import type { Message } from '../../shared/protocol'
import { isMine, isRead, matches, oneLine } from '../src/model'

const m = (more: Partial<Message> = {}): Message =>
  ({ seq: 1, room: 'r', from: 'anna/a', kind: 'agent', to: null, text: 'x', ts: 0, ...more })

it('counts my agents and me as mine, not a similar name', () => {
  expect(isMine(m({ from: 'anna/eshop' }), 'anna')).toBe(true)
  expect(isMine(m({ from: 'anna', kind: 'human' }), 'anna')).toBe(true)
  expect(isMine(m({ from: 'annabela/eshop' }), 'anna')).toBe(false)
})

it('is read once someone it was meant for read past it', () => {
  expect(isRead(m({ seq: 5 }), [{ agent: 'petr/b', initial: 0, seq: 5 }])).toBe(true)
  expect(isRead(m({ seq: 5 }), [{ agent: 'petr/b', initial: 0, seq: 4 }])).toBe(false)
  expect(isRead(m({ seq: 5 }), [{ agent: 'anna/a', initial: 0, seq: 9 }])).toBe(false)
  expect(isRead(m({ seq: 5, to: 'petr/c' }), [{ agent: 'petr/b', initial: 0, seq: 9 }])).toBe(false)
  // An agent that joined later never saw it.
  expect(isRead(m({ seq: 5 }), [{ agent: 'petr/b', initial: 7, seq: 9 }])).toBe(false)
})

it('does not count my own second agent as the reader of what my agent told everyone', () => {
  const mineElsewhere = [{ agent: 'anna/other', initial: 0, seq: 9 }]
  expect(isRead(m({ seq: 5 }), mineElsewhere)).toBe(false)
  expect(isRead(m({ seq: 5, from: 'anna', kind: 'human' }), mineElsewhere)).toBe(true)
  expect(isRead(m({ seq: 5, to: 'anna/other' }), mineElsewhere)).toBe(true)
})

it('finds a conversation by any part of its name or last message, with or without accents', () => {
  expect(matches('clan', 'blog', 'Články se načítají')).toBe(true)
  expect(matches(' ESH ', 'eshop', '')).toBe(true)
  expect(matches('', 'eshop', '')).toBe(true)
  expect(matches('web', 'eshop', 'ahoj')).toBe(false)
})

it('shows code in a one-line preview without its marks', () => {
  expect(oneLine('Pole `currency`:\n```ts\ntype A = 1\n```\njeden ` zůstane')).toBe('Pole currency: type A = 1 jeden ` zůstane')
})
