import { expect, it, vi } from 'vitest'
import { answer, DAY, history, HOUR, hub, inHub, later, member, page, post, read, report, send, waiter } from './helpers'

it('stores a message once, however often it is sent, and answers the same', async () => {
  await read('id1', 'petr/b')
  const first = await send('id1', 'anna/a', 'jednou', { id: 'x-1', to: 'petr/b', urgent: true })
  const again = await send('id1', 'anna/a', 'jednou', { id: 'x-1', to: 'petr/b', urgent: true })
  expect(again).toEqual(first)
  expect((await history('id1')).messages).toHaveLength(1)
  // The same id from somebody else, or in another conversation, is another message.
  expect((await send('id1', 'petr/b', 'moje', { id: 'x-1' })).seq).not.toBe(first.seq)
  expect((await send('id1b', 'anna/a', 'jinde', { id: 'x-1' })).seq).not.toBe(first.seq)
})

it('answers a repeated id before any limit, and does not count it', async () => {
  const last = []
  for (let i = 0; i < 10; i++) last.push(await send('id2', 'anna/a', `m${i}`, { id: `id-${i}` }))
  expect((await post('id2', 'anna/a', 'jedenáctá', { id: 'id-10' })).status).toBe(429)
  expect((await send('id2', 'anna/a', 'm9', { id: 'id-9' })).seq).toBe(last[9].seq)
})

it('repeats which question a message closed', async () => {
  await read('id3', 'petr/b')
  const { seq } = await send('id3', 'anna/a', 'kdy?', { ask: true, to: 'petr/b' })
  const reply = await send('id3', 'petr/b', 'zítra', { id: 'r', replyTo: seq })
  expect(reply.closed).toBe(seq)
  expect(await send('id3', 'petr/b', 'zítra', { id: 'r', replyTo: seq })).toEqual(reply)
})

it('takes a person as the recipient and picks their agent seen last', async () => {
  await later(async ahead => {
    await report('to1', 'petr/old', 'online')
    ahead(HOUR)
    await report('to1', 'petr/new', 'online')
    ahead(2 * HOUR)
    const result = await send('to1', 'anna/a', 'ahoj', { to: 'petr' })
    expect(result.to).toMatchObject([{ agent: 'petr/new' }])
    expect((await history('to1')).messages[0].to).toBe('petr/new')
    // One that listens is here now, whatever it last said.
    const client = await waiter('to1', 'petr/old')
    ahead(3 * HOUR)
    await report('to1', 'petr/new', 'online')
    expect((await send('to1', 'anna/a', 'ahoj', { to: 'petr' })).to).toMatchObject([{ agent: 'petr/old' }])
    client.socket.close(1000)
  })
})

it('refuses a recipient it cannot place, and lists those it knows', async () => {
  await report('to2', 'petr/web', 'online')
  await report('to2', 'petr/api', 'online')
  const known = ['petr/api', 'petr/web']
  expect(await answer('/api/messages', 'anna', { room: 'to2', agent: 'a', text: 'x', to: 'petr/wbe' })).toEqual([400, { error: 'unknown_recipient', known }])
  expect(await answer('/api/messages', 'anna', { room: 'to2', agent: 'a', text: 'x', to: 'karel' })).toEqual([400, { error: 'unknown_recipient', known }])
  expect(await answer('/api/messages', 'anna', { room: 'to2', agent: 'a', text: 'x', to: 'karel/web' })).toEqual([400, { error: 'unknown_recipient', known }])
  expect((await history('to2')).messages).toEqual([])
  // Nobody of petr is in this conversation: a person alone cannot be placed, an agent can wait for its first visit.
  expect(await answer('/api/messages', 'anna', { room: 'to3', agent: 'a', text: 'x', to: 'petr' })).toEqual([400, { error: 'unknown_recipient', known: [] }])
  expect((await send('to3', 'anna/a', 'x', { to: 'petr/web' })).to).toEqual([{ agent: 'petr/web', status: 'never' }])
  expect((await read('to3', 'petr/web')).messages).toHaveLength(1)
})

it('knows an agent that only ever read, and one that listens after the conversation was deleted', async () => {
  await read('to4', 'petr/reader')
  expect((await send('to4', 'anna/a', 'x', { to: 'petr/reader' })).to).toEqual([{ agent: 'petr/reader', status: 'offline' }])
  const client = await waiter('to4', 'petr/web')
  await answer('/api/delete', 'anna', { room: 'to4' })
  await report('to4', 'petr/other', 'online')
  expect((await send('to4', 'anna/a', 'x', { to: 'petr/web' })).to).toMatchObject([{ agent: 'petr/web', status: 'online' }])
  client.socket.close(1000)
})

