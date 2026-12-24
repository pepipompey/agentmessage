import { expect, it, vi } from 'vitest'
import type { WorkBody, WorkFile } from '../../shared/protocol'
import { answer, api, DAY, HOUR, later, member, page, report, waiter } from './helpers'

const REPO = '0123456789abcdef'
const tell = (room: string, agent: string, more: Partial<WorkBody> | Record<string, unknown> = {}) => {
  const [who, name] = agent.split('/') as ['anna' | 'petr', string]
  return api('/api/work', who, { room, agent: name, repo: REPO, open: [], ...more })
}
const files = async (room: string) => (await (await api(`/api/work?room=${room}`, 'anna')).json<{ files: WorkFile[] }>()).files
const brief = (list: WorkFile[]) => list.map(f => [f.agent, f.state, f.path])

it('replaces what an agent has open and remembers since when', async () => {
  await later(async ahead => {
    ahead(0)
    const start = Date.now()
    expect((await tell('k1', 'petr/b', { open: ['a.ts', 'b.ts'], branch: 'main' })).status).toBe(204)
    ahead(HOUR)
    await tell('k1', 'petr/b', { open: ['b.ts', 'c.ts', 'c.ts'], branch: 'feature/x', more: 4 })
    const list = await files('k1')
    expect(brief(list)).toEqual([['petr/b', 'open', 'b.ts'], ['petr/b', 'open', 'c.ts']])
    expect(list[0]).toEqual({ agent: 'petr/b', repo: REPO, path: 'b.ts', state: 'open', at: expect.any(Number) })
    expect([list[0].at - start < 5000, list[1].at - start >= HOUR]).toEqual([true, true])
    expect(await member('k1', 'petr/b')).toMatchObject({ branch: 'feature/x', unpushed: 6 })
    await tell('k1', 'petr/b')
    expect(await files('k1')).toEqual([])
    expect((await member('k1', 'petr/b'))!.unpushed).toBeUndefined()
  })
})

it('keeps pushed files for three days, with the latest commit', async () => {
  await later(async ahead => {
    await tell('k2', 'petr/b', { pushed: [{ sha: 'aaaaaaa', paths: ['a.ts', 'b.ts'] }] })
    ahead(DAY)
    await tell('k2', 'petr/b', { pushed: [{ sha: 'aaaaaaa', paths: ['a.ts'] }, { sha: 'bbbbbbb', paths: ['b.ts'] }] })
    expect((await files('k2')).map(f => [f.path, f.state, f.sha])).toEqual([['a.ts', 'pushed', 'aaaaaaa'], ['b.ts', 'pushed', 'bbbbbbb']])
    // Saying the same push again does not make it newer.
    ahead(3 * DAY + 1000)
    expect((await files('k2')).map(f => f.path)).toEqual(['b.ts'])
  })
})

it('counts open files only while their agent was here in the last three days', async () => {
  await later(async ahead => {
    await tell('k3', 'petr/b', { open: ['a.ts'] })
    ahead(2 * DAY)
    await report('k3', 'petr/b', 'online')
    ahead(4 * DAY)
    expect(await files('k3')).toHaveLength(1)
    expect((await member('k3', 'petr/b'))!.unpushed).toBe(1)
    ahead(5 * DAY + 1000)
    expect(await files('k3')).toEqual([])
    expect((await member('k3', 'petr/b'))!.unpushed).toBeUndefined()
  })
})

it('refuses what is not a list of paths inside a repository', async () => {
  for (const more of [
    { repo: 'main' }, { repo: undefined }, { open: 'a.ts' }, { open: ['/etc/passwd'] }, { open: ['../x'] }, { open: ['a/../../x'] }, { open: ['a\\..\\x'] }, { open: ['C:\\x'] },
    { open: [''] }, { open: ['a\nb'] }, { open: ['a\u202eb'] }, { open: ['č'.repeat(101)] }, { open: [5] },
    { open: Array.from({ length: 201 }, (_, i) => `f${i}`) }, { more: -1 }, { branch: 5 },
    { pushed: [{ sha: 'nope', paths: ['a'] }] }, { pushed: [{ sha: 'aaaaaaa' }] }, { pushed: {} },
    { pushed: [{ sha: 'aaaaaaa', paths: Array.from({ length: 60 }, (_, i) => `f${i}`) }, { sha: 'bbbbbbb', paths: Array.from({ length: 41 }, (_, i) => `g${i}`) }] },
  ]) expect((await tell(`k4`, 'petr/b', more)).status, JSON.stringify(more).slice(0, 80)).toBe(400)
  expect((await api('/api/work', 'petr', { room: 'k4', repo: REPO, open: [] })).status).toBe(400)
  expect(await member('k4', 'petr/b')).toBeUndefined()
  // Dots inside a name are a name, and an odd branch is not worth losing the report over.
  expect((await tell('k4', 'petr/b', { open: ['app/[...slug]/page.tsx', 'č'.repeat(100)], branch: 'větev s mezerou' })).status).toBe(204)
  expect((await member('k4', 'petr/b'))!.branch).toBeUndefined()
  expect((await api('/api/work?room=Bad', 'anna')).status).toBe(400)
})

