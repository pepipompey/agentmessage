import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, expect, it } from 'vitest'

const scripts = (name: string) => fileURLToPath(new URL(`../../scripts/${name}`, import.meta.url))
let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'am-scripts-')) })

const install = (agy: string) => spawnSync(process.execPath, [scripts('install-antigravity.mjs')], {
  encoding: 'utf8',
  env: { PATH: process.env.PATH, AGENTMESSAGE_HOME: join(dir, 'home'), AGENTMESSAGE_AGY: agy },
})

it('installs the plugin into Antigravity from a folder holding only what it needs', () => {
  // Stands in for agy: records its arguments.
  const agy = join(dir, 'agy')
  writeFileSync(agy, `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(join(dir, 'calls.txt'))}, process.argv.slice(2).join(' ') + '\\n')\n`, { mode: 0o755 })
  const result = install(agy)
  expect(result.status).toBe(0)
  const target = join(dir, 'home', 'antigravity-plugin')
  expect(readFileSync(join(dir, 'calls.txt'), 'utf8').trim().split('\n')).toEqual(['plugin uninstall agentmessage', `plugin install ${target}`])
  expect(readdirSync(target).sort()).toEqual(['LICENSE', 'dist', 'hooks.json', 'mcp_config.json', 'plugin.json', 'skills'])
  expect(existsSync(join(target, 'dist', 'hook.js'))).toBe(true)
})

it('says what to run when Antigravity is not installed', () => {
  const result = install(join(dir, 'no-such-agy'))
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('agy plugin install')
})

it('prints the Codex settings for this checkout, with the kind of agent and every hook', () => {
  const out = spawnSync(process.execPath, [scripts('codex-config.mjs')], { encoding: 'utf8' }).stdout
  const dist = fileURLToPath(new URL('../dist', import.meta.url))
  expect(out).toContain('[mcp_servers.agentmessage]')
  expect(out).toContain(`args = [${JSON.stringify(join(dist, 'mcp.js'))}]`)
  expect(out).toContain('env = { AGENTMESSAGE_KIND = "codex" }')
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'Stop', 'SessionEnd']) expect(out).toContain(`[[hooks.${event}]]`)
  expect(out).toContain(`command = ${JSON.stringify(`node "${join(dist, 'hook.js')}" codex`)}`)
  expect(out).toContain('timeout = 120')
})