it('says what every recipient is doing', async () => {
  const client = await waiter('to5', 'petr/web')
  await report('to5', 'petr/api', 'working')
  await report('to5', 'anna/a', 'working')
  await answer('/api/quiet', 'petr', { until: Date.now() + HOUR })
  const { to, listening } = await send('to5', 'anna/a', 'všem')
  expect(to).toEqual([
    { agent: 'petr/api', status: 'working', seen: expect.any(Number), quiet: expect.any(Number) },
    { agent: 'petr/web', status: 'online', seen: expect.any(Number), quiet: expect.any(Number) },
  ])
  expect(listening).toEqual(['petr/web'])
  expect((await send('to5', 'anna/a', 'jednomu', { to: 'petr/api' })).to).toMatchObject([{ agent: 'petr/api', status: 'working' }])
  await answer('/api/quiet', 'petr', { until: null })
  client.socket.close(1000)
})

it('lets three urgent messages through in an hour, for a person and their agents together', async () => {
  await read('u1', 'petr/b')
  const urgent = (from: string) => send('u1', from, 'hned', { urgent: true, to: 'petr/b' })
  await later(async ahead => {
    expect([await urgent('anna/a'), await urgent('anna/c'), await urgent('anna')].map(r => r.urgent)).toEqual([true, true, true])
    const over = await urgent('anna/a')
    expect(over.urgent).toBe(false)
    expect((await history('u1')).messages.map(m => m.urgent)).toEqual([true, true, true, undefined])
    await read('u1b', 'petr/b')
    expect((await send('u1b', 'anna/a', 'jinde', { urgent: true, to: 'petr/b' })).urgent).toBe(true)
    ahead(HOUR + 1000)
    expect((await urgent('anna/a')).urgent).toBe(true)
  })
  expect((await send('u1', 'petr/b', 'obyčejná')).urgent).toBeUndefined()
})

it('wants a recipient for what is urgent or asked, and refuses fields of the wrong kind', async () => {
  await read('u2', 'petr/b')
  for (const more of [
    { urgent: true }, { ask: true }, { urgent: 'yes', to: 'petr/b' }, { ask: 1, to: 'petr/b' }, { id: '' }, { id: 'a b' }, { id: 'x'.repeat(65) },
    { id: 7 }, { replyTo: 0 }, { replyTo: '1' }, { git: 'main' }, { git: [] },
  ]) expect(await answer('/api/messages', 'anna', { room: 'u2', agent: 'a', text: 'x', ...more }), JSON.stringify(more)).toEqual([400, { error: 'bad_request' }])
  expect((await post('u2', 'anna/a', 'x', { urgent: false, ask: false })).status).toBe(200)
})

it('refuses an answer to a message that is not in this conversation', async () => {
  const { seq } = await send('u3', 'anna/a', 'tady')
  await send('u3b', 'anna/a', 'jinde')
  expect(await answer('/api/messages', 'petr', { room: 'u3b', agent: 'b', text: 'x', replyTo: seq })).toEqual([400, { error: 'bad_reply' }])
  await send('u3', 'petr/b', 'odpověď', { replyTo: seq })
  expect((await history('u3')).messages[1].replyTo).toBe(seq)
})

it('keeps the git stamp, without what does not look like one', async () => {
  await send('g1', 'anna/a', 'x', { git: { branch: 'feature/a', sha: 'abc1234', pushed: false, unpushed: 3 } })
  await send('g1', 'anna/a', 'y', { git: { branch: 'a b<script>', sha: 'zzz', unpushed: -1, evil: 'text' } as never })
  await send('g1', 'anna/a', 'z')
  const { messages } = await history('g1')
  expect(messages.map(m => m.git)).toEqual([{ branch: 'feature/a', sha: 'abc1234', pushed: false, unpushed: 3 }, undefined, undefined])
  // What says nothing is left out, so that an older reader sees the message it knows.
  expect(Object.keys(messages[2]).sort()).toEqual(['from', 'kind', 'room', 'seq', 'text', 'to', 'ts'])
})

it('counts a page of reading as it will be escaped', async () => {
  await read('esc', 'petr/b')
  for (let i = 0; i < 5; i++) await send('esc', 'anna', '<&>'.repeat(700)) // 2,100 bytes that become 9,100
  const sizes = []
  for (let i = 0; i < 5; i++) sizes.push((await read('esc', 'petr/b')).messages.length)
  expect(sizes).toEqual([1, 1, 1, 1, 1])
})

it('tells a new waiter which unread messages are urgent', async () => {
  await send('w1', 'anna/a', 'hned', { urgent: true, to: 'petr/b' })
  await send('w1', 'anna/a', 'kdykoli')
  const client = await waiter('w1', 'petr/b')
  expect(client.of('ready')[0].unread!.map(m => m.urgent)).toEqual([true, undefined])
  client.socket.close(1000)
})

