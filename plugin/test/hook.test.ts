import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'

const script = fileURLToPath(new URL('../dist/hook.js', import.meta.url))
type Unread = { seq: number; from: string; to: string | null }
let server: Server
let sockets: WebSocketServer
let url: string
let requests: { path: string; body: any }[]
let unread: Unread[]
let hellos: any[]
let onHello: ((socket: WebSocket) => void) | undefined
let home: string
let project: string

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = ''
    request.on('data', chunk => { data += chunk })
    request.on('end', () => {
      requests.push({ path: request.url!, body: JSON.parse(data) })
      if (request.url === '/api/read') {
        const messages = unread.map(u => ({ ...u, room: 'shop', kind: 'agent', text: 'x', ts: 0 }))
        return void response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ messages, remaining: 0 }))
      }
      response.writeHead(204).end()
    })
  })
  sockets = new WebSocketServer({ server })
  sockets.on('connection', socket => socket.on('message', data => {
    hellos.push(JSON.parse(String(data)))
    socket.send(JSON.stringify({ type: 'ready', person: 'anna', unread: [] }))
    onHello?.(socket)
  }))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => { sockets.close(); server.close() })
beforeEach(() => {
  requests = []
  unread = []
  hellos = []
  onHello = undefined
  home = mkdtempSync(join(tmpdir(), 'am-home-'))
  project = join(mkdtempSync(join(tmpdir(), 'am-')), 'eshop')
  mkdirSync(project)
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url, token: 't' }))
  writeFileSync(join(project, '.agentmessage.json'), '{"room": "shop"}')
})

