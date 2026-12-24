// Hook on PreToolUse, PostToolUse (read_messages) and UserPromptSubmit.
import { readFileSync, statSync } from 'node:fs'
import { decide, TOOL_PREFIX, type Decision, type HookInput } from './decide'
import { EMPTY_ANSWERS, say } from './i18n'
import { overlap } from './overlap'
import { removeState, stateFile, writeState } from './state'

const answer = (decision: Decision | null) => {
  if (decision) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } }))
}

function isGuarded(session: string): boolean {
  try {
    statSync(stateFile(session, 'guard'))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error // cannot tell: the caller asks
  }
}

/** Messages may come in only if it can be remembered that they did. */
function canRemember(session: string): boolean {
  try {
    writeState(session, 'probe', '1')
    removeState(session, 'probe')
    return true
  } catch {
    return false
  }
}

try {
  const input: HookInput = JSON.parse(readFileSync(0, 'utf8'))
  const session = input.session_id!
  if (input.hook_event_name === 'PreToolUse') {
    if (input.tool_name === `${TOOL_PREFIX}read_messages` && !canRemember(session)) {
      answer({ permissionDecision: 'ask', permissionDecisionReason: say('cannotRemember') })
    } else {
      const project = process.env.CLAUDE_PROJECT_DIR ?? input.cwd
      // A courtesy. Whatever goes wrong with it must not get in the way of what follows.
      const clash = await overlap(input, project ?? process.cwd()).catch(() => null)
      answer(clash ? { permissionDecision: 'deny', permissionDecisionReason: clash } : decide(input, isGuarded(session), project))
    }
  } else if (input.hook_event_name === 'PostToolUse' && input.tool_name === `${TOOL_PREFIX}read_messages`) {
    const response = JSON.stringify(input.tool_response ?? '')
    // Anything but a plainly empty answer counts, so that an answer cut off or saved to a file still guards.
    if (response.includes('<agentmessage ') || !EMPTY_ANSWERS.some(answer => response.includes(answer))) writeState(session, 'guard', '1')
  } else if (input.hook_event_name === 'UserPromptSubmit' && !input.prompt?.startsWith('<')) {
    // Wake-ups and other system notices arrive as prompts too and start with a tag. Only the owner's own words end the guard.
    removeState(session, 'guard')
  }
} catch {
  answer({ permissionDecision: 'ask', permissionDecisionReason: say('askReason') })
}
