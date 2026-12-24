import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { commit, makeRepo, pushed, put, run } from './repo'

const script = fileURLToPath(new URL('../dist/work.js', import.meta.url))
let server: Server
let url: string
let requests: { path: string; body: any }[]
let answer: number
let delay: number
let home: string
let dir: string

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = ''
    request.on('data', chunk => { data += chunk })
    request.on('end', () => {
      requests.push({ path: request.url!, body: JSON.parse(data) })
      setTimeout(() => response.writeHead(answer).end(), delay)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => { server.close() })
beforeEach(() => {
  requests = []
  answer = 204
  delay = 0
  home = mkdtempSync(join(tmpdir(), 'am-home-'))
  configure({})
  dir = makeRepo({ '.agentmessage.json': '{"room": "shop"}', 'a.ts': 'x', 'b.ts': 'x' })
  pushed(dir)
})
const configure = (more: object) => writeFileSync(join(home, 'config.json'), JSON.stringify({ url, token: 't', ...more }))

const hook = (event: string, more: Record<string, unknown> = {}, env: Record<string, string> = {}) => new Promise<string>(resolve => {
  const child = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, HOME: home, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs', CLAUDE_PROJECT_DIR: dir, ...env } })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.stderr.on('data', d => { output += d })
  child.on('close', code => { expect(code).toBe(0); resolve(output) })
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: 's1', cwd: dir, ...more }))
})
const edited = (env = {}) => hook('PostToolUse', { tool_name: 'Edit' }, env)

it('reports changed files, committed or not, and says nothing to Claude', async () => {
  put(dir, { 'b.ts': 'y' })
  commit(dir, 'second')
  put(dir, { 'a.ts': 'y', 'src/new.ts': 'x' })
  expect(await hook('Stop')).toBe('')
  expect(requests).toEqual([{ path: '/api/work', body: { room: 'shop', agent: expect.stringMatching(/^am-repo-/), repo: expect.stringMatching(/^[0-9a-f]{16}$/), branch: 'main', open: ['a.ts', 'b.ts', 'src/new.ts'] } }])
})

it('says nothing of files outside the project, or of those Claude may not read', async () => {
  put(dir, { 'letter-to-lawyer.pdf': 'x', 'app/.agentmessage.json': '{"room": "shop"}', 'app/.claude/settings.json': '{"permissions":{"deny":["Read(private/**)"]}}' })
  commit(dir, 'second')
  run(dir, 'push', '-q')
  put(dir, { 'payroll.xlsx': 'x', 'app/a.ts': 'x', 'app/private/layoffs.md': 'x' })
  const app = { CLAUDE_PROJECT_DIR: join(dir, 'app') }
  await hook('Stop', {}, app)
  expect(requests[0].body.open).toEqual(['app/a.ts'])
  expect(requests[0].body.pushed.flatMap((p: any) => p.paths).sort()).toEqual(['app/.agentmessage.json', 'app/.claude/settings.json'])
  // A rule that cannot be understood could mean any of them.
  put(dir, { 'app/.claude/settings.json': '{"permissions":{"deny":["Read([a-c]*)"]}}', 'app/b.ts': 'x' })
  await hook('Stop', {}, app)
  await hook('Stop', {}, app)
  expect(requests.map(r => r.body.open)).toEqual([['app/a.ts'], []])
})

it('leaves out places for secrets, lock files and names the server would refuse', async () => {
  put(dir, { '.env.local': 'x', 'deploy/server.pem': 'x', 'pnpm-lock.yaml': 'x', 'app/Cargo.lock': 'x', 'go.sum': 'x', 'new\nline.ts': 'x', [`${'long/'.repeat(41)}a.ts`]: 'x', 'c:x.ts': 'x', 'ok.ts': 'x' })
  await hook('Stop')
  expect(requests[0].body.open).toEqual(['ok.ts'])
})

it('sends 200 files at most and counts the rest', async () => {
  put(dir, Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`f${String(i).padStart(3, '0')}.ts`, 'x'])))
  await hook('Stop')
  expect(requests[0].body.open).toHaveLength(200)
  expect(requests[0].body.more).toBe(5)
})

it('reports only when something changed, and again when the server did not take it', async () => {
  put(dir, { 'a.ts': 'y' })
  await hook('SessionStart')
  await hook('Stop')
  put(dir, { 'a.ts': 'z' }) // still the same list
  await hook('Stop')
  expect(requests).toHaveLength(1)
  put(dir, { 'b.ts': 'y' })
  answer = 500
  await hook('Stop')
  answer = 204
  await hook('Stop')
  await hook('Stop')
  expect(requests.map(r => r.body.open)).toEqual([['a.ts'], ['a.ts', 'b.ts'], ['a.ts', 'b.ts']])
  run(dir, 'checkout', '-q', '.')
  await hook('Stop')
  expect(requests.at(-1)!.body.open).toEqual([])
})