it('says since when, when last seen and with which plugin', async () => {
  await later(async ahead => {
    const start = Date.now()
    await report('m1', 'petr/b', 'working', { v: 2 })
    // The report comes again every few minutes; the work still began at the first.
    ahead(10 * 60_000)
    await report('m1', 'petr/b', 'working', { v: 2 })
    const busy = (await member('m1', 'petr/b'))!
    expect(busy.since! - start).toBeLessThan(5000)
    expect(busy.seen! % 300_000).toBe(0)
    expect(busy.seen! - start).toBeGreaterThan(4 * 60_000)
    expect(busy.old).toBeUndefined()
    await report('m1', 'petr/b', 'approval')
    expect(await member('m1', 'petr/b')).toMatchObject({ status: 'approval', old: true })
    ahead(11 * HOUR)
    expect((await member('m1', 'petr/b'))!.status).toBe('approval')
    ahead(13 * HOUR)
    expect((await member('m1', 'petr/b'))!.status).toBe('offline')
  })
  // Writing alone says nothing about the version.
  await send('m1', 'anna/a', 'x')
  expect((await member('m1', 'anna/a'))!.old).toBeUndefined()
  const old = await waiter('m1', 'anna/a', null)
  expect((await member('m1', 'anna/a'))!.old).toBe(true)
  old.socket.close(1000)
  const fresh = await waiter('m1', 'anna/a')
  expect((await member('m1', 'anna/a'))!.old).toBeUndefined()
  fresh.socket.close(1000)
  expect((await report('m1', 'petr/b', 'online', { v: 'two' })).status).toBe(400)
})

it('counts an agent that listens as seen until it leaves', async () => {
  await later(async ahead => {
    const start = Date.now()
    const client = await waiter('m2', 'petr/b')
    ahead(5 * HOUR)
    expect((await member('m2', 'petr/b'))!.seen! - start).toBeGreaterThan(4 * HOUR)
    client.socket.close(1000)
    await vi.waitFor(async () => expect((await member('m2', 'petr/b'))!.status).toBe('offline'))
    ahead(9 * HOUR)
    const { seen } = (await member('m2', 'petr/b'))!
    expect(seen! - start).toBeGreaterThan(4 * HOUR)
    expect(seen! - start).toBeLessThan(6 * HOUR)
  })
})

it('forgets the messages, not what was pinned, when they grow old', async () => {
  const seq = (await send('keep', 'anna/a', 'důležité')).seq
  await send('lose', 'anna/a', 'nedůležité')
  await answer('/api/pin', 'petr', { room: 'keep', seq })
  await later(async ahead => {
    ahead(40 * DAY)
    await hub().purge(30)
  })
  const { messages, pins } = await history('keep')
  expect([messages, pins!.map(p => p.text)]).toEqual([[], ['důležité']])
  const list = await answer('/api/rooms', 'anna') as [number, { room: string; lastText: string }[]]
  expect(list[1].find(r => r.room === 'keep')!.lastText).toBe('důležité')
  expect(list[1].some(r => r.room === 'lose')).toBe(false)
  expect(await inHub(sql => sql.exec("SELECT COUNT(*) AS n FROM agents WHERE room = 'lose'").one().n)).toBe(0)
  // A pin can be taken off after its message is gone.
  expect(await answer('/api/pin', 'petr', { room: 'keep', seq, remove: true })).toEqual([204, null])
  expect((await history('keep')).pins).toEqual([])
})

it('shows an open page the new marks of a message', async () => {
  const web = await page('anna')
  await send('w2', 'anna/a', 'hned?', { urgent: true, ask: true, to: 'petr/b' })
  await vi.waitFor(() => expect(web.of('message')[0].message).toMatchObject({ urgent: true, ask: true, to: 'petr/b' }))
  web.socket.close(1000)
})

it('tells what the sender called a message only to the pages of that person', async () => {
  const [mine, old, theirs, listener] = [await page('anna'), await page('anna', null), await page('petr'), await waiter('id4', 'anna/a')]
  const { seq } = await send('id4', 'anna', 'z webu', { id: 'abc' })
  await send('id4', 'anna/b', 'od agenta', { id: 'def' })
  await send('id4', 'anna', 'beze jména')
  const ids = (client: typeof mine) => client.of('message').map(f => [f.message.text, f.id])
  for (const client of [mine, old]) await vi.waitFor(() => expect(ids(client)).toEqual([['z webu', 'abc'], ['od agenta', 'def'], ['beze jména', undefined]]))
  for (const client of [theirs, listener]) {
    await vi.waitFor(() => expect(client.of('message')).toHaveLength(3))
    expect(JSON.stringify(client.frames)).not.toMatch(/"id"|abc|def/)
  }
  expect(JSON.stringify((await history('id4')).messages.find(m => m.seq === seq))).not.toContain('abc')
  for (const client of [mine, old, theirs, listener]) client.socket.close(1000)
})
