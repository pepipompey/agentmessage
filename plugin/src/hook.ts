// The hook for agents other than Claude Code. `node hook.js antigravity|codex`, once for every event the agent has.
// Codex has the hooks of Claude Code and speaks snake_case; Antigravity has its own events and speaks camelCase.
// Never fails and never blocks for long: a hook that did would hold up the owner's agent.
import { readFileSync } from 'node:fs'
import { KINDS, PROTOCOL, type Status } from '../../shared/protocol'
import { createClient } from './client'
import { agentKind, loadProject } from './config'
import { loadUser } from './config'
import { say } from './i18n'
import { forMe, waitForReply, type Found } from './reply'
import { lastSent, readState, removeState, writeState } from './state'

type Payload = {
  hook_event_name?: string; hookEventName?: string
  session_id?: string; conversationId?: string
  cwd?: string; workspacePaths?: string[]
  source?: string
}

const kind = KINDS.find(k => k === process.argv[2]) ?? agentKind()
const antigravity = kind === 'antigravity'
// Only while a conversation is going on does the end of a turn wait for the other side.
const EXCHANGE_MS = 180_000
const CHECK_MS = Number(process.env.AGENTMESSAGE_CHECK_MS ?? 5_000)
const WAIT_MS = Number(process.env.AGENTMESSAGE_WAIT ?? 90) * 1000

const STATE_AFTER: Record<string, Status> = {
  SessionStart: 'online', UserPromptSubmit: 'working', PreInvocation: 'working', PermissionRequest: 'approval', Stop: 'online', SessionEnd: 'offline',
}

/** What the agent is given before it answers: as a system message in Antigravity, as context in Codex. */
const notice = (text: string) => antigravity
  ? { injectSteps: [{ systemMessage: { systemMessage: text } }] }
  : { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }
/** What sends it back to work when it was about to stop. */
const goOn = (text: string) => ({ decision: antigravity ? 'continue' : 'block', reason: text })

function show(output: object | null): void {
  if (output) console.log(JSON.stringify(output))
  // Antigravity expects an object from every hook; Codex takes silence as "nothing to say".
  else if (antigravity) console.log('{}')
}

async function main(): Promise<void> {
  const hook: Payload = JSON.parse(readFileSync(0, 'utf8'))
  const event = hook.hook_event_name ?? hook.hookEventName ?? ''
  const session = hook.session_id ?? hook.conversationId ?? 'session'
  if (event === 'SessionStart' && hook.source === 'compact') return show(null)
  const user = loadUser()
  const project = loadProject(process.env.AGENTMESSAGE_PROJECT_DIR ?? hook.cwd ?? hook.workspacePaths?.[0] ?? process.cwd(), kind)
  if (!user || !project) return show(null)
  const client = createClient(user)

  let state: Status | undefined = STATE_AFTER[event]
  // A tool that ran after a permission prompt means the answer was given. Other tools are not worth a request.
  if (event === 'PostToolUse') state = readState(session, 'status') === 'approval' ? 'working' : undefined
  if (state && readState(session, 'status') !== state) {
    await client.status({ ...project, state, kind, at: Date.now(), v: PROTOCOL }).catch(() => {})
    if (state === 'offline') removeState(session, 'status', 'notified', 'checked')
    else writeState(session, 'status', state)
  }

  /** The newest message for this agent that is waiting, unless it was mentioned already. */
  const waiting = async (): Promise<Found | null> => {
    const { messages, remaining } = await client.peek(project)
    const mine = messages.filter(m => forMe(m, project.agent))
    return mine.length ? { from: mine.at(-1)!.from, count: mine.length + remaining, newest: mine.at(-1)!.seq } : null
  }
  const fresh = (found: Found | null): found is Found => {
    if (!found || found.newest <= Number(readState(session, 'notified') ?? 0)) return false
    writeState(session, 'notified', String(found.newest))
    return true
  }

  if (event === 'UserPromptSubmit' || event === 'PreInvocation') {
    if (Date.now() - Number(readState(session, 'checked') ?? 0) < CHECK_MS) return show(null)
    writeState(session, 'checked', String(Date.now()))
    const found = await waiting().catch(() => null)
    return show(fresh(found) ? notice(say('notice', { from: found.from, n: found.count })) : null)
  }
  if (event === 'Stop') {
    let found = await waiting().catch(() => null)
    if (!found && Date.now() - lastSent(project.room, project.agent) < EXCHANGE_MS) found = await waitForReply(user, project, kind, WAIT_MS)
    return show(fresh(found) ? goOn(say('reply', { from: found.from, n: found.count })) : null)
  }
  show(null)
}

main().catch(() => show(null))
