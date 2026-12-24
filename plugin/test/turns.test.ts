// When a waiter may wake the session: during a turn, in quiet hours, about open questions, and in `claude -p`.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import { startedByClaude } from '../src/print'

const script = fileURLToPath(new URL('../dist/waiter.js', import.meta.url))
let server: WebSocketServer
let hellos: any[]
let sockets: WebSocket[]
let ready: Record<string, unknown>
let home: string
let project: string
const children: ChildProcess[] = []

beforeEach(async () => {
  hellos = []; sockets = []; ready = {}
  await new Promise<void>(resolve => { server = new WebSocketServer({ port: 0, host: '127.0.0.1' }, resolve) })
  server.on('connection', socket => socket.on('message', data => {
    if (String(data) === 'ping') return socket.send('pong')
    hellos.push(JSON.parse(String(data)))
    sockets.push(socket)
    socket.send(JSON.stringify({ type: 'ready', person: 'anna', unread: [], ...ready }))
  }))
  home = mkdtempSync(join(tmpdir(), 'am-home-'))
  project = join(mkdtempSync(join(tmpdir(), 'am-')), 'eshop')
  mkdirSync(project)
  configure({})
  writeFileSync(join(project, '.agentmessage.json'), '{"room": "shop"}')
})
afterEach(async () => {
  for (const child of children.splice(0)) child.kill()
  for (const socket of server.clients) socket.terminate()
  await new Promise<void>(resolve => server.close(() => resolve()))
})

const configure = (more: object) =>
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, token: 't-anna', ...more }))

function run(event: string, more: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [script], {
    env: { PATH: process.env.PATH, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs', CLAUDE_PROJECT_DIR: project, CLAUDE_CODE_ENTRYPOINT: 'cli', AGENTMESSAGE_PING_MS: '200', ...env },
  })
  children.push(child)
  let output = ''
  child.stderr.on('data', d => { output += d })
  child.stdout.on('data', d => { output += d })
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: 's1', cwd: project, ...more }))
  const exit = new Promise<{ code: number | null; output: string }>(resolve => child.on('close', code => resolve({ code, output })))
  return { child, exit }
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const connected = (n: number) => vi.waitFor(() => expect(sockets).toHaveLength(n), { timeout: 3000 })
const asleep = async (waiter: { child: ChildProcess }, ms = 900) => { await wait(ms); expect(waiter.child.exitCode).toBeNull() }
const send = (frame: object) => sockets.at(-1)!.send(JSON.stringify(frame))
const push = (seq: number, more: object = {}) =>
  send({ type: 'message', message: { seq, room: 'shop', from: 'petr/web', kind: 'agent', to: null, text: 'SECRET-TEXT', ts: 0, ...more } })
const state = (name: string) => join(home, 'state', name)
/** The turn is over. After an ordinary one shared.js says so. */
const end = () => run('Interrupt', { source: 'system' }).exit
/** A session whose owner gave it something to do. */
async function atWork(env: Record<string, string> = {}, prompt = 'udělej to') {
  const waiter = run('UserPromptSubmit', { prompt }, env)
  await connected(1)
  return waiter
}

it('lets an ordinary message wait for the end of the turn, but not an urgent one', async () => {
  const waiter = await atWork()
  push(1)
  await asleep(waiter)
  push(2, { from: 'jana/api', urgent: true })
  push(3)
  const { code, output } = await waiter.exit
  expect(code).toBe(2)
  // All of them get read now, so all are counted; the name is of the one that could not wait.
  expect(output).toContain('od jana/api (nepřečtených: 3)')
})

it('lets a person step into a turn', async () => {
  const waiter = await atWork()
  push(1, { from: 'petr', kind: 'human' })
  expect((await waiter.exit).code).toBe(2)
})

it('does not take a wake-up for work the owner gave', async () => {
  const waiter = await atWork({}, '<task-notification>x</task-notification>')
  push(1)
  expect((await waiter.exit).code).toBe(2)
})

it('wakes for what was held as soon as the turn is over', async () => {
  const waiter = await atWork()
  push(1)
  await asleep(waiter)
  expect(await end()).toEqual({ code: 0, output: '' })
  expect((await waiter.exit).code).toBe(2)
  expect(sockets).toHaveLength(1) // the hook itself does not start to wait
})