/** Runs the hook the way each agent does: Antigravity names things in camelCase, Codex like Claude Code. */
const run = (kind: 'antigravity' | 'codex', event: string, more: Record<string, unknown> = {}, env: Record<string, string> = {}, dir = project) =>
  new Promise<string>(resolve => {
    const child = spawn(process.execPath, [script, kind], {
      env: { PATH: process.env.PATH, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs', AGENTMESSAGE_CHECK_MS: '0', AGENTMESSAGE_WAIT: '0.4', ...env },
    })
    let output = ''
    child.stdout.on('data', d => { output += d })
    child.on('close', code => { expect(code).toBe(0); resolve(output.trim()) })
    child.stdin.end(JSON.stringify(kind === 'antigravity'
      ? { hookEventName: event, conversationId: 'c1', cwd: dir, workspacePaths: [dir], ...more }
      : { hook_event_name: event, session_id: 's1', cwd: dir, ...more }))
  })
const agy = (event: string, more = {}, env = {}) => run('antigravity', event, more, env)
const codex = (event: string, more = {}, env = {}) => run('codex', event, more, env)
const states = () => requests.filter(r => r.path === '/api/status').map(r => r.body.state)
const sentJustNow = () => writeFileSync(join(home, 'state', 'sent.shop.eshop-antigravity'), String(Date.now()))
const markSentRecently = () => { mkdirSync(join(home, 'state'), { recursive: true }); sentJustNow() }

it('reports Antigravity as its own agent next to Claude, and answers with an empty object', async () => {
  expect(await agy('SessionStart')).toBe('{}')
  expect(requests[0]).toMatchObject({ path: '/api/status', body: { room: 'shop', agent: 'eshop-antigravity', state: 'online', kind: 'antigravity', v: 2 } })
})

it('says working once per turn however many times the model is called', async () => {
  await agy('PreInvocation', { invocationNum: 0 })
  await agy('PreInvocation', { invocationNum: 1 })
  await agy('Stop')
  await agy('PreInvocation', { invocationNum: 0 })
  expect(states()).toEqual(['working', 'online', 'working'])
})

it('tells Antigravity about unread messages before it calls the model, once for each', async () => {
  unread = [{ seq: 7, from: 'petr/web', to: null }]
  const first = JSON.parse(await agy('PreInvocation'))
  expect(first.injectSteps[0].systemMessage.systemMessage)
    .toBe('agentmessage: nepřečtené zprávy od petr/web (nepřečtených: 1). Zavolej nástroj read_messages.')
  expect(await agy('PreInvocation')).toBe('{}')
  unread = [{ seq: 8, from: 'petr/web', to: null }]
  expect(JSON.parse(await agy('PreInvocation')).injectSteps).toHaveLength(1)
})

it('does not count what was written to another agent', async () => {
  unread = [{ seq: 7, from: 'petr/web', to: 'petr/other' }, { seq: 8, from: 'petr/web', to: 'anna/eshop-antigravity' }]
  const notice = JSON.parse(await agy('PreInvocation')).injectSteps[0].systemMessage.systemMessage
  expect(notice).toContain('(nepřečtených: 1)')
  unread = [{ seq: 9, from: 'petr/web', to: 'petr/other' }]
  expect(await agy('PreInvocation')).toBe('{}')
})

it('keeps Antigravity going at the end of a turn when something is waiting', async () => {
  unread = [{ seq: 3, from: 'petr/web', to: null }]
  const out = JSON.parse(await agy('Stop'))
  expect(out).toEqual({ decision: 'continue', reason: 'agentmessage: nová zpráva od petr/web (nepřečtených: 1). Zavolej nástroj read_messages a odpověz.' })
  // Asked about again, it does not push the same message at the model a second time.
  expect(await agy('Stop')).toBe('{}')
  expect(states()).toEqual(['online'])
})

it('lets Antigravity stop at once when it is not waiting for an answer', async () => {
  const started = Date.now()
  expect(await agy('Stop', {}, { AGENTMESSAGE_WAIT: '30' })).toBe('{}')
  expect(Date.now() - started).toBeLessThan(5000)
  expect(hellos).toEqual([])
})

it('waits a short while for the answer after it wrote, and goes on when it comes', async () => {
  markSentRecently()
  onHello = socket => setTimeout(() => socket.send(JSON.stringify({ type: 'message', message: { seq: 5, room: 'shop', from: 'petr/web', kind: 'agent', to: 'anna/eshop-antigravity', text: 'x', ts: 0 } })), 100)
  const out = JSON.parse(await agy('Stop', {}, { AGENTMESSAGE_WAIT: '5' }))
  expect(out.decision).toBe('continue')
  expect(out.reason).toContain('petr/web')
  expect(hellos[0]).toMatchObject({ type: 'hello', role: 'waiter', room: 'shop', agent: 'eshop-antigravity', kind: 'antigravity', token: 't', v: 2 })
})

it('gives up waiting after the time it was given, and ignores what is for someone else', async () => {
  markSentRecently()
  onHello = socket => socket.send(JSON.stringify({ type: 'message', message: { seq: 5, room: 'shop', from: 'petr/web', kind: 'agent', to: 'petr/other', text: 'x', ts: 0 } }))
  expect(await agy('Stop', {}, { AGENTMESSAGE_WAIT: '0.4' })).toBe('{}')
})

it('sets Codex apart too, and talks to it the way Claude Code hooks do', async () => {
  expect(await codex('UserPromptSubmit')).toBe('')
  expect(requests[0]).toMatchObject({ body: { room: 'shop', agent: 'eshop-codex', state: 'working', kind: 'codex' } })
  expect(await codex('PermissionRequest')).toBe('')
  await codex('PostToolUse')
  await codex('Stop')
  await codex('SessionEnd')
  expect(states()).toEqual(['working', 'approval', 'working', 'online', 'offline'])
})

it('gives Codex its unread messages as context, and a reason to go on at the end of a turn', async () => {
  unread = [{ seq: 4, from: 'petr/web', to: null }]
  expect(JSON.parse(await codex('UserPromptSubmit'))).toEqual({
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'agentmessage: nepřečtené zprávy od petr/web (nepřečtených: 1). Zavolej nástroj read_messages.' },
  })
  unread = [{ seq: 5, from: 'petr/web', to: null }]
  expect(JSON.parse(await codex('Stop'))).toEqual({ decision: 'block', reason: 'agentmessage: nová zpráva od petr/web (nepřečtených: 1). Zavolej nástroj read_messages a odpověz.' })
})

it('says nothing, and asks nothing of the server, in a folder that is not set up', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'am-none-'))
  expect(await run('antigravity', 'PreInvocation', {}, {}, empty)).toBe('{}')
  expect(await run('codex', 'UserPromptSubmit', {}, {}, empty)).toBe('')
  expect(requests).toEqual([])
})

it('stays quiet when the server cannot be reached', async () => {
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url: 'http://127.0.0.1:9', token: 't' }))
  expect(await agy('PreInvocation')).toBe('{}')
  expect(await codex('Stop')).toBe('')
})

it('does not turn online by compacting', async () => {
  await codex('SessionStart', { source: 'compact' })
  await codex('SessionStart', { source: 'startup' })
  expect(states()).toEqual(['online'])
})
