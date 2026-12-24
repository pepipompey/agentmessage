// The new code on data and clients of the deployed 0.1.0.
import { evictDurableObject } from 'cloudflare:test'
import { expect, it, vi } from 'vitest'
import type { ReadResult, ServerFrame } from '../../shared/protocol'
import { answer, api, connect, history, hub, inHub, member, page, rooms, send, waiter } from './helpers'

// Word for word what the constructor of 0.1.0 runs.
const DEPLOYED = `
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, sender TEXT NOT NULL,
        kind TEXT NOT NULL, recipient TEXT, text TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_room ON messages (room, seq);
      CREATE TABLE IF NOT EXISTS cursors (
        room TEXT NOT NULL, agent TEXT NOT NULL, initial INTEGER NOT NULL, seq INTEGER NOT NULL,
        PRIMARY KEY (room, agent));
      CREATE TABLE IF NOT EXISTS rooms (room TEXT PRIMARY KEY, streak INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS reactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, seq INTEGER NOT NULL, sender TEXT NOT NULL,
        emoji TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE (room, seq, sender));
      CREATE TABLE IF NOT EXISTS agents (
        room TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
        at INTEGER NOT NULL, reported INTEGER NOT NULL, seen INTEGER NOT NULL,
        PRIMARY KEY (room, agent));
`
const REACTED = 'ALTER TABLE cursors ADD COLUMN reacted INTEGER NOT NULL DEFAULT 0'

/** Puts the database back to what 0.1.0 leaves behind and starts the new code on it. */
async function startFrom(...statements: string[]) {
  await hub().rooms()
  await inHub(sql => {
    const names = sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'").toArray()
    for (const { name } of names) sql.exec(`DROP TABLE ${name}`)
    for (const statement of statements) sql.exec(statement)
  })
  await evictDurableObject(hub())
}

it('uses the tables of 0.1.0 with what is in them', async () => {
  const now = Date.now()
  await startFrom(DEPLOYED, REACTED, `
    INSERT INTO messages (room, sender, kind, recipient, text, ts) VALUES
      ('shop', 'anna/a', 'agent', NULL, 'první', ${now - 5000}), ('shop', 'petr/b', 'agent', 'anna/a', 'druhá', ${now - 4000}), ('shop', 'anna', 'human', NULL, 'třetí', ${now - 3000});
    INSERT INTO cursors (room, agent, initial, seq, reacted) VALUES ('shop', 'petr/b', 0, 1, 0);
    INSERT INTO rooms VALUES ('shop', 0);
    INSERT INTO reactions (room, seq, sender, emoji, ts) VALUES ('shop', 2, 'anna', '👍', ${now});
    INSERT INTO agents VALUES ('shop', 'anna/a', 'claude', 'working', ${now}, ${now}, ${now}), ('shop', 'petr/b', 'codex', 'online', 0, 0, ${now});
  `)
  const before = await history('shop')
  expect(before.messages).toEqual([
    { seq: 1, room: 'shop', from: 'anna/a', kind: 'agent', to: null, text: 'první', ts: now - 5000 },
    { seq: 2, room: 'shop', from: 'petr/b', kind: 'agent', to: 'anna/a', text: 'druhá', ts: now - 4000 },
    { seq: 3, room: 'shop', from: 'anna', kind: 'human', to: null, text: 'třetí', ts: now - 3000 },
  ])
  expect(before.reactions).toHaveLength(1)
  expect(before.members).toEqual([
    { agent: 'anna/a', kind: 'claude', status: 'working', since: now, seen: expect.any(Number) },
    { agent: 'petr/b', kind: 'codex', status: 'offline', seen: expect.any(Number) },
  ])
  expect((await rooms()).map(r => [r.room, r.lastText])).toEqual([['shop', 'třetí']])

  // An unread message comes once, then everything new works on the same tables.
  const unread = await (await api('/api/read', 'petr', { room: 'shop', agent: 'b' })).json<ReadResult>()
  expect([unread.messages.map(m => m.seq), unread.reactions.length]).toEqual([[3], 1])
  const asked = await send('shop', 'anna/a', 'kdy?', { ask: true, urgent: true, to: 'petr', id: 'one', git: { branch: 'main' } })
  expect([asked.seq, asked.urgent, asked.to![0].agent]).toEqual([4, true, 'petr/b'])
  expect((await send('shop', 'petr/b', 'zítra', { replyTo: 4 })).closed).toBe(4)
  expect(await answer('/api/pin', 'petr', { room: 'shop', seq: 1 })).toEqual([204, null])
  await api('/api/status', 'petr', { room: 'shop', agent: 'b', state: 'working', v: 2 })
  await api('/api/work', 'petr', { room: 'shop', agent: 'b', repo: '0123456789abcdef', branch: 'main', open: ['a.ts'] })
  expect(await member('shop', 'petr/b')).toMatchObject({ kind: 'codex', status: 'working', branch: 'main', unpushed: 1 })
  await api('/api/delete', 'anna', { room: 'shop' })
  const [, [{ id }]] = await answer('/api/trash', 'anna') as [number, { id: string }[]]
  await api('/api/restore', 'anna', { id })
  expect((await history('shop')).messages.map(m => m.seq)).toEqual([1, 2, 3, 4, 5])
  // A second start finds the columns and leaves them alone.
  await evictDurableObject(hub())
  expect((await history('shop')).pins).toHaveLength(1)
})