it('leaves an agent alone that its owner has just stopped, except for what cannot wait', async () => {
  const env = { AGENTMESSAGE_STOPPED_MS: '2000' }
  const waiter = await atWork(env)
  push(1)
  await run('Interrupt', { source: 'user', reason: 'stop' }).exit
  await asleep(waiter, 1200)
  expect((await waiter.exit).code).toBe(2) // the owner went away without a word
  sockets = []
  const next = await atWork()
  await run('Interrupt', { source: 'user', reason: 'stop' }).exit
  push(2)
  await asleep(next)
  push(3, { urgent: true })
  expect((await next.exit).code).toBe(2)
  // The owner's next prompt is an ordinary turn again.
  sockets = []
  const last = await atWork()
  push(4)
  await asleep(last)
  await end()
  expect((await last.exit).code).toBe(2)
}, 15_000)

it('tells again what a failed turn lost, after a pause that grows', async () => {
  const env = { AGENTMESSAGE_FAILED_MS: '1200' }
  const failure = async () => {
    const at = Date.now()
    const { code, output } = await run('StopFailure', { error: 'rate_limit' }, env).exit
    expect(code).toBe(2)
    return { output, took: Date.now() - at }
  }
  ready = { unread: [{ seq: 1, from: 'petr/web', to: null }] }
  expect((await run('Stop', {}, env).exit).code).toBe(2)
  const first = await failure()
  expect(first.output).toContain('od petr/web')
  expect(first.took).toBeGreaterThan(1200)
  // Read, but the answer never came.
  ready = { open: [{ seq: 1, from: 'petr/web', owner: false }] }
  const second = await failure()
  expect(second.output).toContain('1 (petr/web)')
  expect(second.took).toBeGreaterThan(3600)
  // Once a turn went well the count starts anew.
  ready = {}
  const waiter = run('Stop', {}, env)
  await connected(4)
  push(2)
  expect((await waiter.exit).code).toBe(2)
  expect(existsSync(state('s1.failed'))).toBe(false)
}, 15_000)

it('holds everything while the API refuses, until the owner tries again', async () => {
  const waiter = await atWork()
  push(1, { urgent: true, from: 'petr', kind: 'human' })
  const failed = run('StopFailure')
  await connected(2)
  expect((await waiter.exit).code).toBe(0)
  push(1, { urgent: true })
  await asleep(failed)
  ready = { unread: [{ seq: 1, from: 'petr/web', to: null, urgent: true }] }
  expect((await run('UserPromptSubmit', { prompt: 'zkus to znovu' }).exit).code).toBe(2)
})

it('waits for the word that the turn is over, which a hook may refuse', async () => {
  await atWork()
  ready = { open: [{ seq: 1, from: 'petr/web', owner: false }] }
  const waiter = run('Stop')
  await connected(2)
  await asleep(waiter)
  await end()
  expect((await waiter.exit).output).toContain('1 (petr/web)')
})

it('hears again what came back with a restored conversation', async () => {
  const waiter = await atWork()
  push(1)
  await asleep(waiter, 300)
  send({ type: 'deleted', room: 'shop' })
  await end()
  await asleep(waiter)
  ready = { unread: [{ seq: 1, from: 'petr/web', to: null }] }
  send({ type: 'restored', room: 'shop' })
  expect((await waiter.exit).code).toBe(2)
  expect(hellos).toHaveLength(2)
})

it('hands what was held to the waiter that starts when the turn ends, and only that one wakes', async () => {
  const first = await atWork()
  push(1)
  await asleep(first)
  ready = { unread: [{ seq: 1, from: 'petr/web', to: null }] }
  const second = run('Stop')
  await connected(2)
  await end()
  expect((await second.exit).code).toBe(2)
  expect((await first.exit).code).toBe(0)
})

// The slower clock leaves time between a message and the moment the waiter would find out by itself that it was replaced.
it('leaves the waking to a newer waiter that took over a moment ago', async () => {
  const waiter = run('Stop', {}, { AGENTMESSAGE_PING_MS: '1000' })
  await connected(1)
  push(1)
  writeFileSync(state('s1.waiter.pid'), '1')
  expect(await waiter.exit).toEqual({ code: 0, output: '' })
  expect(existsSync(state('s1.notified'))).toBe(false)
})

it('does not fight a newer waiter for the name', async () => {
  const waiter = run('Stop', {}, { AGENTMESSAGE_PING_MS: '1000' })
  await connected(1)
  writeFileSync(state('s1.waiter.pid'), '1')
  sockets[0].close(4001, 'replaced')
  expect((await waiter.exit).code).toBe(0)
  await wait(300)
  expect(hellos).toHaveLength(1)
})

it('believes the server about what is unread after a lost connection', async () => {
  const waiter = await atWork()
  push(1)
  await asleep(waiter, 300)
  sockets[0].terminate()
  await connected(2)
  await end()
  await asleep(waiter)
})

