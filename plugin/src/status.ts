// Tells the server what the session is doing. It never prints: a permission hook that did could decide the request.
import { readFileSync } from 'node:fs'
import type { Status } from '../../shared/protocol'
import { createClient } from './client'
import { loadProject, loadUser } from './config'
import { readState, removeState, writeState } from './state'

const STATE_AFTER: Record<string, Status> = {
  SessionStart: 'online',
  UserPromptSubmit: 'working',
  PermissionRequest: 'approval',
  Stop: 'online',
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
  // A tool that ran after a permission prompt means the answer was given. Other tools are not worth a request.
  if (hook.hook_event_name.startsWith('PostToolUse')) {
    state = readState(session, 'status') === 'approval' ? 'working' : undefined
  }
  if (!state) return
  await createClient(user).status({ ...project, state, kind: 'claude', at: Date.now() })
  if (state === 'offline') removeState(session, 'status')
  else writeState(session, 'status', state)
}

// A status that cannot be sent is not worth bothering anybody about.
main().catch(() => {})
