import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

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
const OWN_TOOLS = [`${TOOL_PREFIX}send_message`, `${TOOL_PREFIX}read_messages`]
const READING = ['Read', 'Grep', 'Glob', 'ToolSearch', 'TodoWrite']
// Places where credentials usually sit. Matched against a path or a search glob.
const SENSITIVE = /(^|[\\/])(\.env(rc)?(?![a-z])[^\\/]*|\.dev\.vars[^\\/]*|\.tokens\.json|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.?credentials(\.[a-z]+)?|secrets?\.(json|ya?ml|toml|env|txt|ini)|[^\\/]*service[-_]?account[^\\/]*\.json|sa[-_]key[^\\/]*\.json|[^\\/]*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|ed25519|ecdsa)[^\\/]*)$|(^|[\\/])\.(ssh|agentmessage|aws|kube|gnupg)([\\/]|$)/i
// The same places as ripgrep exclusions, so that an ordinary search stays free and still skips them.
const NOT_SECRETS = ['.env', '.env.*', '.envrc', '.dev.vars', '.tokens.json', '.netrc', '.npmrc', '.git-credentials',
  '.credentials.json', 'credentials', 'credentials.*', 'secrets.json', 'secrets.yaml', 'secrets.yml', '*.pem', '*.key',
  '*.p12', '*.pfx', 'id_rsa', 'id_ed25519'].map(name => `!${name}`).join(' ')

export const ASK_REASON = 'agentmessage: v této session jsou zprávy od ostatních, proto se před každou úpravou ptám majitele. Jeho nový pokyn dotazy ukončí.'
const DENY_REASON = 'agentmessage: po zprávě od ostatních nic neměním v režimu bypass bez majitele. Popiš mu, co chceš udělat, a počkej na jeho pokyn.'

const real = (path: string) => { try { return realpathSync(path) } catch { return resolve(path) } }

function outside(path: string, project: string | undefined, cwd: string | undefined): boolean {
  if (!project || path.startsWith('~')) return true
  const from = relative(real(project), real(resolve(cwd ?? project, path)))
  return from === '..' || from.startsWith(`..${sep}`) || isAbsolute(from)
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
    return { permissionDecision: 'allow', permissionDecisionReason: 'agentmessage: psaní a čtení zpráv majitel povolil instalací pluginu.' }
  }
  if (!guarded) return null
  if (!READING.includes(input.tool_name ?? '') || needsOwner(input, project)) {
    return input.permission_mode === 'bypassPermissions'
      ? { permissionDecision: 'deny', permissionDecisionReason: DENY_REASON }
      : { permissionDecision: 'ask', permissionDecisionReason: ASK_REASON }
  }
  const glob = input.tool_input?.glob
  // Search reads hidden files, so a search of everything would show what is in a .env that git does not ignore.
  if (input.tool_name === 'Grep' && (typeof glob !== 'string' || /^[*/.{},]*$/.test(glob))) {
    return {
      permissionDecision: 'allow',
      permissionDecisionReason: 'agentmessage: hledání bez souborů s tajemstvími.',
      updatedInput: { ...input.tool_input, glob: NOT_SECRETS },
    }
  }
  return null
}
