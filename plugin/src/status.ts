// Tells the server what the session is doing. It never prints: a permission hook that did could decide the request.
import { readFileSync } from 'node:fs'
import { PROTOCOL, type Status } from '../../shared/protocol'
import { createClient } from './client'
import { loadProject, loadUser } from './config'
import { readState, removeState, stateAge, touchState, writeState } from './state'
import { continueTurn, inTurn } from './turn'

// The server believes `working` for half an hour, and a turn can take longer.
const RENEW_MS = 300_000

const STATE_AFTER: Record<string, Status> = {
  SessionStart: 'online',
  UserPromptSubmit: 'working',
  PermissionRequest: 'approval',
  Stop: 'online',
  StopFailure: 'online',
  Interrupt: 'online',
  SessionEnd: 'offline',
}

async function main(): Promise<void> {
  const hook = JSON.parse(readFileSync(0, 'utf8'))
  const session: string = hook.session_id
  // Compacting starts the "session" again in the middle of a turn.
  if (!session || (hook.hook_event_name === 'SessionStart' && hook.source === 'compact')) return
  const user = loadUser()
  const project = loadProject(process.env.CLAUDE_PROJECT_DIR ?? hook.cwd ?? process.cwd())
  if (!user || !project) return

  let state: Status | undefined = STATE_AFTER[hook.hook_event_name]
  if (hook.hook_event_name.startsWith('PostToolUse')) {
    continueTurn(session)
    const last = readState(session, 'status')
    const renew = last === 'working' && stateAge(session, 'status') > RENEW_MS
    // Before asking the server, so that of several tools ending together one does it.
    if (renew) touchState(session, 'status')
    // A tool that ran after a permission prompt means the answer was given, and one that ran after the end of a turn that the turn
    // goes on, because a hook did not let it end. Other tools are not worth a request.
    state = last === 'approval' || (last === 'online' && inTurn(session)) || renew ? 'working' : undefined
  }
  if (!state) return
  // Hooks run side by side. The server puts reports in order by when each hook was started.
  await createClient(user).status({ ...project, state, kind: 'claude', at: Math.round(performance.timeOrigin), v: PROTOCOL })
  if (state === 'offline') removeState(session, 'status')
  else writeState(session, 'status', state)
}

// A status that cannot be sent is not worth bothering anybody about.
main().catch(() => {})
