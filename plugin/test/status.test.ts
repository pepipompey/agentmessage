import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../dist/status.js', import.meta.url))
let server: Server
let url: string
let requests: { path: string; body: any }[]
let answer: number
let home: string
let project: string

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = ''
    request.on('data', chunk => { data += chunk })
    request.on('end', () => {
      requests.push({ path: request.url!, body: JSON.parse(data) })
      response.writeHead(answer).end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => { server.close() })
beforeEach(() => {
  requests = []
  answer = 204
  home = mkdtempSync(join(tmpdir(), 'am-home-'))
  project = join(mkdtempSync(join(tmpdir(), 'am-')), 'eshop')
  mkdirSync(project)
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url, token: 't' }))
  writeFileSync(join(project, '.agentmessage.json'), '{"room": "shop"}')
})

const hook = (event: string, more: Record<string, unknown> = {}, dir = project) => new Promise<string>(resolve => {
  const child = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs', CLAUDE_PROJECT_DIR: dir } })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.on('close', code => { expect(code).toBe(0); resolve(output) })
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: 's1', cwd: dir, ...more }))
})
const states = () => requests.map(r => r.body.state)

it('reports what the session is doing, saying nothing to Claude', async () => {
  expect(await hook('UserPromptSubmit')).toBe('')
  expect(requests[0]).toMatchObject({ path: '/api/status', body: { room: 'shop', agent: 'eshop', state: 'working', kind: 'claude' } })
  expect(Number.isFinite(requests[0].body.at)).toBe(true)
  // A permission hook that printed something could decide the request.
  expect(await hook('PermissionRequest')).toBe('')
  await hook('PostToolUse')
  await hook('Stop')
  expect(states()).toEqual(['working', 'approval', 'working', 'online'])
})

it('sends nothing after an ordinary tool', async () => {
  await hook('PostToolUse')
  await hook('UserPromptSubmit')
  await hook('PostToolUse')
  await hook('PostToolUseFailure')
  expect(states()).toEqual(['working'])
})

it('goes offline at session end, and does not turn online by compacting', async () => {
  await hook('SessionStart', { source: 'startup' })
  await hook('SessionStart', { source: 'compact' })
  await hook('SessionEnd')
  expect(states()).toEqual(['online', 'offline'])
})

it('stays silent in a folder that is not set up', async () => {
  await hook('UserPromptSubmit', {}, mkdtempSync(join(tmpdir(), 'am-none-')))
  expect(requests).toEqual([])
})

it('keeps quiet when the server refuses, and does not believe it was told', async () => {
  answer = 500
  await hook('PermissionRequest')
  await hook('PostToolUse')
  expect(states()).toEqual(['approval'])
})
