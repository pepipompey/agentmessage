import { mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { agentKind, agentSlug, home, loadProject, loadUser } from '../src/config'

const dir = () => mkdtempSync(join(tmpdir(), 'am-'))
const userConfig = (content: string) => {
  const folder = dir()
  writeFileSync(join(folder, 'config.json'), content)
  vi.stubEnv('AGENTMESSAGE_HOME', folder)
}
afterEach(() => vi.unstubAllEnvs())

it('makes a valid agent name out of any folder name', () => {
  expect(agentSlug('/p/claudecomunication ')).toBe('claudecomunication')
  expect(agentSlug('/p/Můj projekt')).toBe('muj-projekt')
  expect(agentSlug('/p/eshop/')).toBe('eshop')
  expect(agentSlug('/p/' + 'a'.repeat(80))).toHaveLength(64)
  expect(agentSlug('/p/日本')).toBe('agent')
})

it('keeps two agents in one folder apart by their kind, and Claude without a suffix', () => {
  expect(agentSlug('/p/eshop', 'claude')).toBe('eshop')
  expect(agentSlug('/p/eshop', 'codex')).toBe('eshop-codex')
  expect(agentSlug('/p/eshop', 'antigravity')).toBe('eshop-antigravity')
  expect(agentSlug('/p/' + 'a'.repeat(80), 'antigravity')).toHaveLength(64)
  expect(agentSlug('/p/' + 'a'.repeat(80), 'antigravity').endsWith('-antigravity')).toBe(true)
  expect(agentSlug('/p/日本', 'codex')).toBe('agent-codex')
})

it('knows the kind of agent from the environment, and is Claude when it is not told', () => {
  expect(agentKind({ AGENTMESSAGE_KIND: 'codex' })).toBe('codex')
  expect(agentKind({ AGENTMESSAGE_KIND: 'antigravity' })).toBe('antigravity')
  expect(agentKind({ AGENTMESSAGE_KIND: 'gemini' })).toBe('claude')
  expect(agentKind({})).toBe('claude')
})

it('keeps the state in AGENTMESSAGE_HOME when set', () => {
  expect(home()).toBe(join(homedir(), '.agentmessage'))
  vi.stubEnv('AGENTMESSAGE_HOME', '/x/y')
  expect(home()).toBe('/x/y')
})

it('reads the project room, or nothing when the folder is not set up', () => {
  const empty = dir()
  expect(loadProject(empty)).toBeNull()
  writeFileSync(join(empty, '.agentmessage.json'), '{ broken')
  expect(loadProject(empty)).toBeNull()
  writeFileSync(join(empty, '.agentmessage.json'), '{"room": ""}')
  expect(loadProject(empty)).toBeNull()
  writeFileSync(join(empty, '.agentmessage.json'), '{"room": "Můj eshop"}')
  expect(loadProject(empty)).toEqual({ room: 'muj-eshop', agent: agentSlug(empty) })
})

it('reads the user config, or nothing when it is missing or broken', () => {
  vi.stubEnv('AGENTMESSAGE_HOME', dir())
  expect(loadUser()).toBeNull()
  userConfig('nonsense')
  expect(loadUser()).toBeNull()
  userConfig('{"url": "https://am.example"}')
  expect(loadUser()).toBeNull()
  userConfig('{"url": "https://am.example/", "token": "t"}')
  expect(loadUser()).toEqual({ url: 'https://am.example', token: 't' })
  userConfig('{"url": " am.example.workers.dev ", "token": "t"}')
  expect(loadUser()).toEqual({ url: 'https://am.example.workers.dev', token: 't' })
  userConfig('{"url": "http://127.0.0.1:8787", "token": "t"}')
  expect(loadUser()).toEqual({ url: 'http://127.0.0.1:8787', token: 't' })
  for (const url of ['ftp://am.example', 'https://', 'not a url']) {
    userConfig(JSON.stringify({ url, token: 't' }))
    expect(loadUser()).toBeNull()
  }
})
