import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
type Hook = { command: string; async?: boolean; asyncRewake?: boolean; timeout?: number }
const { hooks } = JSON.parse(readFileSync(`${root}/hooks/hooks.json`, 'utf8')) as { hooks: Record<string, { matcher?: string; hooks: Hook[] }[]> }
const of = (event: string, script: string) => hooks[event].flatMap(group => group.hooks.map(hook => ({ ...hook, matcher: group.matcher }))).filter(hook => hook.command.includes(`/dist/${script}.js`))

it('starts only programs that were built', () => {
  const commands = Object.values(hooks).flat().flatMap(group => group.hooks.map(hook => hook.command))
  for (const command of commands) {
    const [, script] = command.match(/^node "\$\{CLAUDE_PLUGIN_ROOT\}\/(dist\/\w+\.js)"$/)!
    expect(existsSync(`${root}/${script}`)).toBe(true)
  }
})

it('waits in the background, except where a waiter only writes something down', () => {
  for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure']) expect(of(event, 'waiter')).toMatchObject([{ asyncRewake: true, timeout: 86400 }])
  for (const event of ['Interrupt', 'SessionEnd']) {
    expect(of(event, 'waiter')).toHaveLength(1)
    expect(of(event, 'waiter')[0]).not.toHaveProperty('asyncRewake')
    expect(of(event, 'status')).toHaveLength(1)
  }
})

it('reports files without holding anything up, and asks about shared ones where the answer still counts', () => {
  for (const event of ['SessionStart', 'Stop', 'PostToolUse']) expect(of(event, 'work')).toMatchObject([{ async: true }])
  expect(of('PostToolUse', 'work')[0].matcher).toBe('Edit|Write|NotebookEdit|Bash|PowerShell')
  expect(of('SessionStart', 'shared')).toMatchObject([{ async: true }])
  expect(of('Stop', 'shared')).toHaveLength(1)
  expect(of('Stop', 'shared')[0]).not.toHaveProperty('async')
})