it('does not wake for a message that was read during the turn', async () => {
  const waiter = await atWork()
  push(1)
  push(2)
  await asleep(waiter, 300)
  send({ type: 'read', room: 'shop', cursor: { agent: 'petr/web', initial: 0, seq: 2 } })
  send({ type: 'read', room: 'shop', cursor: { agent: 'anna/eshop', initial: 0, seq: 1 } })
  await end()
  expect((await waiter.exit).output).toContain('nepřečtených: 1')
  sockets = []
  const next = await atWork()
  push(3)
  await asleep(next, 300)
  send({ type: 'read', room: 'shop', cursor: { agent: 'anna/eshop', initial: 0, seq: 3 } })
  await end()
  await asleep(next)
})

it('stops believing in a turn that shows no sign of life', async () => {
  const waiter = await atWork({ AGENTMESSAGE_BUSY_MS: '1200' })
  push(1)
  await asleep(waiter, 500)
  expect((await waiter.exit).code).toBe(2)
})

it('goes on with the turn after compacting, not after a new start', async () => {
  await atWork()
  const compacted = run('SessionStart', { source: 'compact' })
  await connected(2)
  push(1)
  await asleep(compacted)
  ready = { unread: [{ seq: 1, from: 'petr/web', to: null }] }
  expect((await run('SessionStart', { source: 'resume' }).exit).code).toBe(2)
})

it('does not let a slow hook of the last turn end the one that began after it', async () => {
  await atWork()
  writeFileSync(state('s1.busy'), String(Date.now() + 60_000))
  await end()
  expect(existsSync(state('s1.busy'))).toBe(true)
  writeFileSync(state('s1.busy'), String(Date.now() - 1000))
  await end()
  expect(existsSync(state('s1.busy'))).toBe(false)
})

it('follows the owner who wants every message at once, or none during a turn', async () => {
  configure({ interrupt: 'all' })
  const every = await atWork()
  push(1)
  expect((await every.exit).code).toBe(2)
  configure({ interrupt: 'none' })
  sockets = []
  const none = await atWork()
  push(2, { urgent: true })
  push(3, { from: 'petr', kind: 'human' })
  await asleep(none)
  await end()
  expect((await none.exit).code).toBe(2)
})

it('wakes for nothing in quiet hours, and for what is unread once they are over', async () => {
  ready = { quiet: Date.now() + 2000, unread: [{ seq: 1, from: 'petr/web', to: null, urgent: true }], open: [{ seq: 1, from: 'petr/web', owner: false }] }
  const waiter = run('Stop')
  await connected(1)
  push(2, { from: 'petr', kind: 'human' })
  await asleep(waiter, 800)
  const { code, output } = await waiter.exit
  expect(code).toBe(2)
  expect(output).toContain('nepřečtených: 2')
  expect(Date.now()).toBeGreaterThan(ready.quiet as number)
})

it('hears of quiet that begins and ends while it waits', async () => {
  const waiter = run('Stop')
  await connected(1)
  send({ type: 'quiet', person: 'anna', until: Date.now() + 60_000 })
  push(1)
  await asleep(waiter)
  send({ type: 'quiet', person: 'anna', until: null })
  expect((await waiter.exit).code).toBe(2)
})

it('reminds of an unanswered question once, by its number and sender', async () => {
  const question = (seq: number, from: string) => ({ seq, room: 'shop', from, to: 'anna/eshop', text: 'SECRET-TEXT', ts: 0, owner: false })
  ready = { open: [question(4, 'petr/web'), question(5, 'jana/api')] }
  const { code, output } = await run('Stop').exit
  expect(code).toBe(2)
  expect(output).toContain('4 (petr/web), 5 (jana/api)')
  expect(output).toContain('reply_to')
  expect(output).not.toContain('SECRET-TEXT')
  sockets = []
  const again = run('Stop')
  await connected(1)
  await asleep(again)
  ready = { open: [question(5, 'jana/api'), question(9, 'petr/web')] }
  expect((await run('Stop').exit).output).toMatch(/9 \(petr\/web\)(?!.*jana)/)
})

it('reminds only when a turn has ended, and not of what was settled in the meantime', async () => {
  const question = { seq: 4, room: 'shop', from: 'petr/web', to: 'anna/eshop', text: 'x', ts: 0, owner: false }
  ready = { open: [question] }
  await asleep(run('UserPromptSubmit', { prompt: '<x>' }))
  ready = { open: [question], quiet: Date.now() + 1500 }
  sockets = []
  const waiter = run('Stop')
  await connected(1)
  send({ type: 'questions', room: 'shop', open: [{ ...question, owner: true }] })
  await asleep(waiter, 2300)
})

