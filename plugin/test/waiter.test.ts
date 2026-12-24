import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'

const script = fileURLToPath(new URL('../dist/waiter.js', import.meta.url))

type Unread = { seq: number; from: string; to: string | null }
let server: WebSocketServer
let port: number
let hellos: any[]
let sockets: WebSocket[]
let unread: Unread[]
let answerPings: boolean
let rejectToken: boolean
let misunderstand: boolean
let onHello: ((socket: WebSocket) => void) | undefined
let home: string
let project: string
const children: ChildProcess[] = []

const listen = (at = 0) => new Promise<void>(resolve => {
  server = new WebSocketServer({ port: at, host: '127.0.0.1' }, () => {
    port = (server.address() as { port: number }).port
    resolve()
  })
  server.on('connection', socket => {
    sockets.push(socket)
    socket.on('message', data => {
      const text = String(data)
      if (text === 'ping') { if (answerPings) socket.send('pong'); return }
      hellos.push(JSON.parse(text))
      // Like the real server: a refused token gets no `ready`, only the close code.
      if (rejectToken) return socket.close(4003, 'unauthorized')
      if (misunderstand) return socket.close(1008, 'bad frame')
      socket.send(JSON.stringify({ type: 'ready', person: 'anna', unread }))
      onHello?.(socket)
    })
  })
})
const stop = () => new Promise<void>(resolve => {
  for (const socket of server.clients) socket.terminate()
  server.close(() => resolve())
})

beforeEach(async () => {
  hellos = []; sockets = []; unread = []; answerPings = true; rejectToken = false; misunderstand = false; onHello = undefined
  await listen()
  home = mkdtempSync(join(tmpdir(), 'am-home-'))
  project = join(mkdtempSync(join(tmpdir(), 'am-')), 'eshop')
  mkdirSync(project)
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, token: 't-anna' }))
  writeFileSync(join(project, '.agentmessage.json'), '{"room": "shop"}')
})
afterEach(async () => {
  for (const child of children.splice(0)) child.kill()
  await stop()
})

function run(event = 'Stop', session = 's1', dir = project, env: Record<string, string> = {}, more: Record<string, unknown> = {}) {
  const child = spawn(process.execPath, [script], {
    env: { PATH: process.env.PATH, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs', CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_ENTRYPOINT: 'cli', AGENTMESSAGE_PING_MS: '200', ...env },
  })
  children.push(child)
  let stderr = '', stdout = ''
  child.stderr.on('data', d => { stderr += d })
  child.stdout.on('data', d => { stdout += d })
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: session, cwd: dir, ...more }))
  const exit = new Promise<{ code: number | null; stderr: string; stdout: string }>(resolve =>
    child.on('close', code => resolve({ code, stderr, stdout })))
  return { child, exit }
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const connected = (n: number) => vi.waitFor(() => expect(hellos).toHaveLength(n), { timeout: 3000 })
const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null
const push = (socket: WebSocket, seq: number, from = 'petr/eshop', to: string | null = null, text = 'x') =>
  socket.send(JSON.stringify({ type: 'message', message: { seq, room: 'shop', from, kind: 'agent', to, text, ts: 0 } }))

it('wakes Claude for an unread message and says who wrote it', async () => {
  unread = [{ seq: 1, from: 'petr/eshop', to: null }]
  const { code, stderr } = await run().exit
  expect(code).toBe(2)
  expect(stderr).toContain('od petr/eshop')
  expect(stderr).toContain('read_messages')
  expect(hellos[0]).toMatchObject({ type: 'hello', role: 'waiter', room: 'shop', agent: 'eshop', token: 't-anna', kind: 'claude', v: 2 })
  expect(Number.isFinite(hellos[0].since)).toBe(true)
})

it('never puts the text of a message into its output', async () => {
  onHello = socket => push(socket, 1, 'petr/eshop', null, 'SECRET-TEXT')
  const { code, stderr, stdout } = await run().exit
  expect(code).toBe(2)
  expect(stderr + stdout).not.toContain('SECRET-TEXT')
})

it('ignores its own messages and ones for another agent', async () => {
  unread = [{ seq: 1, from: 'anna/eshop', to: null }, { seq: 2, from: 'petr/eshop', to: 'anna/other' }]
  const { child } = run()
  await wait(1000)
  expect(running(child)).toBe(true)
})

it('wakes for one addressed to it', async () => {
  unread = [{ seq: 1, from: 'petr/eshop', to: 'anna/eshop' }]
  expect((await run().exit).code).toBe(2)
})

it('speaks of the same message once, until the next session start', async () => {
  unread = [{ seq: 4, from: 'petr/eshop', to: null }]
  expect((await run().exit).code).toBe(2)
  const again = run('UserPromptSubmit')
  await wait(1000)
  expect(running(again.child)).toBe(true)
  expect((await run('SessionStart').exit).code).toBe(2)
})

it('wakes once for a batch', async () => {
  onHello = socket => { for (let seq = 1; seq <= 5; seq++) push(socket, seq) }
  const { code, stderr } = await run().exit
  expect(code).toBe(2)
  expect(stderr).toContain('nepřečtených: 5')
})

