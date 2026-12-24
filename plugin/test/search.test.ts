import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { GIT_EXCLUDES, SENSITIVE } from '../src/places'
import { searchProject } from '../src/search'
import { commit, makeRepo, put, run, tempDir } from './repo'

const SECRETS = ['.env', '.env.production', 'prod.key', '*.key', 'deep/down/.ENV.Local', 'conf/Server.PEM', '.envrc', '.dev.vars', '.tokens.json', '.netrc', '.npmrc',
  '.pypirc', '.git-credentials', 'credentials', '.credentials.json', 'secrets.yaml', 'secret.toml', 'my-service-account.json', 'x/serviceAccount.json',
  'sa-key.json', 'a.p12', 'a.pfx', 'a.jks', 'a.keystore', 'id_rsa', 'id_ed25519.pub', '.ssh/config', 'home/.aws/config', '.kube/config', '.gnupg/x', '.agentmessage/config.json',
  'deploy/prod.env', 'infra/main.tfvars', 'x.auto.tfvars.json', 'terraform.tfstate', 'terraform.tfstate.backup', '.pgpass', '.htpasswd']
const PLAIN = ['src/orders.ts', 'src/environment.ts', '.environment', 'src/secrets.ts', 'keys.ts', '.agentmessage.json', 'docs/žluť a mezera.md']

