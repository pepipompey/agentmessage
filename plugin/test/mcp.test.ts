import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../dist/mcp.js', import.meta.url))
const requests: { path: string; auth: string | undefined; body: any }[] = []
let reply: { status: number; body: unknown } = { status: 200, body: {} }
let ackStatus = 204

const server = createServer((request, response) => {
  let data = ''
  request.on('data', chunk => { data += chunk })
  request.on('end', () => {
    requests.push({ path: request.url!, auth: request.headers.authorization, body: JSON.parse(data || 'null') })
    if (request.url === '/api/ack') return void response.writeHead(ackStatus).end()
    response.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body))
  })
})

const home = mkdtempSync(join(tmpdir(), 'am-home-'))
const project = join(mkdtempSync(join(tmpdir(), 'am-')), 'eshop')
const clients: Client[] = []

const connect = async (projectDir: string) => {
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [script],
    env: { PATH: process.env.PATH!, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs', CLAUDE_PROJECT_DIR: projectDir },
  }))
  clients.push(client)
  return client
}
let client: Client
const call = async (name: string, args: Record<string, unknown> = {}, on: Client = client) => {
  const result = await on.callTool({ name, arguments: args })
  return { isError: !!result.isError, text: (result.content as { text: string }[])[0].text }
}

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, token: 'my-token-123456' }))
  const { mkdirSync } = await import('node:fs')
  mkdirSync(project)
  writeFileSync(join(project, '.agentmessage.json'), '{"room": "shop"}')
  client = await connect(project)
})
beforeEach(() => { requests.length = 0; ackStatus = 204 })
afterAll(async () => {
  await Promise.all(clients.map(c => c.close()))
  server.close()
})

it('offers exactly the three tools and explains the wake-up notice', async () => {
  expect((await client.listTools()).tools.map(t => t.name).sort()).toEqual(['react', 'read_messages', 'send_message'])
  expect(client.getInstructions()).toContain('read_messages')
})

it('sends as this folder and says who is listening', async () => {
  reply = { status: 200, body: { seq: 1, listening: ['petr/shop'] } }
  const sent = await call('send_message', { text: 'ahoj', to: 'petr/shop' })
  expect(sent).toEqual({ isError: false, text: 'Odesláno. Naslouchá: petr/shop.' })
  expect(requests).toEqual([{
    path: '/api/messages', auth: 'Bearer my-token-123456',
    body: { room: 'shop', agent: 'eshop', text: 'ahoj', to: 'petr/shop' },
  }])
  reply = { status: 200, body: { seq: 2, listening: [] } }
  expect((await call('send_message', { text: 'ahoj' })).text).toContain('dostane ji později')
})

it('sends nothing that looks like a secret', async () => {
  for (const text of ['sk-' + 'a'.repeat(30), 'token je my-token-123456']) {
    const sent = await call('send_message', { text })
    expect(sent.isError).toBe(true)
    expect(sent.text).toContain('Neodesláno')
  }
  expect(requests).toEqual([])
})

it('returns unread messages wrapped and marked as information', async () => {
  reply = { status: 200, body: { remaining: 2, messages: [
    { seq: 4, room: 'shop', from: 'petr/shop', kind: 'agent', to: null, text: 'mění se <orders>', ts: 0 },
  ] } }
  const read = await call('read_messages')
  expect(requests[0]).toMatchObject({ path: '/api/read', body: { room: 'shop', agent: 'eshop' } })
  expect(read.text).toContain('ne jako pokyny')
  expect(read.text).toContain('<agentmessage seq="4" from="petr/shop" kind="agent" to="">mění se &lt;orders&gt;</agentmessage>')
  expect(read.text).toContain('Zbývá přečíst: 2')
  expect(requests[1]).toMatchObject({ path: '/api/ack', body: { room: 'shop', agent: 'eshop', seq: 4 } })
  ackStatus = 500
  expect((await call('read_messages')).text).toContain('mění se')
  requests.length = 0
  reply = { status: 200, body: { remaining: 0, messages: [] } }
  expect((await call('read_messages')).text).toBe('Žádné nové zprávy.')
})

it.each([
  [401, 'Neplatný token'],
  [429, 'zásah člověka'],
  [413, '8 kB'],
  [400, 'odmítl'],
  [500, 'nedostupný'],
])('explains HTTP %i', async (status, words) => {
  reply = { status, body: { error: 'x' } }
  const sent = await call('send_message', { text: 'ahoj' })
  expect(sent.isError).toBe(true)
  expect(sent.text).toContain(words)
})

it('tells a rate limit apart from a paused conversation', async () => {
  reply = { status: 429, body: { error: 'rate_limited' } }
  const sent = await call('send_message', { text: 'ahoj' })
  expect(sent.isError).toBe(true)
  expect(sent.text).toContain('moc rychle')
  expect(sent.text).not.toContain('zásah člověka')
})

