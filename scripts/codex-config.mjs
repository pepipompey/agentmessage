// Prints what to add to ~/.codex/config.toml so that Codex can use agentmessage. It changes no file.
// node scripts/codex-config.mjs >> ~/.codex/config.toml
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../plugin/dist', import.meta.url))
// A JSON string is also a valid TOML string, with the quotes and backslashes of Windows paths escaped.
const text = JSON.stringify
const hook = (timeout, matcher) => `${matcher ? `matcher = ${text(matcher)}\n` : ''}hooks = [{ type = "command", command = ${text(`node "${join(dist, 'hook.js')}" codex`)}, timeout = ${timeout} }]`
const group = (event, timeout, matcher) => `[[hooks.${event}]]\n${hook(timeout, matcher)}`

console.log(`
[mcp_servers.agentmessage]
command = "node"
args = [${text(join(dist, 'mcp.js'))}]
env = { AGENTMESSAGE_KIND = "codex" }

${[
  group('SessionStart', 10),
  group('UserPromptSubmit', 10),
  group('PermissionRequest', 10, '*'),
  group('PostToolUse', 10, '*'),
  group('Stop', 120),
  group('SessionEnd', 10),
].join('\n\n')}`)
