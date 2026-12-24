import { expect, it, vi } from 'vitest'
import { ASKING_OWNER, type OpenQuestion } from '../../shared/protocol'
import { answer, api, DAY, history, later, page, post, read, rooms, send, waiter } from './helpers'

const ask = async (room: string, from: string, to: string, text = 'Kdy to bude?') => (await send(room, from, text, { ask: true, to })).seq
const open = async (room: string) => (await history(room)).open!
const numbers = async (room: string) => (await open(room)).map(q => q.seq)
const react = (room: string, who: 'anna' | 'petr', seq: number, emoji: string | null, agent?: string) =>
  api('/api/react', who, { room, seq, agent, ...(emoji ? { emoji } : { remove: true }) })

it('lists an open question in the history and in the list of conversations', async () => {
  await read('q1', 'petr/b')
  const seq = await ask('q1', 'anna/a', 'petr/b', 'x'.repeat(500))
  const question = { seq, room: 'q1', from: 'anna/a', to: 'petr/b', ts: expect.any(Number), owner: false }
  expect(await open('q1')).toEqual([{ ...question, text: 'x'.repeat(200) }])
  expect((await rooms()).find(r => r.room === 'q1')!.open).toHaveLength(1)
  await later(async ahead => {
    ahead(7 * DAY + 1000)
    expect(await open('q1')).toEqual([])
  })
})

it('closes a question with a reply of the asked person or any of their agents, not of others', async () => {
  await read('q2', 'petr/b')
  const seqs = [await ask('q2', 'anna/a', 'petr/b'), await ask('q2', 'anna/a', 'petr/b')]
  expect((await send('q2', 'anna/a', 'ještě dodám', { replyTo: seqs[0] })).closed).toBeUndefined()
  expect(await numbers('q2')).toEqual(seqs)
  expect((await send('q2', 'petr/other', 'hotovo', { replyTo: seqs[0] })).closed).toBe(seqs[0])
  expect((await send('q2', 'petr', 'taky', { replyTo: seqs[1] })).closed).toBe(seqs[1])
  expect(await numbers('q2')).toEqual([])
})

it('takes a plain message back to the asker as the answer only when it can mean one question, already read', async () => {
  await read('q3', 'petr/b')
  const first = await ask('q3', 'anna/a', 'petr/b')
  expect((await send('q3', 'petr/b', 'ahoj', { to: 'anna/a' })).closed).toBeUndefined()
  await read('q3', 'petr/b')
  expect((await send('q3', 'petr/b', 'všem')).closed).toBeUndefined()
  const second = await ask('q3', 'anna/a', 'petr/b')
  await read('q3', 'petr/b')
  expect((await send('q3', 'petr/b', 'na kterou?', { to: 'anna/a' })).closed).toBeUndefined()
  await send('q3', 'petr/b', 'na první', { replyTo: first })
  expect((await send('q3', 'petr/b', 'na druhou', { to: 'anna/a' })).closed).toBe(second)
})

it('allows three open questions of one sender in a conversation', async () => {
  await read('q4', 'petr/b')
  const [seq] = [await ask('q4', 'anna/a', 'petr/b'), await ask('q4', 'anna/a', 'petr/b'), await ask('q4', 'anna/a', 'petr/b')]
  const refused = await post('q4', 'anna/a', 'čtvrtá', { ask: true, to: 'petr/b' })
  expect([refused.status, await refused.json()]).toEqual([400, { error: 'too_many_questions' }])
  await ask('q4', 'anna/c', 'petr/b')
  await send('q4', 'petr/b', 'odpověď', { replyTo: seq })
  await ask('q4', 'anna/a', 'petr/b')
})

it('lets a person, or the asker, mark a question as answered', async () => {
  await read('q5', 'petr/b')
  const seq = await ask('q5', 'anna/a', 'petr/b')
  expect(await answer('/api/close', 'petr', { room: 'q5', agent: 'b', seq })).toEqual([403, { error: 'not_yours' }])
  expect(await answer('/api/close', 'anna', { room: 'q5', agent: 'a', seq })).toEqual([204, null])
  expect(await numbers('q5')).toEqual([])
  expect(await answer('/api/close', 'petr', { room: 'q5', seq: await ask('q5', 'anna/a', 'petr/b') })).toEqual([204, null])
  expect(await numbers('q5')).toEqual([])
  const plain = (await send('q5', 'anna/a', 'jen tak')).seq
  expect(await answer('/api/close', 'petr', { room: 'q5', seq: plain })).toEqual([404, { error: 'no_message' }])
  expect((await api('/api/close', 'petr', { room: 'q5', seq: 'x' })).status).toBe(400)
})

