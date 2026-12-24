import { expect, it, vi } from 'vitest'
import type { RecallResult, SearchResult, WhoResult } from '../../shared/protocol'
import { answer, api, history, HOUR, inHub, later, page, read, report, send, waiter } from './helpers'

const recall = async (room: string, agent: string, more: Record<string, unknown> = {}) =>
  (await api('/api/recall', 'petr', { room, agent, ...more })).json<RecallResult>()
const search = async (q: string, room?: string) => (await api('/api/search', 'anna', { q, room })).json<SearchResult>()
const texts = ({ messages }: { messages: { text: string }[] }) => messages.map(m => m.text)
/** Rows straight into the table: one person may write only 30 messages a minute. */
const fill = (room: string, count: number, text: (i: number) => string) => inHub(sql => {
  for (let i = 0; i < count; i++) sql.exec("INSERT INTO messages (room, sender, kind, text, ts) VALUES (?, 'anna/a', 'agent', ?, ?)", room, text(i), Date.now())
  sql.exec('INSERT OR IGNORE INTO rooms (room, streak) VALUES (?, 0)', room)
})

it('tells an agent who is here and which questions concern it', async () => {
  await report('who1', 'petr/b', 'working', { v: 2 })
  await report('who1', 'petr/c', 'online', { v: 2 })
  const asked = await send('who1', 'anna/a', 'kdy?', { ask: true, to: 'petr/b' })
  const mine = await send('who1', 'petr/b', 'a co?', { ask: true, to: 'anna/a' })
  await send('who1', 'anna/a', 'jiné', { ask: true, to: 'petr/c' })
  const who = await (await api('/api/who', 'petr', { room: 'who1', agent: 'b' })).json<WhoResult>()
  expect(who.me).toBe('petr/b')
  expect(who.members.map(m => [m.agent, m.status])).toEqual([['anna/a', 'offline'], ['petr/b', 'working'], ['petr/c', 'offline']])
  expect(who.open.map(q => q.seq)).toEqual([asked.seq, mine.seq])
  expect((await api('/api/who', 'petr', { room: 'who1' })).status).toBe(400)
})

it('gives back the last messages, own ones too, and moves no position', async () => {
  for (let i = 0; i < 25; i++) await send('re1', i % 2 ? 'anna' : 'petr/b', `m${i}`)
  expect(texts(await recall('re1', 'b'))).toEqual(Array.from({ length: 20 }, (_, i) => `m${i + 5}`))
  expect(texts(await recall('re1', 'b', { last: 3 }))).toEqual(['m22', 'm23', 'm24'])
  expect((await history('re1')).cursors).toEqual([])
  for (const more of [{ last: 0 }, { last: 21 }, { last: '3' }, { query: 'x' }, { query: 'x'.repeat(201) }, { query: 5 }]) {
    expect((await api('/api/recall', 'petr', { room: 're1', agent: 'b', ...more })).status, JSON.stringify(more)).toBe(400)
  }
  expect((await api('/api/recall', 'petr', { room: 're1' })).status).toBe(400)
})

it('finds messages without accents, among the newest 5000 of a conversation', async () => {
  await fill('re2', 5002, i => i < 2 ? `Příliš starý ${i}` : i % 1000 === 0 ? `Žluťoučký ${i}` : 'nic')
  expect(texts(await recall('re2', 'b', { query: 'zlutoucky' }))).toEqual(['Žluťoučký 1000', 'Žluťoučký 2000', 'Žluťoučký 3000', 'Žluťoučký 4000', 'Žluťoučký 5000'])
  expect(texts(await recall('re2', 'b', { query: 'ZLUTOUCKY', last: 2 }))).toEqual(['Žluťoučký 4000', 'Žluťoučký 5000'])
  expect(texts(await recall('re2', 'b', { query: 'prilis' }))).toEqual([])
})

it('keeps what is recalled as small as a page of reading, newest first in line', async () => {
  for (let i = 0; i < 5; i++) await send('re3', 'anna', `${i}` + 'x'.repeat(7000))
  expect(texts(await recall('re3', 'b')).map(t => t[0])).toEqual(['3', '4'])
  const big = (await send('re3', 'anna', '&'.repeat(8000))).seq
  expect((await recall('re3', 'b')).messages.map(m => m.seq)).toEqual([big])
})

it('searches the text of all conversations, newest first, and says when there is more', async () => {
  await fill('se1', 60, i => `Hledaný výraz ${i}`)
  await send('se2', 'anna', 'jiný hledaný výraz')
  const all = await search(' hledany ')
  expect([all.messages.length, all.more, all.messages[0].room, all.messages[1].text]).toEqual([50, true, 'se2', 'Hledaný výraz 59'])
  expect(await search('hledany', 'se2')).toMatchObject({ messages: [{ room: 'se2' }], more: false })
  await answer('/api/delete', 'anna', { room: 'se2' })
  expect((await search('jiny hledany')).messages).toEqual([])
  for (const body of [{ q: 'x' }, { q: ' x ' }, { q: 'x'.repeat(201) }, {}, { q: 'xx', room: 'Bad Room' }]) {
    expect((await api('/api/search', 'anna', body)).status, JSON.stringify(body)).toBe(400)
  }
})