it("keeps a copy of the colleagues' files for the guard, as long as it is connected", async () => {
  const file = (agent: string, path: string) => ({ agent, repo: 'a'.repeat(16), path, state: 'open', at: 1 })
  ready = { work: [file('anna/other', 'mine.ts'), file('petr/web', 'theirs.ts')] }
  run('Stop')
  await connected(1)
  const copy = state('work.shop.eshop.json')
  const paths = () => JSON.parse(readFileSync(copy, 'utf8')).map((f: any) => f.path)
  await vi.waitFor(() => expect(paths()).toEqual(['theirs.ts']))
  utimesSync(copy, 1, 1)
  await vi.waitFor(() => expect(Date.now() - statSync(copy).mtimeMs).toBeLessThan(5000), { timeout: 3000 })
  send({ type: 'work', room: 'shop', files: [file('petr/web', 'new.ts')] })
  await vi.waitFor(() => expect(paths()).toEqual(['new.ts']))
  expect(readdirSync(join(home, 'state')).filter(name => name.endsWith('.tmp'))).toEqual([])
})

it('vouches for its files as soon as they look old, so that no new session clears them away', async () => {
  const waiter = run('Stop')
  await connected(1)
  const old = Date.now() / 1000 - 8 * 86_400
  for (const name of readdirSync(join(home, 'state'))) utimesSync(state(name), old, old)
  await vi.waitFor(() => expect(Date.now() - statSync(state('s1.waiter.pid')).mtimeMs).toBeLessThan(5000), { timeout: 3000 })
  run('SessionStart', { source: 'startup', session_id: 's2' })
  await connected(2)
  await asleep(waiter)
})

it('makes no copy when an older server says nothing about files', async () => {
  run('Stop')
  await connected(1)
  await wait(600)
  expect(existsSync(state('work.shop.eshop.json'))).toBe(false)
})

it('never holds up claude -p, which waits for every hook to end', async () => {
  ready = { unread: [{ seq: 1, from: 'petr/web', to: null }] }
  for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop']) {
    expect(await run(event, {}, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }).exit).toEqual({ code: 0, output: '' })
  }
  expect(hellos).toEqual([])
  expect(existsSync(join(home, 'state'))).toBe(false)
})

it('knows claude -p started from inside another session, whose name it inherits', async () => {
  const claude = (...args: string[]) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args])
    children.push(child)
    return { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_PID: String(child.pid) }
  }
  expect((await run('Stop', {}, claude('-p', 'ahoj')).exit).code).toBe(0)
  expect((await run('Stop', {}, claude('--print', '--output-format=json')).exit).code).toBe(0)
  expect(hellos).toEqual([])
  // An app that keeps the session open talks to it in a stream, and there waiting holds up nothing.
  run('Stop', {}, claude('-p', '--input-format', 'stream-json'))
  await connected(1)
})

it('takes a run without a terminal for claude -p only when another Claude Code started it', () => {
  const list = (terminal: string, parent: string) => `    1     0 ??       /sbin/launchd
   50     1 ??       /Applications/Claude.app/Contents/MacOS/Claude
   60    50 ??       /Users/a/Library/Application Support/Claude/claude.app/Contents/MacOS/claude
   70    ${parent} ??       /bin/zsh
   80    70 ${terminal}     claude
`
  expect(startedByClaude('80', list('??', '60'))).toBe(true)
  expect(startedByClaude('80', list('?', '60'))).toBe(true)
  expect(startedByClaude('80', list('ttys001', '60'))).toBe(false)
  expect(startedByClaude('80', list('??', '50'))).toBe(false)
  expect(startedByClaude('60', list('??', '60'))).toBe(false) // the desktop app's own session
  expect(startedByClaude('99', list('??', '60'))).toBe(false)
  expect(startedByClaude('70', '70 70 ?? zsh')).toBe(false)
})

it('clears away what sessions left behind long ago, except the mark that messages were read', async () => {
  mkdirSync(join(home, 'state'))
  const old = Date.now() / 1000 - 8 * 86_400
  const leave = (name: string, at = old) => { writeFileSync(state(name), 'x'); utimesSync(state(name), at, at) }
  for (const name of ['dead.started', 'dead.busy', 'dead.guard', 'work.shop.old.json', 'work.shop.old.json.77.tmp', 'sent.shop.old', 'alive.started']) leave(name)
  leave('alive.waiter.pid', Date.now() / 1000)
  run('SessionStart', { source: 'startup' })
  await connected(1)
  expect(readdirSync(join(home, 'state')).filter(name => !name.startsWith('s1.')).sort()).toEqual(['alive.started', 'alive.waiter.pid', 'dead.guard'])
})
