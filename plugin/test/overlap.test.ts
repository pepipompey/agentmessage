// The guard on a file that a colleague's agent has changed too.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, expect, it } from 'vitest'
import { repoId } from '../src/git'
import { agentSlug } from '../src/config'
import { commit, makeRepo, pushed, put, run, tempDir } from './repo'

const script = fileURLToPath(new URL('../dist/guard.js', import.meta.url))
let home: string
let dir: string
let copy: string
let repo: string

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'am-home-'))
  mkdirSync(join(home, 'state'))
  writeFileSync(join(home, 'config.json'), '{"url":"http://127.0.0.1:9","token":"t"}')
  dir = makeRepo({ '.agentmessage.json': '{"room": "shop"}', 'src/a.ts': 'x', 'src/b.ts': 'x' })
  pushed(dir)
  repo = (await repoId(dir))!
  copy = join(home, 'state', `work.shop.${agentSlug(dir)}.json`)
})
const others = (...files: object[]) => writeFileSync(copy, JSON.stringify(files.map(file => ({ agent: 'petr/web', repo, path: 'src/a.ts', state: 'open', at: Date.now() - 20 * 60_000, ...file }))))

const hook = (more: Record<string, unknown>, project = dir) => {
  const { stdout, stderr, status } = spawnSync(process.execPath, [script], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: project, permission_mode: 'default', ...more }),
    env: { PATH: process.env.PATH, HOME: home, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs', CLAUDE_PROJECT_DIR: project }, encoding: 'utf8',
  })
  expect([status, stderr]).toEqual([0, ''])
  return stdout ? JSON.parse(stdout).hookSpecificOutput : null
}
const edit = (file_path = join(dir, 'src/a.ts'), more = {}) => hook({ tool_name: 'Edit', tool_input: { file_path }, ...more })
const denied = (answer: any) => answer?.permissionDecision === 'deny'

it('stops the first edit of a file a colleague has changed, and lets the second through', () => {
  others({})
  const answer = edit()
  expect(answer.permissionDecision).toBe('deny')
  expect(answer.permissionDecisionReason).toContain('petr/web')
  expect(answer.permissionDecisionReason).toContain('20 min')
  expect(edit()).toBeNull()
  // Another session has not heard of it.
  expect(denied(edit(undefined, { session_id: 's2' }))).toBe(true)
})

it('covers writing and notebooks, and nothing else', () => {
  others({}, { path: 'n.ipynb' })
  for (const [i, call] of [{ tool_name: 'Write', tool_input: { file_path: join(dir, 'src/a.ts') } }, { tool_name: 'NotebookEdit', tool_input: { notebook_path: join(dir, 'n.ipynb') } }].entries())
    expect(denied(hook({ ...call, session_id: `w${i}` }))).toBe(true)
  for (const tool_name of ['Read', 'Bash']) expect(hook({ tool_name, tool_input: { file_path: join(dir, 'src/a.ts') } })).toBeNull()
})

it('says nothing about other files, other repositories and files of the same name elsewhere', () => {
  others({}, { path: 'b.ts' }, { path: 'src/b.ts', repo: '0'.repeat(16) })
  expect(edit(join(dir, 'src/b.ts'))).toBeNull()
  expect(edit(join(dir, 'other/src/a.ts'))).toBeNull()
  expect(edit(join(tempDir(), 'src/a.ts'))).toBeNull()
  expect(denied(edit('src/a.ts'))).toBe(true)
})

it('finds the file however the path to it is written, and in a worktree', () => {
  others({})
  const link = join(tempDir(), 'link')
  symlinkSync(dir, link)
  expect(denied(edit(join(link, 'src/../src/a.ts')))).toBe(true)
  const tree = join(tempDir(), 'tree')
  run(dir, 'worktree', 'add', '-q', tree, '-b', 'side')
  expect(denied(edit(join(tree, 'src/a.ts'), { session_id: 's2' }))).toBe(true)
  others({ path: 'new/deep/c.ts' })
  expect(denied(edit(join(dir, 'new/deep/c.ts')))).toBe(true)
})

