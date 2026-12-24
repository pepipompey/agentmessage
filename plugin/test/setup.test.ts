import { spawnSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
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

it('never shows what is in a broken file, as it may be a token', () => {
  writeFileSync(join(dir, '.tokens.json'), '{"petr":"s3cret-token",}')
  for (const broken of [run(...args), run('--invite', 'petr')]) {
    expect(broken.status).toBe(1)
    expect(broken.stderr).toContain('.tokens.json')
    expect(broken.stdout + broken.stderr).not.toContain('s3cret')
  }
})

const invitation = () => readFileSync(join(dir, 'invite-petr.txt'), 'utf8')

it('writes an invitation with everything the other person needs, for their eyes only', () => {
  run(...args)
  const { anna, petr } = json(join(dir, '.tokens.json'))
  const result = run('--invite', 'petr')
  expect([result.status, result.stderr]).toEqual([0, ''])
  const text = invitation()
  expect(text).toContain('claude plugin marketplace add pepipompey/agentmessage')
  expect(text).toContain('claude plugin install agentmessage@agentmessage')
  expect(text).toContain('.agentmessage.json')
  const config = text.split('\n').find(line => line.includes('"token"'))!
  expect(JSON.parse(config)).toEqual({ url: 'https://agentmessage-abc.example.workers.dev', token: petr })
  expect(text).not.toContain(anna)
  expect(statSync(join(dir, 'invite-petr.txt')).mode & 0o777).toBe(0o600)
  expect(result.stdout).toContain('invite-petr.txt')
  expect(result.stdout).toContain('password manager')
  expect(result.stdout).not.toContain(petr)
})

it('does not write the token into a file somebody may already have open', () => {
  run(...args)
  writeFileSync(join(dir, 'open.txt'), 'old', { mode: 0o644 })
  linkSync(join(dir, 'open.txt'), join(dir, 'invite-petr.txt'))
  expect(run('--invite', 'petr').status).toBe(0)
  expect(readFileSync(join(dir, 'open.txt'), 'utf8')).toBe('old')
  expect(invitation()).toContain(json(join(dir, '.tokens.json')).petr)
  expect(statSync(join(dir, 'invite-petr.txt')).mode & 0o777).toBe(0o600)
})

it('invites in the language asked for, otherwise in mine, otherwise in English', () => {
  run('--lang', 'cs', ...args)
  run('--invite', 'petr')
  expect(invitation()).toContain('Vytvořte soubor')
  expect(invitation()).not.toContain('"language"')
  run('--invite', 'petr', '--lang', 'en')
  expect(invitation()).toContain('Create the file')
  expect(invitation()).toContain('"language":"en"')
})

it('invites nobody without a token, and does not guess the server', () => {
  expect(run('--invite', 'petr').stderr).toContain('no token')
  run(...args)
  for (const person of ['iva', 'constructor', '__proto__']) {
    const result = run('--invite', person)
    expect([result.status, existsSync(join(dir, `invite-${person}.txt`))]).toEqual([1, false])
    expect(result.stderr).toContain('no token')
  }
  // My config belongs to another server: its address would send the token elsewhere.
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'config.json'), '{"url":"https://other.example","token":"other"}')
  expect(run('--invite', 'petr').stderr).toContain('--url')
  expect(existsSync(join(dir, 'invite-petr.txt'))).toBe(false)
  expect(run('--invite', 'petr', '--url', 'https://am.example').status).toBe(0)
  expect(invitation()).toContain('"url":"https://am.example"')
})

it('refuses an invitation it does not understand', () => {
  run(...args)
  for (const bad of [['../petr'], ['Petr'], [''], ['petr', 'iva'], ['petr', '--name', 'x'], ['petr', '--url', 'http://am.example']]) {
    const result = run('--invite', ...bad)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Usage')
  }
})

it('keeps invitations and tokens out of git', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  for (const file of ['invite-petr.txt', 'scripts/invite-petr.txt', '.tokens.json']) {
    expect(spawnSync('git', ['check-ignore', '-q', file], { cwd: root }).status, file).toBe(0)
  }
})
