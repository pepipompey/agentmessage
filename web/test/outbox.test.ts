// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import type { Message, PostBody, PostResult } from '../../shared/protocol'
import { createOutbox } from '../src/outbox'

beforeEach(() => sessionStorage.clear())

/** An outbox whose server answers only when the test says so. */
function setup() {
  const calls: { body: PostBody; ok: (seq: number) => void; fail: (error?: object) => void }[] = []
  const post = vi.fn((body: PostBody) => new Promise<PostResult>((resolve, reject) =>
    calls.push({ body, ok: seq => resolve({ seq, listening: [] }), fail: (error = {}) => reject(Object.assign(new Error('x'), error)) })))
  const changed = vi.fn(), delivered = vi.fn()
  const newest = vi.fn(() => 0)
  return { calls, changed, delivered, newest, outbox: createOutbox({ me: () => 'anna', newest, post, changed, delivered }) }
}
const settle = () => new Promise(resolve => setTimeout(resolve))
const said = (seq: number, text: string, more: Partial<Message> = {}): Message => ({ seq, room: 'r', from: 'anna', kind: 'human', to: null, text, ts: 0, ...more })

it('shows a message as waiting until the server has it', async () => {
  const { outbox, calls, changed, delivered } = setup()
  outbox.send({ room: 'r', text: 'ahoj', to: 'petr/web', replyTo: 3 })
  const [waiting] = outbox.list('r')
  expect(waiting).toMatchObject({ room: 'r', text: 'ahoj', to: 'petr/web', replyTo: 3 })
  expect([waiting.failed, outbox.list('jiná')]).toEqual([undefined, []])
  expect(changed).toHaveBeenLastCalledWith('r')
  await settle()
  expect(calls[0].body).toEqual({ room: 'r', text: 'ahoj', to: 'petr/web', replyTo: 3, id: waiting.id })
  calls[0].ok(7)
  await settle()
  expect(outbox.list('r')).toEqual([])
  expect(delivered).toHaveBeenCalledWith(waiting, 7)
})

it('keeps a message that was not delivered, and tries again under the same id', async () => {
  const { outbox, calls, delivered } = setup()
  outbox.send({ room: 'r', text: 'ahoj' })
  await settle()
  calls[0].fail()
  await settle()
  const [failed] = outbox.list('r')
  expect([failed.failed, failed.reason, delivered.mock.calls.length]).toEqual([true, undefined, 0])
  outbox.retry(failed.id)
  expect(outbox.list('r')[0].failed).toBeUndefined()
  await settle()
  expect(calls[1].body.id).toBe(calls[0].body.id)
  // A second click while it is on its way sends nothing more.
  outbox.retry(failed.id)
  await settle()
  expect(calls).toHaveLength(2)
  calls[1].ok(8)
  await settle()
  expect(outbox.list('r')).toEqual([])
})

it('says why, where trying again at once would not help', async () => {
  const reasons = [[{ status: 413 }, 'tooLong'], [{ status: 429 }, 'tooMany'], [{ status: 400, code: 'unknown_recipient' }, 'unknownRecipient'], [{ status: 400, code: 'bad_reply' }, 'gone'], [{ status: 500 }, undefined]] as const
  for (const [error, reason] of reasons) {
    const { outbox, calls } = setup()
    outbox.send({ room: 'r', text: 'ahoj' })
    await settle()
    calls[0].fail(error)
    await settle()
    expect(outbox.list('r').at(-1)!.reason).toBe(reason)
    outbox.clear()
  }
})

it('sends one after another, so that they arrive in the order they were written', async () => {
  const { outbox, calls } = setup()
  outbox.send({ room: 'r', text: 'první' })
  outbox.send({ room: 'r', text: 'druhá' })
  await settle()
  expect(calls.map(c => c.body.text)).toEqual(['první'])
  calls[0].fail()
  await settle()
  expect(calls.map(c => c.body.text)).toEqual(['první', 'druhá'])
})

