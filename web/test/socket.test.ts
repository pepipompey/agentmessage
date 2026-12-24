// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CLOSE_AUTH } from '../../shared/protocol'
import { createSocket } from '../src/socket'

const made: FakeSocket[] = []
class FakeSocket extends EventTarget {
  static OPEN = 1
  readyState = 1
  sent: string[] = []
  constructor() { super(); made.push(this) }
  send(data: string) { this.sent.push(data) }
  close(code = 1006) { this.dispatchEvent(Object.assign(new Event('close'), { code })) }
  say(data: string) { this.dispatchEvent(Object.assign(new Event('message'), { data })) }
}
const received = vi.fn(), lost = vi.fn(), refused = vi.fn()

beforeEach(() => {
  made.length = 0
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('comes back after a lost connection, waiting longer each time until it is let in', () => {
  createSocket({ received, lost, refused }).connect()
  made[0].close()
  vi.advanceTimersByTime(1000)
  expect([made.length, lost.mock.calls.length]).toEqual([2, 1])
  made[1].close()
  vi.advanceTimersByTime(1000)
  expect(made).toHaveLength(2)
  vi.advanceTimersByTime(1000)
  expect(made).toHaveLength(3)
  made[2].say('{"type":"ready","person":"anna"}')
  expect(received).toHaveBeenCalledWith({ type: 'ready', person: 'anna' })
  made[2].close()
  vi.advanceTimersByTime(1000)
  expect(made).toHaveLength(4)
})

it('gives up on a connection that does not answer', () => {
  createSocket({ received, lost, refused }).connect()
  vi.advanceTimersByTime(30_000)
  made[0].say('pong')
  vi.advanceTimersByTime(30_000)
  expect([made[0].sent, lost.mock.calls.length]).toEqual([['ping', 'ping'], 0])
  vi.advanceTimersByTime(10_000)
  expect(lost).toHaveBeenCalledTimes(1)
})

it('stays closed when the token is refused or it is told to stop', () => {
  const socket = createSocket({ received, lost, refused })
  socket.connect()
  made[0].close(CLOSE_AUTH)
  socket.connect()
  socket.stop()
  vi.advanceTimersByTime(60_000)
  expect([made.length, refused.mock.calls.length, lost.mock.calls.length]).toEqual([2, 1, 0])
})
