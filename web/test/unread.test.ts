// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import type { Message } from '../../shared/protocol'
import { markSeen, news, seenIn } from '../src/unread'

beforeEach(() => localStorage.clear())
const m = (seq: number, from: string): Message => ({ seq, room: 'r', from, kind: 'agent', to: null, text: 'x', ts: 0 })

it('remembers how far each conversation was read, and never goes back', () => {
  expect(seenIn('r')).toBe(0)
  expect([markSeen('r', 5), markSeen('r', 5), markSeen('r', 3), markSeen('s', 1)]).toEqual([true, false, false, true])
  expect([seenIn('r'), seenIn('s')]).toEqual([5, 1])
})

it('counts as new what others wrote after that, my own agents too', () => {
  const messages = [m(1, 'petr/a'), m(2, 'petr/a'), m(3, 'anna'), m(4, 'anna/web')]
  expect(news(messages, 1, 'anna').map(x => x.seq)).toEqual([2, 4])
  expect(news(messages, 4, 'anna')).toEqual([])
})