it('recognises its message when the server announces it before it answers', async () => {
  const { outbox, calls, delivered } = setup()
  outbox.send({ room: 'r', text: 'ok' })
  const [{ id }] = outbox.list('r')
  await settle()
  expect(outbox.claim(said(4, 'něco jiného'))).toBeUndefined()
  expect(outbox.claim(said(4, 'ok', { room: 'jiná' }))).toBeUndefined()
  expect(outbox.claim(said(4, 'ok', { to: 'petr/web' }))).toBeUndefined()
  expect(outbox.claim(said(5, 'ok'))).toBe(id)
  expect(outbox.list('r')).toEqual([])
  calls[0].ok(5)
  await settle()
  expect(delivered).not.toHaveBeenCalled()
})

it('goes by the id where the server sends it back, whatever the text', async () => {
  const { outbox } = setup()
  outbox.send({ room: 'r', text: 'ok' })
  outbox.send({ room: 'r', text: 'ok' })
  const [first, second] = outbox.list('r')
  // Written in another window of mine.
  expect(outbox.claim(said(4, 'ok'), 'other')).toBeUndefined()
  expect(outbox.claim(said(5, 'ok'), second.id)).toBe(second.id)
  expect(outbox.list('r')).toEqual([first])
})

it('leaves mine alone when somebody else says the same, or when the server had a reason to refuse it', async () => {
  const { outbox, calls } = setup()
  outbox.send({ room: 'r', text: 'ano' })
  for (const from of ['petr', 'petr/web', 'anna/web', 'annabela']) expect(outbox.claim(said(4, 'ano', { from }))).toBeUndefined()
  await settle()
  calls[0].fail({ status: 429 })
  await settle()
  expect(outbox.claim(said(5, 'ano'))).toBeUndefined()
  expect(outbox.list('r')).toHaveLength(1)
})

it('finds in a loaded conversation only what is newer than the first try to send it', async () => {
  const { outbox, calls, newest } = setup()
  outbox.send({ room: 'r', text: 'ok' })
  await settle()
  calls[0].fail()
  await settle()
  // Nothing was known then, so any message could be an old one.
  expect(outbox.claimLoaded(said(3, 'ok'))).toBeUndefined()
  outbox.discard(outbox.list('r')[0].id)
  newest.mockReturnValue(7)
  outbox.send({ room: 'r', text: 'ok' })
  await settle()
  calls[1].fail()
  await settle()
  const [{ id }] = outbox.list('r')
  newest.mockReturnValue(9)
  outbox.retry(id)
  await settle()
  calls[2].fail()
  await settle()
  const after = setup()
  expect([after.outbox.claimLoaded(said(7, 'ok')), after.outbox.claimLoaded(said(8, 'ok', { from: 'petr' })), after.outbox.claimLoaded(said(8, 'ok'))]).toEqual([undefined, undefined, id])
  expect(after.outbox.list('r')).toEqual([])
})

it('does not take the announcement of one message for the next one that says the same', async () => {
  const { outbox, calls } = setup()
  outbox.send({ room: 'r', text: 'ok' })
  outbox.send({ room: 'r', text: 'ok' })
  await settle()
  calls[0].ok(5)
  await settle()
  expect(outbox.claim(said(5, 'ok'))).toBeUndefined()
  expect(outbox.list('r')).toHaveLength(1)
})

it('prefers the one on its way to one that failed before', async () => {
  const { outbox, calls } = setup()
  outbox.send({ room: 'r', text: 'ok' })
  await settle()
  calls[0].fail()
  await settle()
  outbox.send({ room: 'r', text: 'ok' })
  const [failed, going] = outbox.list('r')
  expect(outbox.claim(said(5, 'ok'))).toBe(going.id)
  expect(outbox.list('r')).toEqual([failed])
})

it('survives a reload: what was on its way is offered again, not sent on its own', async () => {
  const before = setup()
  before.outbox.send({ room: 'r', text: 'ahoj' })
  const [{ id }] = before.outbox.list('r')
  const after = setup()
  expect(after.outbox.list('r')).toMatchObject([{ id, text: 'ahoj', failed: true }])
  await settle()
  expect(after.calls).toHaveLength(0)
  after.outbox.discard(id)
  expect(setup().outbox.list('r')).toEqual([])
})