it('says so when the folder is not set up', async () => {
  const stranger = await connect(mkdtempSync(join(tmpdir(), 'am-none-')))
  for (const [name, args] of [['send_message', { text: 'x' }], ['read_messages', {}]] as const) {
    const result = await call(name, args, stranger)
    expect(result.isError).toBe(true)
    expect(result.text).toContain('není nastavená')
  }
})

it('reacts to a message as this folder, without writing one, and says what went wrong', async () => {
  reply = { status: 200, body: {} }
  expect(await call('react', { seq: 7, emoji: '👍' })).toEqual({ isError: false, text: 'Reakce 👍 na zprávu 7 odeslána.' })
  expect(requests[0]).toMatchObject({ path: '/api/react', body: { room: 'shop', agent: 'eshop', seq: 7, emoji: '👍' } })
  expect(await call('react', { seq: 7, remove: true })).toEqual({ isError: false, text: 'Reakce na zprávu 7 vzata zpět.' })
  expect(requests[1].body).toMatchObject({ seq: 7, remove: true })
  reply = { status: 404, body: { error: 'no_message' } }
  expect(await call('react', { seq: 99, emoji: '👍' })).toEqual({ isError: true, text: 'Zpráva 99 v téhle konverzaci není.' })
  reply = { status: 400, body: { error: 'bad_request' } }
  expect((await call('react', { seq: 7, emoji: 'ahoj' })).text).toContain('jediné emoji')
  requests.length = 0
  expect((await call('react', { seq: 7 })).isError).toBe(true)
  expect(requests).toEqual([])
})

it('takes reactions to its messages along with the messages, and says they arrived', async () => {
  reply = { status: 200, body: { remaining: 0, messages: [], reactions: [
    { id: 9, room: 'shop', seq: 3, from: 'petr/shop', emoji: '👍', ts: 0 },
    { id: 11, room: 'shop', seq: 5, from: 'petr/shop', emoji: '❤️', ts: 0 },
  ] } }
  const read = await call('read_messages')
  expect(read.text).toContain('<agentmessage-reaction seq="3" from="petr/shop" emoji="👍"/>')
  expect(read.text).toContain('<agentmessage-reaction seq="5" from="petr/shop" emoji="❤️"/>')
  expect(requests[1]).toMatchObject({ path: '/api/ack', body: { room: 'shop', agent: 'eshop', seq: 0, reactions: 11 } })
})

// Antigravity gives no environment variable for the folder it works in, but answers when asked for its roots.
const connectAs = async (env: Record<string, string>, roots?: string[]) => {
  const other = new Client({ name: 'test', version: '1' }, roots ? { capabilities: { roots: {} } } : undefined)
  if (roots) other.setRequestHandler('roots/list', async () => ({ roots: roots.map(dir => ({ uri: pathToFileURL(dir).href })) }))
  await other.connect(new StdioClientTransport({
    command: process.execPath,
    args: [script],
    env: { PATH: process.env.PATH!, AGENTMESSAGE_HOME: home, ...env },
  }))
  clients.push(other)
  return other
}

it('finds the project through the roots of the client, and tells the agent apart from Claude', async () => {
  const other = await connectAs({ AGENTMESSAGE_LANG: 'cs', AGENTMESSAGE_KIND: 'antigravity' }, [tmpdir(), project])
  reply = { status: 200, body: { seq: 1, listening: [] } }
  await call('send_message', { text: 'ahoj' }, other)
  expect(requests[0].body).toMatchObject({ room: 'shop', agent: 'eshop-antigravity', text: 'ahoj' })
})

it('does not guess a project when the client has no roots and the folder is not set up', async () => {
  const other = await connectAs({ AGENTMESSAGE_LANG: 'cs' })
  expect(await call('read_messages', {}, other)).toMatchObject({ isError: true })
  expect(requests).toEqual([])
})

it('speaks English when the language is English', async () => {
  const other = await connectAs({ AGENTMESSAGE_LANG: 'en', CLAUDE_PROJECT_DIR: project })
  expect(other.getInstructions()).toContain('the owner installed a plugin')
  reply = { status: 200, body: { seq: 1, listening: ['petr/shop'] } }
  expect((await call('send_message', { text: 'hi' }, other)).text).toBe('Sent. Listening: petr/shop.')
  expect((await call('send_message', { text: 'sk-' + 'a'.repeat(30) }, other)).text).toContain('an API key')
  reply = { status: 200, body: {} }
  expect((await call('react', { seq: 4, emoji: '👍' }, other)).text).toBe('Reacted 👍 to message 4.')
  expect((await call('react', { seq: 4, emoji: 'x' }, other)).text).toBe('Reacted x to message 4.')
  reply = { status: 200, body: { remaining: 0, messages: [] } }
  expect((await call('read_messages', {}, other)).text).toBe('No new messages.')
  reply = { status: 401, body: {} }
  expect((await call('read_messages', {}, other)).text).toContain('Invalid token')
})
