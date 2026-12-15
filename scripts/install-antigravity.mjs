// Puts the parts of the plugin that Antigravity needs into a folder of their own and installs it from there.
// A checkout's plugin/ folder cannot be installed as it is: its node_modules link to files outside of it.
// node scripts/install-antigravity.mjs
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const plugin = fileURLToPath(new URL('../plugin', import.meta.url))
const home = process.env.AGENTMESSAGE_HOME || join(homedir(), '.agentmessage')
const target = join(home, 'antigravity-plugin')
rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
for (const item of ['plugin.json', 'hooks.json', 'mcp_config.json', 'LICENSE', 'skills', 'dist']) {
  cpSync(join(plugin, item), join(target, item), { recursive: true })
}

const agy = process.env.AGENTMESSAGE_AGY || 'agy'
const run = args => spawnSync(agy, args, { stdio: 'inherit', shell: process.platform === 'win32' })
// An older copy of this plugin has to go first, or Antigravity keeps it.
run(['plugin', 'uninstall', 'agentmessage'])
const installed = run(['plugin', 'install', target])
if (installed.error?.code === 'ENOENT') {
  console.error(`Antigravity's agy command was not found. When it is installed, run:\n  agy plugin install ${target}`)
  process.exit(1)
}
process.exit(installed.status ?? 1)
