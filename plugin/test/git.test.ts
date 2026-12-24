import { existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { branch, changedFiles, git, position, repository, stamp, unpushedFiles } from '../src/git'
import { commit, makeRepo, pushed, put, run, tempDir } from './repo'

afterEach(() => vi.unstubAllEnvs())

it('never runs the file system monitor a repository asks for', async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  const trap = join(dir, '.git', 'trapped')
  run(dir, 'config', 'core.fsmonitor', `touch '${trap}'; false`)
  run(dir, 'status') // the trap works
  expect(existsSync(trap)).toBe(true)
  const { rmSync } = await import('node:fs')
  rmSync(trap)
  put(dir, { 'b.ts': 'y' })
  expect(await changedFiles(dir)).toEqual([{ state: '??', path: 'b.ts' }])
  await stamp(dir)
  expect(existsSync(trap)).toBe(false)
})

it('looks at the folder it was given, whatever GIT_DIR says', async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  vi.stubEnv('GIT_DIR', join(makeRepo({ 'b.ts': 'x' }), '.git'))
  expect((await git(dir, ['ls-files'])).out).toBe('a.ts\n')
})

it('tells a failure from an answer, and says when the output was cut', async () => {
  const dir = makeRepo({ 'a.ts': 'x'.repeat(5000) })
  expect(await git(tempDir(), ['status'])).toMatchObject({ code: 128, cut: false })
  expect(await git(dir, ['show', 'HEAD:a.ts'], 100)).toMatchObject({ code: 0, cut: true })
  vi.stubEnv('PATH', '/nonexistent')
  expect(await git(dir, ['status'])).toMatchObject({ code: -1, out: '' })
})

it('does not take a folder for part of a repository whose files are elsewhere', async () => {
  const dir = makeRepo({ 'a.ts': 'x', 'sub/b.ts': 'x' })
  expect(await repository(dir)).toMatchObject({ root: dir })
  expect(await repository(join(dir, 'sub'))).toMatchObject({ root: dir })
  expect(await repository(tempDir())).toBeNull()
  run(dir, 'config', 'core.worktree', tempDir())
  expect(await repository(dir)).toBeNull()
})

it('lists changed files one path each, whatever their names', async () => {
  const dir = makeRepo({ 'old name.ts': 'x\ny\nz\n', 'a.ts': 'x' })
  run(dir, 'mv', 'old name.ts', 'new\nname.ts')
  put(dir, { 'a.ts': 'changed', 'deep/žluť.ts': 'x' })
  const files = (await changedFiles(dir))!
  expect(files.map(f => f.path).sort()).toEqual(['a.ts', 'deep/žluť.ts', 'new\nname.ts', 'old name.ts'])
  expect(files.find(f => f.path === 'a.ts')!.state).toBe('M')
})

it('looks no further than the folder it was given, and hides new files when the owner does', async () => {
  const dir = makeRepo({ 'a.ts': 'x', 'app/b.ts': 'x' })
  pushed(dir)
  put(dir, { 'letter.pdf': 'x', 'app/c.ts': 'x', 'a.ts': 'y' })
  commit(dir, 'second')
  put(dir, { 'payroll.xlsx': 'x', 'app/d.ts': 'x' })
  const app = join(dir, 'app')
  run(dir, 'config', 'diff.relative', 'true')
  expect(await changedFiles(app)).toEqual([{ state: '??', path: 'app/d.ts' }])
  expect((await unpushedFiles(app))!.sort()).toEqual(['app/c.ts', 'app/d.ts'])
  expect(await stamp(app)).toMatchObject({ unpushed: 2 })
  run(dir, 'config', 'status.showUntrackedFiles', 'no')
  expect(await changedFiles(app)).toEqual([])
})

it('does not take a folder of the repository for a repository itself', async () => {
  // As it can come with a commit, with settings of its own that name programs to run.
  const dir = makeRepo({ 'vendor/HEAD': 'ref: refs/heads/main\n', 'vendor/objects/.k': '', 'vendor/refs/.k': '', 'vendor/config': '[core]\nrepositoryformatversion = 0\nbare = false\nworktree = .\n' })
  expect(await repository(join(dir, 'vendor'))).toBeNull()
  // A checkout of a bare repository is no such trick.
  const bare = tempDir()
  run(bare, 'clone', '-q', '--bare', dir, '.')
  const tree = join(tempDir(), 'tree')
  run(bare, 'worktree', 'add', '-q', tree, 'main')
  expect(await repository(tree)).toMatchObject({ root: tree })
})

it('counts files of commits on no remote together with those not committed', async () => {
  const dir = makeRepo({ 'a.ts': 'x', 'b.ts': 'x' })
  expect(await unpushedFiles(dir)).toBeNull() // there is no remote to compare with
  expect(await position(dir)).toBeNull()
  expect(await stamp(dir)).toEqual({ branch: 'main', sha: run(dir, 'rev-parse', 'HEAD').trim().slice(0, 12) })
  pushed(dir)
  expect(await unpushedFiles(dir)).toEqual([])
  expect(await stamp(dir)).toMatchObject({ branch: 'main', pushed: true })
  expect(await stamp(dir)).not.toHaveProperty('unpushed')
  put(dir, { 'b.ts': 'y', 'c.ts': 'x' })
  commit(dir, 'second')
  put(dir, { 'c.ts': 'y', 'd.ts': 'x' })
  expect((await unpushedFiles(dir))!.sort()).toEqual(['b.ts', 'c.ts', 'd.ts'])
  expect(await position(dir)).toEqual({ ahead: 1, behind: 0 })
  expect(await stamp(dir)).toMatchObject({ pushed: false, unpushed: 3 })
})

it('has no branch when none is checked out, and leaves out a name the server would refuse', async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  run(dir, 'checkout', '-q', '-b', 'větev')
  expect(await branch(dir)).toBe('větev')
  expect(await stamp(dir)).not.toHaveProperty('branch')
  run(dir, 'checkout', '-q', '--detach')
  expect(await branch(dir)).toBeNull()
  expect(await stamp(tempDir())).toBeUndefined()
})

it('does not check signatures, which would run a program the repository names', async () => {
  const dir = makeRepo({ 'a.ts': 'x' })
  pushed(dir)
  const trap = join(realpathSync(dir), '.git', 'trapped')
  put(dir, { '.git/gpg.sh': `#!/bin/sh\ntouch '${trap}'\n` })
  const { chmodSync } = await import('node:fs')
  chmodSync(join(dir, '.git/gpg.sh'), 0o755)
  // A commit that carries a signature, made by hand.
  const raw = run(dir, 'cat-file', 'commit', 'HEAD').replace(/\n\n/, '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n')
  put(dir, { '.git/raw': raw })
  run(dir, 'update-ref', 'HEAD', run(dir, 'hash-object', '-t', 'commit', '-w', '.git/raw').trim())
  run(dir, 'config', 'gpg.program', join(dir, '.git/gpg.sh'))
  run(dir, 'config', 'log.showSignature', 'true')
  run(dir, 'log', '-1')
  expect(existsSync(trap)).toBe(true)
  const { rmSync } = await import('node:fs')
  rmSync(trap)
  await stamp(dir)
  await unpushedFiles(dir)
  expect(existsSync(trap)).toBe(false)
})
