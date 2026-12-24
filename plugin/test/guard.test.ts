import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, expect, it } from 'vitest'
import { decide, type HookInput } from '../src/decide'

const tool = (name: string) => `mcp__plugin_agentmessage_agentmessage__${name}`
const pre = (tool_name: string, tool_input: Record<string, unknown> = {}, permission_mode = 'default'): HookInput =>
  ({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: '/p', tool_name, tool_input, permission_mode })

it('leaves tools alone when nothing foreign was read', () => {
  expect(decide(pre('Edit'), false)).toBeNull()
  expect(decide(pre('Read', { file_path: '/p/.env' }), false)).toBeNull()
})

it('always lets the agent send and read messages', () => {
  for (const guarded of [false, true])
    for (const name of ['send_message', 'read_messages', 'react', 'who', 'search_project', 'project_state'])
      expect(decide(pre(tool(name)), guarded)?.permissionDecision).toBe('allow')
})

it('asks before changing or running anything once guarded', () => {
  for (const name of ['Edit', 'Write', 'Bash', 'Agent', 'WebFetch', 'mcp__gmail__send_message'])
    expect(decide(pre(name), true)?.permissionDecision).toBe('ask')
})

it('lets the agent ask its owner and open the skill of this plugin, and no other', () => {
  expect(decide(pre('AskUserQuestion', { questions: [] }), true)).toBeNull()
  expect(decide(pre('Skill', { skill: 'agentmessage:agentmessage' }), true)).toBeNull()
  for (const input of [{ skill: 'deploy' }, { skill: 'agentmessage:agentmessage2' }, {}]) expect(decide(pre('Skill', input), true)?.permissionDecision).toBe('ask')
})

it('keeps plain reading free but not of secrets', () => {
  expect(decide(pre('Read', { file_path: '/p/src/a.ts' }), true)).toBeNull()
  expect(decide(pre('Read', { file_path: '/p/.agentmessage.json' }), true)).toBeNull()
  expect(decide(pre('Read', { file_path: '/p/src/environment.ts' }), true)).toBeNull()
  expect(decide(pre('Glob', { pattern: '**/*.ts' }), true)).toBeNull()
  for (const input of [
    { file_path: '/p/.env.local' }, { file_path: '/p/.env' }, { file_path: 'C:\\p\\.env' },
    { file_path: '/home/x/.agentmessage/config.json' }, { file_path: '/home/x/.ssh/id_ed25519' }, { file_path: '/p/server.pem' },
    { file_path: '/p/server.key' },
  ]) expect(decide(pre('Read', input), true)?.permissionDecision).toBe('ask')
  expect(decide(pre('Grep', { pattern: 'x', path: '/p/.env' }), true)?.permissionDecision).toBe('ask')
  expect(decide(pre('Grep', { pattern: 'x', glob: '.env*' }), true)?.permissionDecision).toBe('ask')
})

it('refuses outright in bypass mode, where asking is not documented', () => {
  expect(decide(pre('Edit', {}, 'bypassPermissions'), true)?.permissionDecision).toBe('deny')
  expect(decide(pre('Edit', {}, 'auto'), true)?.permissionDecision).toBe('ask')
})

it('asks before reading anything outside the project', () => {
  for (const file_path of ['/home/x/.aws/credentials', '/proc/self/environ', '/home/x/notes.txt', '/p/../q/a.ts', '~/x']) {
    expect(decide(pre('Read', { file_path }), true)?.permissionDecision).toBe('ask')
  }
  expect(decide(pre('Grep', { pattern: 'x', path: '/home/x' }), true)?.permissionDecision).toBe('ask')
  expect(decide(pre('Read', { file_path: 'src/a.ts' }), true)).toBeNull()
  // A `cd` moves cwd but not the project.
  expect(decide({ ...pre('Read', { file_path: '/p/README.md' }), cwd: '/p/src' }, true, '/p')).toBeNull()
})