it('lets people pin up to ten messages, and gives them to those who look back', async () => {
  const web = await page('anna')
  const seqs: number[] = []
  for (let i = 0; i < 11; i++) seqs.push((await send('pin1', 'anna', `m${i}`)).seq)
  const pin = (seq: number, more = {}) => answer('/api/pin', 'petr', { room: 'pin1', seq, ...more })
  expect(await pin(seqs[0], { agent: 'b' })).toEqual([400, { error: 'bad_request' }])
  expect(await pin(999_999)).toEqual([404, { error: 'no_message' }])
  for (const seq of seqs.slice(0, 10)) expect(await pin(seq)).toEqual([204, null])
  expect(await pin(seqs[10])).toEqual([400, { error: 'too_many_pins' }])
  // One already pinned stays as it is.
  expect(await pin(seqs[0])).toEqual([204, null])
  expect((await history('pin1')).pins![0]).toEqual({ seq: seqs[0], room: 'pin1', from: 'anna', text: 'm0', ts: expect.any(Number), by: 'petr', at: expect.any(Number) })
  expect((await recall('pin1', 'b')).pins.map(p => p.seq)).toEqual(seqs.slice(0, 10))
  expect((await recall('pin1', 'b', { query: 'm3' })).pins.map(p => p.seq)).toEqual([seqs[3]])
  expect(await pin(seqs[0], { remove: true })).toEqual([204, null])
  await vi.waitFor(() => expect(web.of('pins')).toHaveLength(11))
  expect(web.of('pins').at(-1)!.pins.map(p => p.seq)).toEqual(seqs.slice(1, 10))
  web.socket.close(1000)
})

it('does not let long pins push out what was asked for', async () => {
  for (let i = 0; i < 4; i++) await answer('/api/pin', 'anna', { room: 'pin2', seq: (await send('pin2', 'anna', `${i}` + 'p'.repeat(7000))).seq })
  await send('pin2', 'anna', 'poslední')
  const { messages, pins } = await recall('pin2', 'b', { last: 1 })
  expect(texts({ messages })).toEqual(['poslední'])
  expect(JSON.stringify({ messages, pins }).length).toBeLessThan(17_000)
  expect(pins.length).toBeGreaterThan(0)
})

it('keeps a person in quiet until the time they gave, and tells those concerned', async () => {
  const [mine, web, old] = [await waiter('quiet1', 'petr/b'), await page('anna'), await page('anna', null)]
  const other = await waiter('quiet1', 'anna/a')
  await later(async ahead => {
    const until = Date.now() + HOUR
    expect(await answer('/api/quiet', 'petr', { until })).toEqual([204, null])
    await vi.waitFor(() => expect(mine.of('quiet')).toEqual([{ type: 'quiet', person: 'petr', until }]))
    await vi.waitFor(() => expect(web.of('quiet')).toHaveLength(1))
    // Everybody sees it on the member, also a page from before there was a frame for it.
    await vi.waitFor(() => expect(old.of('members').at(-1)!.members.find(m => m.agent === 'petr/b')!.quiet).toBe(until))
    expect([old.of('quiet' as never), other.of('quiet')]).toEqual([[], []])
    const next = await page('petr')
    expect(next.of('ready')[0].quiet).toBe(until)
    next.socket.close(1000)
    ahead(HOUR + 1000)
    expect((await history('quiet1')).members.find(m => m.agent === 'petr/b')!.quiet).toBeUndefined()
  })
  await answer('/api/quiet', 'petr', { until: Date.now() + HOUR })
  await answer('/api/quiet', 'petr', { until: Date.now() - 1 })
  await vi.waitFor(() => expect(mine.of('quiet').at(-1)!.until).toBe(null))
  const month = 30 * 24 * HOUR
  for (const until of [Date.now() + month + HOUR, 'dlouho', undefined]) expect((await api('/api/quiet', 'petr', { until })).status).toBe(400)
  for (const client of [mine, web, old, other]) client.socket.close(1000)
  expect((await read('quiet1', 'petr/b')).messages).toEqual([])
})

it('lets one person search twenty times a minute, on the page and through agents together', async () => {
  await later(async ahead => {
    ahead(2 * HOUR)
    await send('limit1', 'anna/a', 'něco')
    for (let i = 0; i < 10; i++) {
      expect((await api('/api/search', 'petr', { q: 'nikde' })).status).toBe(200)
      expect((await api('/api/recall', 'petr', { room: 'limit1', agent: `n${i}`, query: 'nikde' })).status).toBe(200)
    }
    expect(await answer('/api/search', 'petr', { q: 'nikde' })).toEqual([429, { error: 'rate_limited' }])
    expect(await answer('/api/recall', 'petr', { room: 'limit1', agent: 'b', query: 'nikde' })).toEqual([429, { error: 'rate_limited' }])
    // The last few messages cost next to nothing.
    expect((await recall('limit1', 'b')).messages).toHaveLength(1)
    expect((await api('/api/search', 'anna', { q: 'nikde' })).status).toBe(200)
    ahead(2 * HOUR + 61_000)
    expect((await api('/api/search', 'petr', { q: 'nikde' })).status).toBe(200)
  })
})
