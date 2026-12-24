// The free plan counts every row a query looks at, so the usual requests must not depend on how much is stored.
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { expect, it } from 'vitest'
import { prepare } from '../src/db'
import type { Hub } from '../src/hub'
import { api, history, hub, inHub, page, read, report, send, waiter } from './helpers'

type Cost = { read: number; written: number }
/** How many rows were read and written while `run` went on. */
async function cost(run: () => Promise<unknown>): Promise<Cost> {
  const cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[] = []
  let restore = () => {}
  await runInDurableObject(hub(), (instance: Hub) => {
    const inside = instance as unknown as { sql: SqlStorage }
    const { sql } = inside
    inside.sql = { exec: (query: string, ...bindings: SqlStorageValue[]) => {
      const cursor = sql.exec(query, ...bindings)
      cursors.push(cursor)
      return cursor
    } } as SqlStorage
    restore = () => { inside.sql = sql }
  })
  await run()
  // The cursors belong to the object, so they are counted inside it.
  return runInDurableObject(hub(), () => {
    restore()
    expect(cursors.length).toBeGreaterThan(0)
    return cursors.reduce((sum, cursor) => ({ read: sum.read + cursor.rowsRead, written: sum.written + cursor.rowsWritten }), { read: 0, written: 0 })
  })
}

const fill = (room: string, count: number) => inHub(sql => {
  // Every fourth message has a reaction: also those must not be gone through each time.
  for (let i = 0; i < count; i++) sql.exec("INSERT INTO messages (room, sender, kind, text, ts) VALUES (?, 'anna/a', 'agent', 'x', ?)", room, Date.now() - 3_600_000)
  sql.exec("INSERT INTO reactions (room, seq, sender, emoji, ts) SELECT room, seq, 'petr/b', '👍', ts FROM messages WHERE room = ? AND seq % 4 = 0", room)
  sql.exec('INSERT OR REPLACE INTO rooms VALUES (?, 0)', room)
})
const fresh = { v: 2 }

it('sends, reads, reports and reacts at the same price in a long conversation as in a short one', async () => {
  const web = await page('anna')
  // The hourly look for old messages belongs to the first one, not to these.
  await send('warm', 'anna', 'x')
  const prices: Record<string, Cost>[] = []
  for (const [room, count] of [['small', 300], ['large', 6000]] as const) {
    await fill(room, count)
    // Many agents with many files: neither may be read for a message.
    await inHub(sql => {
      for (let i = 0; i < 1000; i++) sql.exec("INSERT INTO work (room, agent, repo, path, state, at) VALUES (?, 'petr/b', 'r', ?, 'open', ?)", room, `f${i}`, Date.now())
    })
    await read(room, 'petr/b')
    // Whoever has nothing new to learn of reactions does not look at the same ones again.
    await read(room, 'petr/b')
    await report(room, 'petr/b', 'online', fresh)
    let seq = 0
    prices.push({
      send: await cost(async () => { seq = (await send(room, 'anna/a', 'všem', { id: 'one' })).seq }),
      ask: await cost(() => send(room, 'anna/a', 'kdy?', { to: 'petr/b', ask: true, urgent: true })),
      reply: await cost(() => send(room, 'petr/b', 'zítra', { replyTo: seq })),
      // Takes the message and moves the position, then finds nothing.
      read: await cost(() => read(room, 'petr/b')),
      idle: await cost(() => read(room, 'petr/b')),
      hello: await cost(async () => (await waiter(room, 'petr/b')).socket.close(1000)),
      newcomer: await cost(async () => (await waiter(room, 'petr/new')).socket.close(1000)),
      again: await cost(() => send(room, 'anna/a', 'všem', { id: 'one' })),
      status: await cost(() => report(room, 'petr/b', 'working', fresh)),
      react: await cost(() => api('/api/react', 'petr', { room, seq, emoji: '👍' })),
      who: await cost(() => api('/api/who', 'petr', { room, agent: 'b' })),
      history: await cost(() => history(room)),
    })
  }
  // A look into an index may touch the entry after the last one, hence the few rows of difference.
  const [small, large] = prices
  for (const what of Object.keys(large)) {
    expect(large[what].read - small[what].read, what).toBeLessThan(10)
    // Of these the free plan gives fifty times fewer.
    expect(large[what].written, what).toBeLessThan(15)
  }
  expect(large.history.read).toBeLessThan(330) // the 200 messages it returns, and their reactions
  for (const [what, price] of Object.entries(large)) if (!['history', 'hello', 'newcomer'].includes(what)) expect(price.read, what).toBeLessThan(50)
  web.socket.close(1000)
})

it('looks for old messages once in an hour, not at every message or wake-up', async () => {
  await send('hour', 'anna', 'x')
  // The hourly look goes through all of these.
  await inHub(sql => {
    for (let i = 0; i < 1000; i++) sql.exec("INSERT INTO work (room, agent, repo, path, state, at) VALUES ('hour', 'petr/b', 'r', ?, 'open', 0)", `f${i}`)
  })
  await evictDurableObject(hub())
  await history('hour')
  expect((await cost(() => send('hour', 'anna', 'y'))).read).toBeLessThan(40)
})

it('wakes up cheaply', async () => {
  const read = await inHub(sql => {
    const cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[] = []
    prepare({ exec: (query: string, ...bindings: SqlStorageValue[]) => {
      const cursor = sql.exec(query, ...bindings)
      cursors.push(cursor)
      return cursor
    } } as SqlStorage)
    return cursors.reduce((sum, cursor) => sum + cursor.rowsRead, 0)
  })
  // Once per wake-up, and the same however much is stored.
  expect(read).toBeLessThan(200)
})