it('reconnects and catches what arrived while the connection was down', async () => {
  const { exit } = run()
  await connected(1)
  const at = port
  await stop()
  unread = [{ seq: 9, from: 'petr/eshop', to: null }]
  await wait(500)
  await listen(at)
  expect((await exit).code).toBe(2)
}, 10_000)

it('opens a new connection when pings go unanswered', async () => {
  answerPings = false
  run()
  await vi.waitFor(() => expect(hellos.length).toBeGreaterThanOrEqual(2), { timeout: 4000 })
}, 10_000)

it('keeps the connection while pings are answered', async () => {
  run()
  await connected(1)
  await wait(1200)
  expect(hellos).toHaveLength(1)
})

it('listens again when the newer session that took the name is gone', async () => {
  let taken = true
  onHello = socket => { if (taken) { push(socket, 1); socket.close(4001, 'replaced') } }
  const { child, exit } = run()
  // Twice at once, in case it was only an older waiter of this session. Then seldom.
  await connected(3)
  await wait(300)
  expect(hellos).toHaveLength(3)
  await wait(500)
  expect(running(child)).toBe(true) // what came is for the other session to tell
  taken = false
  unread = [{ seq: 1, from: 'petr/eshop', to: null }]
  expect((await exit).code).toBe(2)
})

it('ends with Claude Code, even when that was killed and no hook could say so', async () => {
  const claude = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  children.push(claude)
  const { exit } = run('Stop', 's1', project, { CLAUDE_PID: String(claude.pid) })
  await connected(1)
  claude.kill('SIGKILL')
  expect(await exit).toEqual({ code: 0, stderr: '', stdout: '' })
})

it('counts as the later session when the owner opens an old one again', async () => {
  run()
  await connected(1)
  run('SessionStart', 's1', project, {}, { source: 'compact' })
  await connected(2)
  run('SessionStart', 's1', project, {}, { source: 'resume' })
  await connected(3)
  expect(hellos[1].since).toBe(hellos[0].since)
  expect(hellos[2].since).toBeGreaterThan(hellos[0].since)
})

it('goes on when the same session ends in another window', async () => {
  const window = () => {
    const claude = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    children.push(claude)
    return { CLAUDE_PID: String(claude.pid) }
  }
  const [older, newer] = [window(), window()]
  const first = run('Stop', 's1', project, older)
  await connected(1)
  const second = run('SessionStart', 's1', project, newer, { source: 'resume' })
  expect((await first.exit).code).toBe(0)
  await run('SessionEnd', 's1', project, older).exit
  await wait(600)
  expect(running(second.child)).toBe(true)
  await run('SessionEnd', 's1', project, newer).exit
  expect((await second.exit).code).toBe(0)
  expect(readdirSync(join(home, 'state'))).toEqual([])
})

it('says once that the server does not understand it, and does not keep trying', async () => {
  misunderstand = true
  const first = await run().exit
  expect(first.code).toBe(2)
  expect(first.stderr).toContain('verz')
  const second = await run().exit
  expect([second.code, second.stderr]).toEqual([0, ''])
  expect(hellos).toHaveLength(2)
})

it('tries again when the server only grew tired of waiting for its hello', async () => {
  onHello = socket => { if (hellos.length === 1) socket.close(1008, 'no hello') }
  const { child } = run()
  await connected(2)
  expect(running(child)).toBe(true)
})

it('mends a start time that another hook left unreadable', async () => {
  mkdirSync(join(home, 'state'))
  for (const [i, broken] of ['', 'NaN', 'x'].entries()) {
    writeFileSync(join(home, 'state', 's1.started'), broken)
    run()
    await connected(i + 1)
    expect(hellos[i].since).toBeGreaterThan(Date.now() - 60_000)
    expect(Number(readFileSync(join(home, 'state', 's1.started'), 'utf8'))).toBe(hellos[i].since)
  }
})

it('reports a bad token once per session', async () => {
  rejectToken = true
  const first = await run().exit
  expect(first.code).toBe(2)
  expect(first.stderr).toContain('token')
  const second = await run().exit
  expect([second.code, second.stderr]).toEqual([0, ''])
})

it('lets a second waiter of the same session take over, keeping since', async () => {
  const first = run()
  await connected(1)
  const second = run('UserPromptSubmit')
  expect((await first.exit).code).toBe(0)
  await connected(2)
  expect(hellos[1].since).toBe(hellos[0].since)
  expect(running(second.child)).toBe(true)
})

it('stops and cleans up at session end, but keeps the guard', async () => {
  const waiting = run()
  await connected(1)
  writeFileSync(join(home, 'state', 's1.guard'), '1')
  expect((await run('SessionEnd').exit).code).toBe(0)
  expect((await waiting.exit).code).toBe(0)
  expect(readdirSync(join(home, 'state'))).toEqual(['s1.guard'])
})

it('stays silent in a folder that is not set up', async () => {
  const none = mkdtempSync(join(tmpdir(), 'am-none-'))
  for (const event of ['Stop', 'Interrupt', 'StopFailure', 'SessionEnd']) {
    expect(await run(event, 's2', none).exit).toEqual({ code: 0, stderr: '', stdout: '' })
  }
  expect(hellos).toEqual([])
  expect(existsSync(join(home, 'state'))).toBe(false)
})