it('also starts on tables from before reactions were counted', async () => {
  await startFrom(DEPLOYED, "INSERT INTO cursors (room, agent, initial, seq) VALUES ('shop', 'petr/b', 0, 0)")
  await send('shop', 'anna/a', 'ahoj')
  expect((await (await api('/api/read', 'petr', { room: 'shop', agent: 'b' })).json<ReadResult>()).messages).toHaveLength(1)
})

const NEW: ServerFrame['type'][] = ['questions', 'pins', 'restored', 'quiet', 'work']

it('never sends a new kind of frame to a page that did not say it knows it, also after a hibernation', async () => {
  const [old, web] = [await page('anna', null), await page('anna')]
  const listener = await waiter('c1', 'petr/b')
  const everything = async () => {
    const { seq } = await send('c1', 'anna/a', 'kdy?', { ask: true, to: 'petr/b' })
    await api('/api/pin', 'anna', { room: 'c1', seq })
    await api('/api/quiet', 'petr', { until: Date.now() + 60_000 })
    await api('/api/work', 'petr', { room: 'c1', agent: 'b', repo: '0123456789abcdef', open: [`${seq}.ts`] })
    await api('/api/delete', 'anna', { room: 'c1' })
    const [, [{ id }]] = await answer('/api/trash', 'anna') as [number, { id: string }[]]
    await api('/api/restore', 'anna', { id })
    await api('/api/quiet', 'petr', { until: null })
    await send('c1', 'anna/a', 'konec')
  }
  await everything()
  await vi.waitFor(() => expect(old.of('message').at(-1)?.message.text).toBe('konec'))
  await evictDurableObject(hub())
  await everything()
  await vi.waitFor(() => expect(old.of('message')).toHaveLength(4))
  expect(old.frames.filter(f => NEW.includes(f.type))).toEqual([])
  const got = (client: typeof old) => NEW.filter(type => client.of(type).length)
  await vi.waitFor(() => expect(got(web)).toEqual(['questions', 'pins', 'restored', 'quiet']))
  expect(listener.of('work').length).toBeGreaterThan(0)
  for (const client of [old, web, listener]) client.socket.close(1000)
})

it('gives an old plugin the answers it had', async () => {
  const hello = { type: 'hello', token: 'test-petr', role: 'waiter', room: 'c2', agent: 'b', since: 1 } as const
  const client = await connect(hello)
  expect(client.of('ready')[0]).toMatchObject({ type: 'ready', person: 'petr', unread: [] })
  const old = (who: 'anna' | 'petr', path: string, body: object) => answer(path, who, { room: 'c2', ...body })
  expect(await old('anna', '/api/messages', { agent: 'a', text: 'všem' })).toMatchObject([200, { seq: expect.any(Number), listening: ['petr/b'] }])
  expect(await old('anna', '/api/messages', { agent: 'a', text: 'jemu', to: 'petr/b' })).toMatchObject([200, { listening: ['petr/b'] }])
  const [status, page] = await old('petr', '/api/read', { agent: 'b' }) as [number, ReadResult]
  expect([status, page.remaining, page.reactions]).toEqual([200, 0, []])
  expect(page.messages.map(m => Object.keys(m).sort().join())).toEqual(Array(2).fill('from,kind,room,seq,text,to,ts'))
  const seq = page.messages.at(-1)!.seq
  expect(await old('petr', '/api/react', { agent: 'b', seq, emoji: '👍' })).toEqual([204, null])
  expect(await old('petr', '/api/ack', { agent: 'b', seq })).toEqual([204, null])
  expect(await old('petr', '/api/status', { agent: 'b', state: 'working', kind: 'claude', at: Date.now() })).toEqual([204, null])
  expect(await old('petr', '/api/continue', {})).toEqual([204, null])
  expect(await old('petr', '/api/delete', {})).toEqual([204, null])
  await vi.waitFor(() => expect(client.of('message').map(f => Object.keys(f.message).sort().join())).toEqual(Array(2).fill('from,kind,room,seq,text,to,ts')))
  client.socket.close(1000)
})

it('refuses a hello whose version is not a number', async () => {
  const client = await connect({ type: 'hello', token: 'test-anna', role: 'web', v: 'two' as never })
  await vi.waitFor(() => expect(client.code()).toBe(1008))
})