let home: string
beforeEach(() => {
  home = tempDir('am-home-')
  vi.stubEnv('HOME', home)
  vi.stubEnv('AGENTMESSAGE_HOME', home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', '')
})
const everywhere = (...paths: string[]) => Object.fromEntries(paths.map(path => [path, 'one\nneedle in ' + path + '\n']))
const found = async (dir: string, args: Partial<Parameters<typeof searchProject>[1]> = {}) => {
  const { text, isError } = await searchProject(dir, { text: 'needle', ...args })
  expect(isError, text).toBe(false)
  return [...text.matchAll(/^(.+?):(\d+): /gm)].map(match => match[1]).sort()
}
const refused = async (dir: string, args: Partial<Parameters<typeof searchProject>[1]> = {}) => {
  const { text, isError } = await searchProject(dir, { text: 'needle', ...args })
  expect(isError, text).toBe(true)
  expect(text).not.toContain('needle')
  return text
}

it('finds text in tracked files, with the path and the line', async () => {
  const dir = makeRepo(everywhere(...PLAIN))
  put(dir, everywhere('untracked.ts'))
  expect(await found(dir)).toEqual([...PLAIN].sort())
  expect((await searchProject(dir, { text: 'needle', path: 'src/orders.ts' })).text).toContain('src/orders.ts:2: needle in src/orders.ts')
  expect(await found(dir, { path: 'src' })).toEqual(['src/environment.ts', 'src/orders.ts', 'src/secrets.ts'])
  expect(await found(dir, { path: '*.md' })).toEqual(['docs/žluť a mezera.md'])
  expect((await searchProject(dir, { text: 'no such thing' })).isError).toBe(false)
})

it('takes the text as it is, or as an expression when asked', async () => {
  const dir = makeRepo({ 'a.ts': 'f(x) + needle.*\nneedle42\n-e --open-files-in-pager=x\n' })
  const lines = async (text: string, regex?: boolean) => (await searchProject(dir, { text, regex })).text.match(/a\.ts:\d/g)
  expect(await lines('needle.*')).toEqual(['a.ts:1'])
  expect(await lines('needle[0-9]+', true)).toEqual(['a.ts:2'])
  expect((await searchProject(dir, { text: 'f(', regex: true })).isError).toBe(true)
})

it('says where a line that looks like a secret is, but not what is in it', async () => {
  put(home, { 'config.json': '{"url":"http://127.0.0.1:9","token":"own-token-0123456789"}' })
  const dir = makeRepo({ 'compose.yaml': `mail:\n  SMTP_PASS=${'x'.repeat(400)}\n  pass_through: ano\n  own pass own-token-0123456789\n` })
  const { text } = await searchProject(dir, { text: 'pass', path: '.' })
  expect(text).toContain('compose.yaml:3:   pass_through: ano')
  expect(text).not.toContain('own-token')
  expect((await searchProject(dir, { text: 'SMTP' })).text).toMatch(/compose\.yaml:2: \(řádek vynechán/)
})

it('takes a text that starts with a dash as a text', async () => {
  const dir = makeRepo({ 'a.ts': '-e --open-files-in-pager=x\n--cached\n' })
  const trap = join(dir, 'trapped')
  for (const text of ['-e', '--cached', '--open-files-in-pager=x']) expect((await searchProject(dir, { text })).text).toContain('a.ts:')
  expect((await searchProject(dir, { text: `--open-files-in-pager=touch ${trap}` })).isError).toBe(false)
  expect(existsSync(trap)).toBe(false)
})

it('never shows a tracked file from a place where secrets sit', async () => {
  const dir = makeRepo(everywhere(...SECRETS, ...PLAIN))
  expect(await found(dir)).toEqual([...PLAIN].sort())
  for (const path of ['.en?', 'pro*', 'conf', 'home']) expect(await found(dir, { path })).toEqual([])
  for (const path of ['.env', '.env.production', 'prod.key', '*.key', 'home/.aws', '.ssh/', './.env']) await refused(dir, { path })
})

it('keeps the list for git and the expression for paths in step', () => {
  const dir = makeRepo(everywhere(...SECRETS, ...PLAIN))
  expect(SECRETS.filter(path => !SENSITIVE.test(path))).toEqual([])
  expect(PLAIN.filter(path => SENSITIVE.test(path))).toEqual([])
  expect(run(dir, 'ls-files', '-z', '--', '.', ...GIT_EXCLUDES).split('\0').filter(Boolean).sort()).toEqual([...PLAIN].sort())
})

it('refuses a path that leads out of the project or means something else to git', async () => {
  const outer = makeRepo(everywhere('secret.ts', 'app/a.ts'))
  const dir = join(outer, 'app')
  expect(await found(dir)).toEqual(['a.ts'])
  for (const path of ['../secret.ts', '..', 'x/../../secret.ts', 'x\\..\\..\\secret.ts', outer, '/etc', '~/x', ':/', ':(top)secret.ts', ':!a.ts', '-f', '--no-index', 'a\0b', 'a\nb']) {
    await refused(dir, { path })
  }
  for (const text of ['a\0b', 'x\nneedle']) expect((await searchProject(dir, { text })).isError).toBe(true)
})

it('does not follow a link out of the project, nor one to a place where secrets sit', async () => {
  const outside = tempDir()
  put(outside, everywhere('a.ts', 'passwords.txt'))
  const dir = makeRepo(everywhere('conf/a.ts', 'keys/a.ts', 'src/ok.ts'))
  symlinkSync(join(outside, 'passwords.txt'), join(dir, 'link.txt'))
  symlinkSync(outside, join(dir, 'linked'))
  commit(dir, 'links')
  // Folders git knows as folders, replaced by links after they were committed. Git itself follows these.
  rmSync(join(dir, 'conf'), { recursive: true })
  symlinkSync(outside, join(dir, 'conf'))
  mkdirSync(join(dir, '.aws'))
  renameSync(join(dir, 'keys/a.ts'), join(dir, '.aws/a.ts'))
  rmSync(join(dir, 'keys'), { recursive: true })
  symlinkSync(join(dir, '.aws'), join(dir, 'keys'))
  expect(run(dir, 'grep', '-l', 'needle')).toContain('conf/a.ts')
  expect(await found(dir)).toEqual(['src/ok.ts'])
  for (const path of ['conf', 'conf/a.ts', 'keys', 'link.txt', 'linked']) expect(await found(dir, { path })).toEqual([])
})

it('runs no program that the repository names', async () => {
  const dir = makeRepo({ ...everywhere('a.ts'), '.gitattributes': '*.ts diff=trap\n' })
  const trap = join(dir, '.git/trapped')
  put(dir, { '.git/trap.sh': `#!/bin/sh\ntouch '${trap}'\ncat "$1"\n` })
  chmodSync(join(dir, '.git/trap.sh'), 0o755)
  const program = join(dir, '.git/trap.sh')
  for (const key of ['core.fsmonitor', 'diff.trap.textconv', 'diff.trap.command', 'diff.external', 'core.pager', 'pager.grep']) run(dir, 'config', key, program)
  run(dir, 'grep', '--textconv', 'needle')
  expect(existsSync(trap)).toBe(true) // the trap works
  rmSync(trap)
  put(dir, everywhere('a.ts'))
  expect(await found(dir)).toEqual(['a.ts'])
  expect(existsSync(trap)).toBe(false)
})

it('is not confused by the settings of the repository', async () => {
  const dir = makeRepo(everywhere('app/a.ts'))
  for (const [key, value] of [['grep.fullName', 'true'], ['grep.column', 'true'], ['color.ui', 'always'], ['grep.patternType', 'perl']]) run(dir, 'config', key, value)
  expect((await searchProject(join(dir, 'app'), { text: 'needle' })).text).toContain('\na.ts:2: needle in app/a.ts')
  // The files of this repository are somewhere else entirely.
  const elsewhere = tempDir()
  put(elsewhere, everywhere('app/a.ts'))
  run(dir, 'config', 'core.worktree', elsewhere)
  await refused(dir)
})

it('leaves out what the owner denies Claude to read, and refuses when it cannot tell', async () => {
  const dir = makeRepo(everywhere('x/a.ts', 'src/x/a.ts', 'src/b.ts', 'c.ts'))
  const deny = (...rules: string[]) => put(dir, { '.claude/settings.local.json': JSON.stringify({ permissions: { deny: rules } }) })
  const cases: [string, string[]][] = [
    ['Read(./c.ts)', ['src/b.ts', 'src/x/a.ts', 'x/a.ts']],
    ['Read(x/**)', ['c.ts', 'src/b.ts']],
    ['Read(/x)', ['c.ts', 'src/b.ts', 'src/x/a.ts']],
    [`Read(/${dir}/src/**)`, ['c.ts', 'x/a.ts']],
    ['Read(~/x)', ['c.ts', 'src/b.ts', 'src/x/a.ts', 'x/a.ts']],
  ]
  for (const [rule, left] of cases) {
    deny(rule)
    expect(await found(dir), rule).toEqual(left)
  }
  expect((await searchProject(dir, { text: 'nothing like it' })).text).toContain('Read')
  deny('Read(x/**)')
  await refused(dir, { path: 'x' })
  deny('Read')
  expect(await refused(dir)).toContain('Read')
  deny('Read(x/[ab]*)')
  expect(await refused(dir)).toContain('Read(x/[ab]*)')
  // Local settings lie at the root of the repository, also for a project in one of its folders.
  deny('Read(/b.ts)')
  expect(await found(join(dir, 'src'))).toEqual(['x/a.ts'])
})

it('cuts long lines and long answers, and says so', async () => {
  const long = makeRepo({ 'min.js': 'needle' + 'x'.repeat(5000) + '\n' })
  const line = (await searchProject(long, { text: 'needle' })).text.split('\n').find(l => l.startsWith('min.js'))!
  expect(line.length).toBeLessThan(330)
  expect(line.endsWith('…')).toBe(true)
  const many = makeRepo({ 'a.txt': 'needle žluťoučký kůň\n'.repeat(3000) })
  const { text } = await searchProject(many, { text: 'needle' })
  expect(Buffer.byteLength(text)).toBeLessThan(17_000)
  expect(Buffer.byteLength(text)).toBeGreaterThan(15_000)
  expect(text).toContain('zkráceno')
})

it('says so when the folder is not in a repository, or git is missing', async () => {
  expect(await refused(tempDir())).toContain('git')
  const dir = makeRepo(everywhere('a.ts'))
  vi.stubEnv('PATH', '/nonexistent')
  expect(await refused(dir)).toContain('git')
})
