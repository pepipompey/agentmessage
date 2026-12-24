import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import * as z from 'zod/v4'
import { ApiError, createClient } from './client'
import { agentKind, loadProject, loadUser, sharesWork } from './config'
import { formatMessages, formatRecall } from './format'
import { stamp } from './git'
import { say } from './i18n'
import { dependsOnPlugin, formatSent, formatWho } from './people'
import { projectState } from './project'
import { searchProject, type Answer } from './search'
import { findSecret } from './secrets'
import { markSent } from './state'

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] })
const fail = (text: string) => ({ ...ok(text), isError: true })
const give = ({ text, isError }: Answer) => isError ? fail(text) : ok(text)

function explain(error: unknown): string {
  const status = error instanceof ApiError ? error.status : 0
  if (status === 400) {
    const { code, known } = error as ApiError
    if (code === 'unknown_recipient') return known.length ? say('unknownRecipient', { who: known.join(', ') }) : say('unknownAlone')
    if (code === 'too_many_questions') return say('tooManyQuestions')
    return say(code === 'bad_reply' ? 'badReply' : 'badRequest')
  }
  if (status === 404) return say('oldServer')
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
  const dir = await workspace()
  const project = loadProject(dir, agentKind())
  return user && project ? { user, project, dir, client: createClient(user) } : null
}

/** Whether this folder certainly does not take part. A client that will name its folders only later is given the benefit of the doubt. */
function elsewhere(): boolean {
  const dir = process.env.AGENTMESSAGE_PROJECT_DIR ?? process.env.CLAUDE_PROJECT_DIR
  return dir !== undefined && !(loadUser() && loadProject(dir, agentKind()))
}

// Claude Code puts these into the system prompt. Without them a model may read the wake-up notice as an injected instruction.
// In a folder that is not set up they would only take up room.
const server = new McpServer({ name: 'agentmessage', version: '0.1.0' }, elsewhere() ? {} : { instructions: say('instructions') })

server.registerTool('send_message', {
  description: say('sendTool'),
  inputSchema: z.object({
    text: z.string().min(1), to: z.string().optional(),
    urgent: z.boolean().optional(), ask: z.boolean().optional(), reply_to: z.number().int().min(1).optional(),
  }),
}, async ({ text, to, urgent, ask, reply_to: replyTo }) => {
  const at = await setup()
  if (!at) return fail(say('notSetUp'))
  const secret = findSecret(text, at.user.token)
  if (secret) return fail(say('secretRefused', { what: secret }))
  if ((urgent || ask) && !to) return fail(say('needsTo'))
  const git = sharesWork() ? await stamp(at.dir) : undefined
  try {
    const result = await at.client.post({ ...at.project, text, to, id: randomUUID(), urgent, ask, replyTo, git })
    markSent(at.project.room, at.project.agent)
    // The message is there. Without knowing the plugins the answer is only less exact.
    const members = dependsOnPlugin(result) ? (await at.client.who(at.project, 3_000).catch(() => null))?.members : []
    return ok(formatSent(result, { urgent, ask, replyTo }, members))
  } catch (error) {
    // No answer does not mean that nothing happened.
    return fail(error instanceof ApiError && error.unanswered ? say('sendUnknown', { message: error.message }) : explain(error))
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
  inputSchema: z.object({ last: z.number().int().min(1).max(20).optional(), query: z.string().trim().min(2).max(200).optional() }),
}, async ({ last, query }) => {
  const at = await setup()
  if (!at) return fail(say('notSetUp'))
  try {
    return ok(last || query ? formatRecall(await at.client.recall({ ...at.project, last, query })) : formatMessages(await at.client.read(at.project)))
  } catch (error) {
    return fail(explain(error))
  }
})

server.registerTool('who', { description: say('whoTool'), inputSchema: z.object({}) }, async () => {
  const at = await setup()
  if (!at) return fail(say('notSetUp'))
  try { return ok(formatWho(await at.client.who(at.project))) } catch (error) { return fail(explain(error)) }
})

// These two never ask the server. They still work only where the owner set the plugin up.
server.registerTool('search_project', {
  description: say('searchTool'),
  inputSchema: z.object({ text: z.string().min(1).max(1000), path: z.string().max(1000).optional(), regex: z.boolean().optional() }),
}, async what => {
  const at = await setup()
  return at ? give(await searchProject(at.dir, what)) : fail(say('notSetUp'))
})

server.registerTool('project_state', { description: say('stateTool'), inputSchema: z.object({}) }, async () => {
  const at = await setup()
  return at ? give(await projectState(at.dir)) : fail(say('notSetUp'))
})

await server.connect(new StdioServerTransport())