it('warns of a pushed change only until it is here', () => {
  const start = run(dir, 'rev-parse', 'HEAD').trim()
  put(dir, { 'src/a.ts': 'y' })
  commit(dir, 'second')
  const sha = run(dir, 'rev-parse', 'HEAD').trim()
  others({ state: 'pushed', sha })
  expect(edit()).toBeNull()
  run(dir, 'reset', '-q', '--hard', start)
  expect(edit().permissionDecisionReason).toContain('odeslal')
  expect(edit()).toBeNull()
  // A commit that was never fetched is not here either.
  others({ state: 'pushed', sha: 'a'.repeat(40) })
  expect(denied(edit(undefined, { session_id: 's2' }))).toBe(true)
  for (const odd of [undefined, '--help', 'HEAD']) {
    others({ state: 'pushed', sha: odd })
    expect(edit()).toBeNull()
  }
})

it('stops the edits of one file at most once an hour for each person, whatever they report', () => {
  others({ state: 'pushed', sha: 'a'.repeat(40) })
  expect(denied(edit())).toBe(true)
  for (const more of [{ state: 'pushed', sha: 'b'.repeat(40) }, { state: 'open' }, { agent: 'petr/other' }]) {
    others(more)
    expect(edit()).toBeNull()
  }
  const warned = join(home, 'state', 's1.warned')
  const hourAgo = () => writeFileSync(warned, readFileSync(warned, 'utf8').replace(/\d+\]$/gm, `${Date.now() - 3_700_000}]`))
  hourAgo()
  others({ state: 'pushed', sha: 'a'.repeat(40) }) // said before
  expect(edit()).toBeNull()
  others({ state: 'pushed', sha: 'c'.repeat(40) })
  expect(denied(edit())).toBe(true)
  others({ agent: 'jana/api' })
  expect(denied(edit())).toBe(true)
})

it('knows a change that came by a squash or a rebase on the server', () => {
  const pushedAt = Date.now() - 5000
  run(dir, 'switch', '-qc', 'feat')
  put(dir, { 'src/a.ts': 'feature' })
  commit(dir, 'feat', 'petr@example.com')
  const sha = run(dir, 'rev-parse', 'HEAD').trim()
  run(dir, 'switch', '-q', 'main')
  put(dir, { 'src/a.ts': 'feature' })
  commit(dir, 'feat (#1)') // even merged by the owner, the content is the same
  put(dir, { 'src/a.ts': 'and more' })
  commit(dir, 'more')
  others({ state: 'pushed', sha, at: pushedAt })
  expect(edit()).toBeNull()
  // The branch is gone and its commit was never fetched.
  others({ state: 'pushed', sha: 'a'.repeat(40), at: pushedAt })
  expect(denied(edit())).toBe(true)
  put(dir, { 'src/a.ts': 'theirs' })
  commit(dir, 'feat (#2)', 'petr@example.com')
  expect(edit(undefined, { session_id: 's2' })).toBeNull()
  others({ state: 'pushed', sha: 'a'.repeat(40), at: Date.now() + 60_000 })
  expect(denied(edit(undefined, { session_id: 's2' }))).toBe(true)
})

it('names everybody at once', () => {
  others({}, { agent: 'jana/api' })
  const { permissionDecisionReason } = edit()
  expect(permissionDecisionReason).toContain('petr/web')
  expect(permissionDecisionReason).toContain('jana/api')
  expect(edit()).toBeNull()
})

it('does not believe a copy that nobody keeps fresh, or one it cannot read', () => {
  others({})
  const old = Date.now() / 1000 - 121
  utimesSync(copy, old, old)
  expect(edit()).toBeNull()
  writeFileSync(copy, '[{"path": 1}, null')
  expect(edit()).toBeNull()
  writeFileSync(copy, '[{"path": 1}, null]')
  expect(edit()).toBeNull()
})

it('lets the edit through when it could not remember that it warned', () => {
  others({})
  chmodSync(join(home, 'state'), 0o500)
  const answer = edit()
  chmodSync(join(home, 'state'), 0o700)
  expect(answer).toBeNull()
})

it('still asks the owner after messages were read', () => {
  writeFileSync(join(home, 'state', 's1.guard'), '1')
  others({})
  expect(denied(edit())).toBe(true)
  expect(edit().permissionDecision).toBe('ask')
  writeFileSync(copy, 'broken')
  expect(edit().permissionDecision).toBe('ask')
})

it('runs nothing a repository asks for', () => {
  others({})
  const trap = join(dir, '.git', 'trapped')
  run(dir, 'config', 'core.fsmonitor', `touch '${trap}'; false`)
  edit()
  expect(existsSync(trap)).toBe(false)
})
