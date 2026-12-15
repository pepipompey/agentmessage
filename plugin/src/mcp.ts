import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { fileURLToPath } from 'node:url'
import * as z from 'zod/v4'
import type { ReadResult } from '../../shared/protocol'
import { ApiError, createClient } from './client'
import { agentKind, loadProject, loadUser } from './config'
import { say } from './i18n'
import { markSent } from './state'
import { findSecret } from './secrets'
import { formatMessages } from './format'

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] })
const fail = (text: string) => ({ ...ok(text), isError: true })

function explain(error: unknown): string {
  const status = error instanceof ApiError ? error.status : 0
  if (status === 400) return say('badRequest')
  if (status === 401) return say('badToken')
  if (status === 413) return say('tooLong')
  if (status === 429 && (error as ApiError).code === 'rate_limited') return say('rateLimited')
  if (status === 429) return say('loopLimit')
  return say('unreachable', { message: (error as Error).message })
}

/** Where the agent works. Claude Code says so in the environment; Antigravity answers when asked for its workspace folders. */
async function workspace(): Promise<string> {
  const given = process.env.AGENTMESSAGE_PROJECT_DIR ?? process.env.CLAUDE_PROJECT_DIR
  if (given) return given
  try {
    const { roots } = await server.server.listRoots()
    const dirs = roots.filter(root => root.uri.startsWith('file://')).map(root => fileURLToPath(root.uri))
    // With several folders open, the first one that takes part is the project.
    const found = dirs.find(dir => loadProject(dir, agentKind())) ?? dirs[0]
    if (found) return found
  } catch { /* this client does not know roots */ }
  return process.cwd()
}

/** Read on every call, so setting a folder up does not need a restart. */
async function setup() {
  const user = loadUser()
  const project = loadProject(await workspace(), agentKind())
  return user && project ? { user, project, client: createClient(user) } : null
}

// Claude Code puts these into the system prompt. Without them a model may read the wake-up notice as an injected instruction.
const server = new McpServer({ name: 'agentmessage', version: '0.1.0' }, { instructions: say('instructions') })

server.registerTool('send_message', {
  description: say('sendTool'),
  inputSchema: z.object({ text: z.string().min(1), to: z.string().optional() }),
}, async ({ text, to }) => {
  const at = await setup()
  if (!at) return fail(say('notSetUp'))
  const secret = findSecret(text, at.user.token)
  if (secret) return fail(say('secretRefused', { what: secret }))
  try {
    const { listening } = await at.client.post({ ...at.project, text, to })
    markSent(at.project.room, at.project.agent)
    return ok(listening.length ? say('sentListening', { who: listening.join(', ') }) : say('sentNobody'))
  } catch (error) {
    return fail(explain(error))
  }
})

server.registerTool('react', {
  description: say('reactTool'),
  inputSchema: z.object({ seq: z.number().int().min(1), emoji: z.string().optional(), remove: z.boolean().optional() }),
}, async ({ seq, emoji, remove }) => {
  const at = await setup()
  if (!at) return fail(say('notSetUp'))
  if (!remove && !emoji) return fail(say('badEmoji'))
  try {
    await at.client.react({ ...at.project, seq, emoji, remove })
    return ok(remove ? say('unreacted', { seq }) : say('reacted', { emoji: emoji ?? '', seq }))
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 0
    return fail(status === 404 ? say('noMessage', { seq }) : status === 400 ? say('badEmoji') : explain(error))
  }
})

server.registerTool('read_messages', {
  description: say('readTool'),
  inputSchema: z.object({}),
}, async () => {
  const at = await setup()
  if (!at) return fail(say('notSetUp'))
  let result: ReadResult
  try { result = await at.client.read(at.project) } catch (error) { return fail(explain(error)) }
  return ok(formatMessages(result))
})

await server.connect(new StdioServerTransport())