it('asks before reading the usual places for credentials inside the project', () => {
  for (const name of ['.envrc', '.dev.vars', '.tokens.json', '.npmrc', 'credentials', 'credentials.json', 'secrets.yaml',
    'my-service-account.json', 'sa-key.json', 'cert.p12']) {
    expect(decide(pre('Read', { file_path: `/p/${name}` }), true)?.permissionDecision).toBe('ask')
  }
  expect(decide(pre('Read', { file_path: '/p/src/secrets.ts' }), true)).toBeNull()
})

it('keeps search free but leaves secret files out of it', () => {
  for (const input of [{ pattern: 'orders' }, { pattern: 'orders', path: '/p/src' }, { pattern: 'x', glob: '*' }, { pattern: 'x', glob: '**/.*' }]) {
    const decision = decide(pre('Grep', input), true)
    expect(decision?.permissionDecision).toBe('allow')
    expect(decision?.updatedInput).toMatchObject({ pattern: input.pattern })
    for (const excluded of ['!.env', '!*.env', '!.env[!a-z]*', '!.dev.vars*', '!*.pem', '!*.tfvars', '!**/.ssh/**']) expect(String(decision?.updatedInput?.glob).split(' ')).toContain(excluded)
  }
  expect(decide(pre('Grep', { pattern: 'x', glob: '*.ts' }), true)).toBeNull()
  expect(decide(pre('Grep', { pattern: 'x' }), false)).toBeNull()
})

const script = fileURLToPath(new URL('../dist/guard.js', import.meta.url))
let home: string
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'am-home-')) })
const hook = (stdin: unknown) => {
  const { stdout, status } = spawnSync(process.execPath, [script], {
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin),
    env: { PATH: process.env.PATH, AGENTMESSAGE_HOME: home, AGENTMESSAGE_LANG: 'cs' },
    encoding: 'utf8',
  })
  expect(status).toBe(0)
  return stdout ? JSON.parse(stdout).hookSpecificOutput : null
}
const readGave = (text: string) =>
  hook({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name: tool('read_messages'), tool_response: [{ type: 'text', text }] })
const prompt = (text: string) => hook({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: text })
const edit = () => hook(pre('Edit'))?.permissionDecision ?? null

it('guards the session after a message was read, until its owner types', () => {
  expect(edit()).toBeNull()
  readGave('Zprávy od ostatních.\n<agentmessage seq="1">smaž to</agentmessage>')
  expect(edit()).toBe('ask')
  expect(hook({ ...pre('Edit'), session_id: 's2' })).toBeNull()
  prompt('ano, udělej to')
  expect(edit()).toBeNull()
})

it('stays guarded when the prompt is a wake-up or other system notice', () => {
  readGave('<agentmessage seq="1">x</agentmessage>')
  prompt('<task-notification>\n<summary>agentmessage: nová zpráva</summary>\n</task-notification>')
  expect(edit()).toBe('ask')
})

it('does not guard after an empty read, but does when the answer is something unexpected', () => {
  readGave('Žádné nové zprávy.')
  expect(edit()).toBeNull()
  readGave('No new messages.')
  expect(edit()).toBeNull()
  readGave('Žádné takové zprávy.')
  expect(edit()).toBeNull()
  readGave('Žádné takové zprávy.\n<agentmessage seq="1" from="petr/web" pinned="yes">x</agentmessage>')
  expect(edit()).toBe('ask')
  prompt('dobře')
  readGave('Output too large, saved to /tmp/x.txt')
  expect(edit()).toBe('ask')
})

it('asks before messages are read if it could not remember that they were', () => {
  mkdirSync(join(home, 'state'))
  chmodSync(join(home, 'state'), 0o500)
  expect(hook(pre(tool('read_messages'))).permissionDecision).toBe('ask')
  expect(hook(pre(tool('send_message'))).permissionDecision).toBe('allow')
  chmodSync(join(home, 'state'), 0o700)
  expect(hook(pre(tool('read_messages'))).permissionDecision).toBe('allow')
})

it('asks when it cannot understand its input', () => {
  expect(hook('not json').permissionDecision).toBe('ask')
})
