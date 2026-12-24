import { resolve } from 'node:path'
import { say } from './i18n'
import { NOT_SECRETS, real, SENSITIVE, within } from './places'

export type HookInput = {
  hook_event_name?: string
  session_id?: string
  cwd?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_response?: unknown
  permission_mode?: string
  prompt?: string
}
export type Decision = {
  permissionDecision: 'allow' | 'ask' | 'deny'
  permissionDecisionReason: string
  updatedInput?: Record<string, unknown>
}

export const TOOL_PREFIX = 'mcp__plugin_agentmessage_agentmessage__'
const OWN_TOOLS = ['send_message', 'read_messages', 'react', 'who', 'search_project', 'project_state'].map(name => TOOL_PREFIX + name)
const OWN_SKILL = 'agentmessage:agentmessage'
// Reading, and asking the owner, which is what the guard is for.
const FREE = ['Read', 'Grep', 'Glob', 'ToolSearch', 'TodoWrite', 'AskUserQuestion']

function outside(path: string, project: string | undefined, cwd: string | undefined): boolean {
  if (!project || path.startsWith('~')) return true
  return !within(real(project), real(resolve(cwd ?? project, path)))
}

/** Whether reading this needs the owner's word. Glob only lists names; Read and Grep show what is inside. */
function needsOwner({ tool_name, tool_input = {}, cwd }: HookInput, project: string | undefined): boolean {
  if (tool_name !== 'Read' && tool_name !== 'Grep') return false
  const given = ['file_path', 'path'].flatMap(key => typeof tool_input[key] === 'string' ? [tool_input[key] as string] : [])
  if (given.some(path => outside(path, project, cwd))) return true
  return [...given, tool_input.glob].some(value => typeof value === 'string' && SENSITIVE.test(value))
}

/** null leaves the decision to Claude Code's ordinary permissions. */
export function decide(input: HookInput, guarded: boolean, project = input.cwd): Decision | null {
  if (OWN_TOOLS.includes(input.tool_name ?? '')) {
    return { permissionDecision: 'allow', permissionDecisionReason: say('ownTools') }
  }
  if (!guarded) return null
  if (input.tool_name === 'Skill' && input.tool_input?.skill === OWN_SKILL) return null
  if (!FREE.includes(input.tool_name ?? '') || needsOwner(input, project)) {
    return input.permission_mode === 'bypassPermissions'
      ? { permissionDecision: 'deny', permissionDecisionReason: say('denyReason') }
      : { permissionDecision: 'ask', permissionDecisionReason: say('askReason') }
  }
  const glob = input.tool_input?.glob
  // Search reads hidden files, so a search of everything would show what is in a .env that git does not ignore.
  if (input.tool_name === 'Grep' && (typeof glob !== 'string' || /^[*/.{},]*$/.test(glob))) {
    return {
      permissionDecision: 'allow',
      permissionDecisionReason: say('searchReason'),
      updatedInput: { ...input.tool_input, glob: NOT_SECRETS },
    }
  }
  return null
}
