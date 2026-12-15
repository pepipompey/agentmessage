import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../scripts/setup.mjs', import.meta.url))
let dir: string
let home: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'am-setup-'))
  home = join(dir, 'home')
  // Stands in for wrangler: records what it was asked and what came on stdin.
  writeFileSync(join(dir, 'wrangler.mjs'), `
    import { readFileSync, writeFileSync } from 'node:fs'
    writeFileSync('call.json', JSON.stringify({ args: process.argv.slice(2), stdin: readFileSync(0, 'utf8') }))
  `)
})
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], {
  cwd: dir, encoding: 'utf8',
  env: { PATH: process.env.PATH, AGENTMESSAGE_HOME: home, AGENTMESSAGE_WRANGLER: join(dir, 'wrangler.mjs') },
})
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const args = ['--name', 'agentmessage-abc', '--url', 'https://agentmessage-abc.example.workers.dev', 'anna', 'petr']

it('makes tokens, stores them on the server and writes my config, showing none of them', () => {
  const result = run(...args)
  expect(result.status).toBe(0)
  const tokens = json(join(dir, '.tokens.json'))
  expect(Object.keys(tokens)).toEqual(['anna', 'petr'])
  const call = json(join(dir, 'call.json'))
  expect(call.args).toEqual(['secret', 'put', 'TOKENS', '--name', 'agentmessage-abc'])
  expect(JSON.parse(call.stdin)).toEqual(tokens)
  expect(json(join(home, 'config.json'))).toEqual({ url: 'https://agentmessage-abc.example.workers.dev', token: tokens.anna })
  for (const file of [join(dir, '.tokens.json'), join(home, 'config.json')]) expect(statSync(file).mode & 0o777).toBe(0o600)
  for (const token of Object.values(tokens)) expect(result.stdout + result.stderr).not.toContain(token as string)
})

it('keeps the tokens and an existing config when run again', () => {
  run(...args)
  const tokens = json(join(dir, '.tokens.json'))
  writeFileSync(join(home, 'config.json'), '{"url":"https://mine","token":"mine"}')
  expect(run(...args, 'iva').status).toBe(0)
  const after = json(join(dir, '.tokens.json'))
  expect([after.anna, after.petr, Object.keys(after)]).toEqual([tokens.anna, tokens.petr, ['anna', 'petr', 'iva']])
  expect(json(join(home, 'config.json'))).toEqual({ url: 'https://mine', token: 'mine' })
})

it('refuses bad input before touching anything', () => {
  for (const bad of [[], ['--name', 'x', 'anna'], ['--name', 'x', '--url', 'https://a', 'Anna']]) {
    const result = run(...bad)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Usage')
  }
})

it('writes the language into the config when asked to, and refuses one it does not know', () => {
  expect(run(...args, '--lang', 'de').status).toBe(1)
  expect(run('--lang', 'cs', ...args).status).toBe(0)
  expect(json(join(home, 'config.json')).language).toBe('cs')
})