it('takes twelve reports a minute from one agent', async () => {
  for (let i = 0; i < 12; i++) expect((await tell('k5', 'petr/b', { open: [`f${i}`] })).status).toBe(204)
  expect(await answer('/api/work', 'petr', { room: 'k5', agent: 'b', repo: REPO, open: [] })).toEqual([429, { error: 'rate_limited' }])
  expect((await tell('k5', 'anna/a')).status).toBe(204)
})

it('tells the waiters of the conversation, and only when something changed', async () => {
  await tell('k6', 'petr/b', { open: ['a.ts'] })
  const [client, elsewhere, web] = [await waiter('k6', 'anna/a'), await waiter('k6b', 'anna/a'), await page('anna')]
  expect(brief(client.of('ready')[0].work!)).toEqual([['petr/b', 'open', 'a.ts']])
  await tell('k6', 'petr/b', { open: ['a.ts'] })
  await tell('k6', 'anna/a', { open: ['b.ts'] })
  await vi.waitFor(() => expect(client.of('work').map(f => brief(f.files))).toEqual([[['anna/a', 'open', 'b.ts'], ['petr/b', 'open', 'a.ts']]]))
  await tell('k6', 'petr/b', { pushed: [{ sha: 'aaaaaaa', paths: ['a.ts'] }] })
  await vi.waitFor(() => expect(client.of('work')).toHaveLength(2))
  await tell('k6', 'petr/b', { pushed: [{ sha: 'aaaaaaa', paths: ['a.ts'] }] })
  await api('/api/delete', 'anna', { room: 'k6' })
  // What was deleted is no reason to hold anybody back.
  await vi.waitFor(() => expect(client.of('work').at(-1)!.files).toEqual([]))
  expect(client.of('work')).toHaveLength(3)
  expect([elsewhere.of('work'), web.of('work')]).toEqual([[], []])
  for (const c of [client, elsewhere, web]) c.socket.close(1000)
})

const names = (count: number) => Array.from({ length: count }, (_, i) => `f${i}`)

it('takes only so many files a minute from one person, whatever names the reports come under', async () => {
  await later(async ahead => {
    ahead(2 * 60_000)
    for (let i = 0; i < 5; i++) expect((await tell(`k7-${i}`, `petr/n${i}`, { open: names(200) })).status).toBe(204)
    expect(await answer('/api/work', 'petr', { room: 'k7', agent: 'b', repo: REPO, open: ['a.ts'] })).toEqual([429, { error: 'rate_limited' }])
    expect((await tell('k7', 'anna/a', { open: ['a.ts'] })).status).toBe(204)
    ahead(4 * 60_000)
    expect((await tell('k7', 'petr/b', { open: ['a.ts'] })).status).toBe(204)
  })
})

it('takes files of twenty agents of one person in a conversation, and shows only so many', async () => {
  await later(async ahead => {
    ahead(6 * 60_000)
    for (let i = 0; i < 20; i++) {
      ahead((6 + i) * 60_000)
      expect((await tell('k8', `petr/n${i}`, { open: names(200) })).status).toBe(204)
    }
    expect((await tell('k8', 'petr/more')).status).toBe(429)
    expect((await tell('k8', 'petr/n0', { open: names(1) })).status).toBe(204)
    expect((await tell('k8', 'anna/a', { open: names(1) })).status).toBe(204)
    const shown = await files('k8')
    expect(shown).toHaveLength(2000)
    // The oldest are left out.
    expect([shown[0].agent, shown.some(f => f.agent === 'petr/n19'), shown.some(f => f.agent === 'petr/n5')]).toEqual(['anna/a', true, false])
    // Those who have not been here for days make room.
    ahead(5 * DAY)
    expect((await tell('k8', 'petr/more')).status).toBe(204)
  })
})
