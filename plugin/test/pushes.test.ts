import { expect, it } from 'vitest'
import { contains, repoId } from '../src/git'
import { pushesSince } from '../src/pushes'
import { commit, makeRepo, pushed, put, run, tempDir } from './repo'

const head = (dir: string) => run(dir, 'rev-parse', 'HEAD').trim()
const change = (dir: string, path: string, text = String(Math.random())) => { put(dir, { [path]: text }); commit(dir, `change ${path}`); return head(dir) }
const push = (dir: string, ...args: string[]) => run(dir, 'push', '-q', ...args)
const clone = (dir: string) => {
  const copy = tempDir()
  run(copy, 'clone', '-q', run(dir, 'remote', 'get-url', 'origin').trim(), '.')
  run(copy, 'config', 'user.email', 'other@example.com')
  return copy
}

it('names a repository the same way however its address is written', async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  expect(await repoId(dir)).toBeNull()
  run(dir, 'remote', 'add', 'origin', 'x')
  const id = (url: string) => { run(dir, 'remote', 'set-url', 'origin', url); return repoId(dir) }
  const one = await id('https://github.com/Org/shop.git')
  expect(one).toMatch(/^[0-9a-f]{16}$/)
  for (const url of ['git@github.com:Org/shop.git', 'ssh://git@github.com/Org/shop', 'https://anna:secret@GitHub.com/Org/shop.git/', 'github.com:Org/shop', 'git+ssh://git@github.com/Org/shop.git']) {
    expect([url, await id(url)]).toEqual([url, one])
  }
  for (const url of ['https://github.com/Org/shop2', 'https://gitlab.com/Org/shop', 'https://github.com/org/shop']) expect(await id(url)).not.toBe(one)
  // The same relative address means another place on every computer.
  expect(await id('../shop.git')).toBeNull()
  expect(await id('/srv/git/shop.git')).toBe(await id('file:///srv/git/shop'))
})

it('knows whether the checked out branch contains a commit', async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  const first = head(dir)
  const second = change(dir, 'a.ts')
  expect(await contains(dir, second)).toBe(true)
  run(dir, 'checkout', '-q', first)
  expect(await contains(dir, second)).toBe(false)
  expect(await contains(dir, 'a'.repeat(40))).toBe(false) // never fetched
  expect(await contains(dir, '--help')).toBeNull()
})

it('finds what was pushed from here since the last time, one entry a push', async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  pushed(dir)
  const here = clone(dir) // a clone has no history of the remote branch before its first push
  const start = head(here)
  const ref = 'refs/remotes/origin/main'
  expect(await pushesSince(here, {}, 0)).toBeNull()
  change(here, 'b.ts')
  const one = change(here, 'c.ts')
  push(here)
  expect(await pushesSince(here, {}, 0)).toEqual({ ref, sha: one, pushes: [{ sha: one, paths: ['c.ts', 'b.ts'] }] })
  const two = change(here, 'žluť 1.ts')
  push(here)
  expect((await pushesSince(here, { [ref]: one }, 0))!.pushes).toEqual([{ sha: two, paths: ['žluť 1.ts'] }])
  expect((await pushesSince(here, { [ref]: start }, 0))!.pushes.map(p => p.sha)).toEqual([two, one])
  expect((await pushesSince(here, { [ref]: two }, 0))!.pushes).toEqual([])
  expect((await pushesSince(here, {}, Date.now() + 60_000))!.pushes).toEqual([])
})

it("does not take for its own what a colleague pushed, whether fetched or merged in", async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  pushed(dir)
  const other = clone(dir)
  change(other, 'theirs.ts')
  push(other)
  run(dir, 'fetch', '-q')
  expect((await pushesSince(dir, {}, 0))!.pushes).toEqual([])
  run(dir, 'checkout', '-q', '-b', 'feature')
  change(dir, 'mine.ts')
  push(dir, '-u', 'origin', 'feature')
  expect((await pushesSince(dir, {}, 0))!.pushes.map(p => p.paths)).toEqual([['mine.ts']])
  run(dir, '-c', 'user.name=x', 'merge', '-q', '--no-edit', 'origin/main')
  const last = change(dir, 'more.ts')
  push(dir)
  expect((await pushesSince(dir, {}, 0))!.pushes[0]).toEqual({ sha: last, paths: ['more.ts'] })
})

it('leaves out the first push of a whole repository, which nobody else can have yet', async () => {
  const dir = makeRepo({ 'a.ts': 'x', 'b.ts': 'x' })
  pushed(dir)
  expect((await pushesSince(dir, {}, 0))!.pushes).toEqual([])
  expect(await pushesSince(tempDir(), {}, 0)).toBeNull()
})
