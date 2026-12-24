import { expect, it, vi } from 'vitest'
import type { Trash } from '../../shared/protocol'
import { answer, api, DAY, history, HOUR, inHub, later, member, page, post, read, report, rooms, runInHub, send, waiter } from './helpers'

const trash = async () => (await api('/api/trash', 'anna')).json<Trash[]>()
const deleted = async (room: string) => (await trash()).find(t => t.room === room)!
const names = async () => (await rooms()).map(r => r.room)
const work = (room: string, open: string[]) => ({ room, agent: 'b', repo: '0123456789abcdef', open })
/** How many rows each table still has for a conversation, whatever name it goes under. */
const left = (room: string) => inHub(sql => Object.fromEntries(['messages', 'reactions', 'cursors', 'rooms', 'agents', 'work', 'pins']
  .map(table => [table, sql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE room = ? OR room LIKE ?`, room, `${room}#%`).one().n])))

async function fill(room: string) {
  await read(room, 'petr/b')
  const { seq } = await send(room, 'anna/a', 'otázka?', { ask: true, to: 'petr/b' })
  await api('/api/react', 'petr', { room, seq, emoji: '👍' })
  await api('/api/pin', 'petr', { room, seq })
  await api('/api/work', 'petr', work(room, ['src/a.ts']))
  return seq
}

it('puts a deleted conversation aside with everything in it, and brings it back', async () => {
  const seq = await fill('t1')
  const before = await history('t1')
  const [web, old] = [await page('anna'), await page('anna', null)]
  expect((await api('/api/delete', 'petr', { room: 't1' })).status).toBe(204)
  expect(await history('t1')).toMatchObject({ messages: [], reactions: [], cursors: [], members: [], open: [], pins: [] })
  // Neither under its name nor under the one it is kept under.
  await send('t1b', 'anna', 'jiná')
  expect((await names()).filter(name => name.startsWith('t1'))).toEqual(['t1b'])
  expect((await rooms()).map(r => r.lastText)).not.toContain('otázka?')
  expect(await answer('/api/work?room=t1', 'anna')).toEqual([200, { files: [] }])
  // This tells every conversation petr has an agent in, but not a deleted one.
  await api('/api/quiet', 'petr', { until: Date.now() + DAY })
  await api('/api/quiet', 'petr', { until: null })
  const entry = await deleted('t1')
  expect(entry).toEqual({ id: expect.any(String), room: 't1', by: 'petr', at: expect.any(Number), messages: 1 })
  // The name it is kept under is one no request can carry.
  expect((await api(`/api/messages?room=${encodeURIComponent(`t1#${entry.id}`)}`, 'anna')).status).toBe(400)

  expect(await answer('/api/restore', 'anna', { id: entry.id })).toEqual([204, null])
  expect(await history('t1')).toEqual(before)
  expect(before.open!.map(q => q.seq)).toEqual([seq])
  expect((await names())).toContain('t1')
  expect(await deleted('t1')).toBeUndefined()
  expect(await answer('/api/restore', 'anna', { id: entry.id })).toEqual([404, { error: 'not_found' }])
  await vi.waitFor(() => expect(web.of('restored')).toEqual([{ type: 'restored', room: 't1' }]))
  expect(web.of('deleted')).toEqual([{ type: 'deleted', room: 't1' }])
  expect(web.of('questions').map(f => f.open.length)).toEqual([0, 1])
  await vi.waitFor(() => expect(old.of('deleted')).toHaveLength(1))
  expect(old.of('restored' as never)).toEqual([])
  expect(JSON.stringify([web.frames, old.frames])).not.toContain('t1#')
  web.socket.close(1000)
  old.socket.close(1000)
})

it('merges a restored conversation with one that started under its name since', async () => {
  await read('t2', 'petr/b')
  for (let i = 0; i < 3; i++) await send('t2', 'anna/a', `staré ${i}`, { id: `s${i}` })
  await read('t2', 'petr/b')
  await read('t2', 'petr/c')
  await report('t2', 'petr/b', 'working')
  const positions = (await history('t2')).cursors
  await api('/api/delete', 'anna', { room: 't2' })
  await send('t2', 'anna/a', 'nové', { id: 's0' })
  await read('t2', 'petr/b')
  await api('/api/read', 'petr', { room: 't2', agent: 'c' })
  await report('t2', 'petr/b', 'approval')
  await api('/api/restore', 'anna', { id: (await deleted('t2')).id })
  const { messages, cursors, members } = await history('t2')
  expect(messages.map(m => m.text)).toEqual(['staré 0', 'staré 1', 'staré 2', 'nové'])
  expect(Object.fromEntries(cursors.map(c => [c.agent, c.seq]))).toEqual({ 'petr/b': messages[3].seq, 'petr/c': positions.find(c => c.agent === 'petr/c')!.seq })
  expect(members.map(m => m.agent)).toEqual(['anna/a', 'petr/b'])
  expect((await member('t2', 'petr/b'))!.status).toBe('approval')
})

it('does not bring back files that an agent has since said it no longer has open', async () => {
  await send('t3', 'anna/a', 'x')
  await api('/api/work', 'petr', work('t3', ['old.ts']))
  await api('/api/delete', 'anna', { room: 't3' })
  await send('t3', 'anna/a', 'y')
  await api('/api/work', 'petr', work('t3', []))
  await api('/api/restore', 'anna', { id: (await deleted('t3')).id })
  expect(await answer('/api/work?room=t3', 'anna')).toEqual([200, { files: [] }])
})

it('keeps two deleted conversations of one name apart', async () => {
  await send('t4', 'anna', 'první')
  await api('/api/delete', 'anna', { room: 't4' })
  await send('t4', 'anna', 'druhá')
  await api('/api/delete', 'anna', { room: 't4' })
  const both = (await trash()).filter(t => t.room === 't4')
  expect(both).toHaveLength(2)
  await api('/api/restore', 'anna', { id: both[0].id })
  // The one deleted last is first in the list.
  expect((await history('t4')).messages.map(m => m.text)).toEqual(['druhá'])
  await api('/api/restore', 'anna', { id: both[1].id })
  expect((await history('t4')).messages.map(m => m.text)).toEqual(['první', 'druhá'])
})

it('removes one for good on request', async () => {
  await fill('t5')
  await api('/api/delete', 'anna', { room: 't5' })
  const { id } = await deleted('t5')
  expect(await answer('/api/delete', 'petr', { id })).toEqual([204, null])
  expect(await deleted('t5')).toBeUndefined()
  expect(new Set(Object.values(await left('t5')))).toEqual(new Set([0]))
  expect(await answer('/api/delete', 'petr', { id })).toEqual([404, { error: 'not_found' }])
  for (const body of [{ id: 5 }, { id: '' }, {}]) expect((await api('/api/delete', 'petr', body)).status).toBe(400)
  expect((await api('/api/restore', 'petr', {})).status).toBe(400)
})

it('removes what has been deleted for seven days when somebody writes, without a retention', async () => {
  await fill('t6')
  await api('/api/delete', 'anna', { room: 't6' })
  await later(async ahead => {
    ahead(6 * DAY)
    await send('t6b', 'anna', 'x')
    expect(await deleted('t6')).toBeDefined()
    ahead(7 * DAY + 1000)
    expect((await post('t6b', 'anna', 'y')).status).toBe(200)
    expect(await deleted('t6')).toBeUndefined()
  })
  expect(new Set(Object.values(await left('t6')))).toEqual(new Set([0]))
})

it('notes nothing about a conversation that had no messages', async () => {
  await report('t7', 'petr/b', 'online')
  await api('/api/delete', 'anna', { room: 't7' })
  expect(await deleted('t7')).toBeUndefined()
  expect((await history('t7')).members).toEqual([])
})

it('keeps an agent that listens in a deleted conversation connected to it', async () => {
  const client = await waiter('t8', 'petr/b')
  await send('t8', 'anna/a', 'x')
  await api('/api/delete', 'anna', { room: 't8' })
  expect((await send('t8', 'anna/a', 'znovu')).listening).toEqual(['petr/b'])
  await vi.waitFor(() => expect(client.of('message').map(f => f.message.text)).toEqual(['x', 'znovu']))
  client.socket.close(1000)
})

it('still counts who listens in a deleted conversation among its members', async () => {
  const [client, web] = [await waiter('t9', 'petr/b'), await page('anna')]
  await report('t9', 'petr/b', 'approval', { kind: 'codex', v: 2 })
  await api('/api/work', 'petr', work('t9', ['a.ts']))
  await send('t9', 'anna/a', 'x')
  await api('/api/delete', 'anna', { room: 't9' })
  const { members } = await history('t9')
  expect(members).toMatchObject([{ agent: 'petr/b', kind: 'codex', status: 'approval' }])
  expect([members[0].old, members[0].unpushed]).toEqual([undefined, undefined])
  await vi.waitFor(() => expect(web.of('members').filter(f => f.room === 't9').at(-1)!.members).toEqual(members))
  // Also in the moment when its waiter has just left to wake it.
  client.socket.close(1000)
  await vi.waitFor(async () => expect((await history('t9')).listening).toEqual([]))
  expect((await send('t9', 'anna/a', 'znovu', { to: 'petr' })).to).toMatchObject([{ agent: 'petr/b', status: 'approval' }])
  // The same when there was no message yet, so that nothing was kept.
  const early = await waiter('t9b', 'petr/b')
  await api('/api/delete', 'anna', { room: 't9b' })
  expect((await history('t9b')).members).toMatchObject([{ agent: 'petr/b', status: 'online' }])
  early.socket.close(1000)
})

it('leaves unread what was unread when the conversation was deleted, although its name was used again', async () => {
  await read('u1', 'petr/b')
  const { seq } = await send('u1', 'petr/b', 'moje')
  await send('u1', 'anna/a', 'přečtená')
  await read('u1', 'petr/b')
  await send('u1', 'anna/a', 'nepřečtená')
  await api('/api/react', 'anna', { room: 'u1', seq, emoji: '👍' })
  await api('/api/delete', 'anna', { room: 'u1' })
  await send('u1', 'anna/a', 'nová')
  const mine = (await send('u1', 'petr/b', 'taky moje')).seq
  await api('/api/react', 'anna', { room: 'u1', seq: mine, emoji: '👍' })
  const [{ id }] = (await read('u1', 'petr/b')).reactions
  await api('/api/ack', 'petr', { room: 'u1', agent: 'b', seq: 0, reactions: id })
  await api('/api/restore', 'anna', { id: (await deleted('u1')).id })
  const page = await read('u1', 'petr/b')
  // Better one twice than one never.
  expect(page.messages.map(m => m.text)).toEqual(['nepřečtená', 'nová'])
  expect(page.reactions.map(r => r.seq)).toEqual([seq, mine])
})

it('takes the further position of an agent that has read both conversations', async () => {
  await read('u2', 'petr/b')
  await send('u2', 'petr/b', 'moje')
  const { seq } = await send('u2', 'petr/b', 'moje')
  await api('/api/react', 'anna', { room: 'u2', seq, emoji: '👍' })
  const [{ id }] = (await read('u2', 'petr/b')).reactions
  await api('/api/ack', 'petr', { room: 'u2', agent: 'b', seq: 0, reactions: id })
  await api('/api/delete', 'anna', { room: 'u2' })
  await send('u2', 'anna/a', 'nová')
  await read('u2', 'petr/b')
  await inHub(sql => sql.exec("UPDATE cursors SET reacted = 0 WHERE room = 'u2'"))
  await api('/api/restore', 'anna', { id: (await deleted('u2')).id })
  expect(await read('u2', 'petr/b')).toEqual({ messages: [], remaining: 0, reactions: [] })
})

it('gives an agent that came while a conversation was deleted no more of it than any new one', async () => {
  const many = (room: string, count: number) => inHub(sql => {
    for (let i = 0; i < count; i++) sql.exec("INSERT INTO messages (room, sender, kind, text, ts) VALUES (?, 'anna/a', 'agent', ?, ?)", room, `${i}`, Date.now() - HOUR)
    sql.exec('INSERT OR REPLACE INTO rooms VALUES (?, 0)', room)
  })
  const start = async (room: string, before: () => Promise<unknown>, since: () => Promise<unknown>) => {
    await many(room, 100)
    await before()
    await api('/api/delete', 'anna', { room })
    await read(room, 'petr/new')
    await since()
    await api('/api/restore', 'anna', { id: (await deleted(room)).id })
    const { messages, remaining } = await read(room, 'petr/new')
    return [messages[0]?.text, messages.length + remaining]
  }
  const nothing = async () => {}
  expect(await start('v1', nothing, nothing)).toEqual(['80', 20])
  expect(await start('v2', nothing, () => send('v2', 'anna/a', 'nová'))).toEqual(['81', 20])
  // All that came after it did is its own to read, and so is what was left for it before.
  expect(await start('v3', nothing, () => many('v3', 30))).toEqual(['0', 30])
  expect(await start('v4', async () => { await send('v4', 'anna/a', 'pro tebe', { to: 'petr/new' }); await many('v4', 30) }, nothing)).toEqual(['pro tebe', 31])
  expect(await start('v5', nothing, async () => { await send('v5', 'anna/a', 'nová'); await read('v5', 'petr/new') })).toEqual([undefined, 0])
  // It has not read what was there before it came.
  const { cursors, messages } = await history('v5')
  expect(cursors.find(c => c.agent === 'petr/new')).toEqual({ agent: 'petr/new', initial: messages.at(-2)!.seq, seq: messages.at(-1)!.seq })
})

it('gives an agent back what it had told before the conversation was deleted', async () => {
  await send('w1', 'anna/a', 'x')
  await report('w1', 'petr/b', 'online', { kind: 'codex', v: 2 })
  await api('/api/work', 'petr', { ...work('w1', ['a.ts']), branch: 'main' })
  await api('/api/delete', 'anna', { room: 'w1' })
  await send('w1', 'petr/b', 'mezitím')
  await api('/api/restore', 'anna', { id: (await deleted('w1')).id })
  expect(await member('w1', 'petr/b')).toMatchObject({ kind: 'codex', branch: 'main', unpushed: 1 })
  // What it said since is newer.
  await api('/api/delete', 'anna', { room: 'w1' })
  await report('w1', 'petr/b', 'online', { kind: 'antigravity', v: 1 })
  await api('/api/work', 'petr', work('w1', []))
  await api('/api/restore', 'anna', { id: (await deleted('w1')).id })
  const now = (await member('w1', 'petr/b'))!
  expect([now.kind, now.old, now.branch, now.unpushed]).toEqual(['antigravity', true, undefined, undefined])
})

it('forgets by age also in deleted conversations, but not what is pinned nor who was here lately', async () => {
  const keep = (days: string | undefined) => runInHub(instance => { (instance as unknown as { env: { RETENTION_DAYS?: string } }).env.RETENTION_DAYS = days })
  await keep('2')
  try {
    await later(async ahead => {
      // Later than any other test here has been, so that the hourly look is due.
      ahead(20 * DAY)
      await send('x1', 'anna', 'stará')
      await api('/api/delete', 'anna', { room: 'x1' })
      await api('/api/pin', 'anna', { room: 'x2', seq: (await send('x2', 'anna', 'připnutá')).seq })
      await api('/api/delete', 'anna', { room: 'x2' })
      await send('x3', 'anna', 'stará')
      await inHub(sql => sql.exec("INSERT INTO work (room, agent, repo, path, state, at) VALUES ('x4', 'petr/b', 'r', 'a', 'pushed', 0), ('x5', 'petr/b', 'r', 'long ago', 'pushed', 0)"))
      ahead(23 * DAY)
      const client = await waiter('x5', 'petr/b')
      await api('/api/work', 'petr', work('x5', ['a.ts']))
      // This one sets it off, before it is stored itself.
      expect((await send('x5', 'anna/a', 'první', { to: 'petr' })).to).toMatchObject([{ agent: 'petr/b', status: 'online' }])
      expect(await inHub(sql => sql.exec("SELECT path FROM work WHERE room = 'x5'").toArray())).toEqual([{ path: 'a.ts' }])
      expect((await trash()).filter(t => /^x/.test(t.room)).map(t => [t.room, t.messages])).toEqual([['x2', 0]])
      expect((await names()).filter(name => /^x/.test(name))).toEqual(['x5'])
      for (const room of ['x1', 'x3', 'x4']) expect(new Set(Object.values(await left(room))), room).toEqual(new Set([0]))
      await api('/api/restore', 'anna', { id: (await deleted('x2')).id })
      expect((await rooms()).find(r => r.room === 'x2')!.lastText).toBe('připnutá')
      client.socket.close(1000)
    })
  } finally {
    await keep(undefined)
  }
})