it('looks after an edit once a minute at most, and after no other tool', async () => {
  put(dir, { 'a.ts': 'y' })
  await hook('PostToolUse', { tool_name: 'Bash' })
  expect(requests).toEqual([])
  await edited()
  put(dir, { 'b.ts': 'y' })
  await edited()
  expect(requests).toHaveLength(1)
  await edited({ AGENTMESSAGE_WORK_MS: '1' })
  expect(requests).toHaveLength(2)
  put(dir, { 'c.ts': 'y' })
  await hook('Stop') // the end of a turn does not wait for the minute
  expect(requests).toHaveLength(3)
})

it('looks at once after a git command that moves the list', async () => {
  put(dir, { 'a.ts': 'y' })
  await edited()
  commit(dir, 'second')
  run(dir, 'push', '-q')
  const bash = (command: string) => hook('PostToolUse', { tool_name: 'Bash', tool_input: { command } })
  await bash('git status && echo push')
  expect(requests).toHaveLength(1)
  await bash("git commit -qam 'second' && git -C . push -q")
  expect(requests[1].body).toMatchObject({ open: [], pushed: [{ paths: ['a.ts'] }] })
})

it('reports a push once, with the commit it brought', async () => {
  put(dir, { 'a.ts': 'y', '.env': 'x', 'yarn.lock': 'x' })
  await hook('SessionStart')
  commit(dir, 'second')
  run(dir, 'push', '-q')
  answer = 500
  await hook('Stop')
  answer = 204
  await hook('Stop')
  const sha = run(dir, 'rev-parse', 'HEAD').trim()
  expect(requests.at(-1)!.body).toMatchObject({ open: [], pushed: [{ sha, paths: ['a.ts'] }] })
  put(dir, { 'b.ts': 'y' })
  await hook('Stop')
  expect(requests).toHaveLength(4)
  expect(requests[3].body).not.toHaveProperty('pushed')
})

it('names a file pushed twice with the newer commit only', async () => {
  for (const text of ['1', '2']) {
    put(dir, { 'a.ts': text, [`only${text}.ts`]: 'x' })
    commit(dir, text)
    run(dir, 'push', '-q')
  }
  await hook('Stop')
  expect(requests[0].body.pushed.map((p: any) => p.paths.sort())).toEqual([['a.ts', 'only2.ts'], ['only1.ts']])
})

it('waits for a report under way, so that the older one cannot arrive last', async () => {
  put(dir, { 'a.ts': 'y' })
  delay = 600
  const slow = hook('SessionStart')
  await new Promise(resolve => setTimeout(resolve, 400))
  put(dir, { 'b.ts': 'y' })
  const during = edited({ AGENTMESSAGE_WORK_MS: '1' })
  await Promise.all([slow, during, hook('Stop')])
  expect(requests.map(r => r.body.open)).toEqual([['a.ts'], ['a.ts', 'b.ts']])
  expect(readdirSync(join(home, 'state')).filter(name => /lock|tmp/.test(name))).toEqual([])
})

it('does not wait for a report whose hook was killed', async () => {
  put(dir, { 'a.ts': 'y' })
  await hook('SessionStart')
  const [report] = readdirSync(join(home, 'state'))
  const lock = join(home, 'state', `${report}.lock`)
  writeFileSync(lock, '')
  utimesSync(lock, Date.now() / 1000 - 60, Date.now() / 1000 - 60)
  put(dir, { 'b.ts': 'y' })
  await hook('Stop')
  expect(requests).toHaveLength(2)
  expect(existsSync(lock)).toBe(false)
})

it('reports nothing when the owner turned it off, and takes back what it said before', async () => {
  configure({ work: false })
  put(dir, { 'a.ts': 'y' })
  await hook('Stop')
  expect(requests).toEqual([])
  configure({})
  await hook('Stop')
  configure({ work: false })
  await hook('Stop')
  await hook('Stop')
  expect(requests.map(r => r.body.open)).toEqual([['a.ts'], []])
  expect(requests[1].body).not.toHaveProperty('branch')
})

it('reports nothing without an address everybody shares, outside a repository, or in a folder that is not set up', async () => {
  put(dir, { 'a.ts': 'y' })
  run(dir, 'remote', 'remove', 'origin')
  await hook('Stop')
  const plain = mkdtempSync(join(tmpdir(), 'am-plain-'))
  put(plain, { '.agentmessage.json': '{"room": "shop"}' })
  await hook('Stop', {}, { CLAUDE_PROJECT_DIR: plain })
  await hook('Stop', {}, { CLAUDE_PROJECT_DIR: mkdtempSync(join(tmpdir(), 'am-none-')) })
  expect(requests).toEqual([])
})

it('reports files not committed yet even when nothing was ever fetched', async () => {
  const fresh = makeRepo({ '.agentmessage.json': '{"room": "shop"}', 'a.ts': 'x' })
  run(fresh, 'remote', 'add', 'origin', 'https://github.com/org/shop')
  put(fresh, { 'n.ts': 'x' })
  await hook('Stop', {}, { CLAUDE_PROJECT_DIR: fresh })
  expect(requests[0].body.open).toEqual(['n.ts'])
  expect(JSON.stringify(readFileSync(join(home, 'state', readdirSync(join(home, 'state'))[0]), 'utf8'))).not.toContain('github')
})