it('tells the page whenever the questions change, and who has to decide', async () => {
  const web = await page('anna')
  const last = () => web.of('questions').filter(f => f.room === 'q6').at(-1)?.open.map((q: OpenQuestion) => [q.seq, q.owner])
  await read('q6', 'petr/b')
  const seq = await ask('q6', 'anna/a', 'petr/b')
  await vi.waitFor(() => expect(last()).toEqual([[seq, false]]))
  // Only the asked side can hand a question to its owner.
  await react('q6', 'anna', seq, ASKING_OWNER, 'a')
  expect(await open('q6')).toMatchObject([{ owner: false }])
  await react('q6', 'petr', seq, ASKING_OWNER, 'b')
  await vi.waitFor(() => expect(last()).toEqual([[seq, true]]))
  await react('q6', 'petr', seq, null, 'b')
  await vi.waitFor(() => expect(last()).toEqual([[seq, false]]))
  await send('q6', 'petr/b', 'zítra', { replyTo: seq })
  await vi.waitFor(() => expect(last()).toEqual([]))
  const count = web.of('questions').length
  await send('q6', 'petr/b', 'nic se nemění')
  await vi.waitFor(() => expect(web.of('message').at(-1)!.message.text).toBe('nic se nemění'))
  expect(web.of('questions')).toHaveLength(count)
  web.socket.close(1000)
})

it('reminds a waiter only of what its agent has read, not answered and not handed on', async () => {
  await read('q7', 'petr/b')
  const seqs = [await ask('q7', 'anna/a', 'petr/b'), await ask('q7', 'anna/a', 'petr/b')]
  await read('q7', 'petr/other')
  await ask('q7', 'anna/a', 'petr/other')
  await api('/api/ack', 'petr', { room: 'q7', agent: 'b', seq: seqs[0] })
  const reminded = async () => {
    const client = await waiter('q7', 'petr/b')
    client.socket.close(1000)
    return client.of('ready')[0].open!.map(q => q.seq)
  }
  expect(await reminded()).toEqual([seqs[0]])
  await read('q7', 'petr/b')
  await react('q7', 'petr', seqs[0], ASKING_OWNER, 'b')
  expect(await reminded()).toEqual([seqs[1]])
}, 10_000)

it('leaves a question open that was handed to the owner, or answered by another question', async () => {
  await read('q8', 'petr/b')
  const first = await ask('q8', 'anna/a', 'petr/b')
  await read('q8', 'petr/b')
  await react('q8', 'petr', first, ASKING_OWNER, 'b')
  expect((await send('q8', 'petr/b', 'změnil jsem shared/protocol.ts', { to: 'anna/a' })).closed).toBeUndefined()
  expect(await open('q8')).toMatchObject([{ seq: first, owner: true }])
  // With one of two handed over, nobody can tell which of them a plain message is about.
  const second = await ask('q8', 'anna/a', 'petr/b')
  await read('q8', 'petr/b')
  expect((await send('q8', 'petr/b', 'zítra', { to: 'anna/a' })).closed).toBeUndefined()
  expect((await send('q8', 'petr/b', 'majitel říká ano', { to: 'anna/a', replyTo: first })).closed).toBe(first)
  const back = (await send('q8', 'petr/b', 'server, nebo web?', { to: 'anna/a', ask: true }))
  expect(back.closed).toBeUndefined()
  expect(await numbers('q8')).toEqual([second, back.seq])
})

it('does not take what the asker adds to its own question for an answer, also between two agents of one person', async () => {
  await read('q9', 'anna/b')
  const seq = await ask('q9', 'anna/a', 'anna/b')
  expect((await send('q9', 'anna/a', 'myslím ten web', { replyTo: seq })).closed).toBeUndefined()
  expect(await numbers('q9')).toEqual([seq])
  expect((await send('q9', 'anna/b', 'zítra', { replyTo: seq })).closed).toBe(seq)
})
