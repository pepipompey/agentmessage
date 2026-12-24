import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { readRules } from '../src/rules'
import { put, tempDir } from './repo'

let home: string
let project: string
beforeEach(() => {
  home = tempDir('am-home-')
  project = join(tempDir(), 'eshop')
  mkdirSync(project)
  vi.stubEnv('HOME', home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', '')
})
const deny = (rules: unknown, file = '.claude/settings.json', dir = project) =>
  put(dir, { [file]: JSON.stringify({ permissions: { deny: rules } }) })
const denied = (...paths: string[]) => {
  const { problem, covers } = readRules(project)
  expect(problem).toBeUndefined()
  return paths.filter(covers)
}

it('has nothing to say without settings', () => {
  expect(denied('a.ts', 'src/a.ts')).toEqual([])
  expect(readRules(project).any).toBe(false)
  deny(['Bash(rm *)', 'Edit(src/**)', 'WebFetch'])
  expect(denied('src/a.ts')).toEqual([])
})

it.each<[string, string[], string[]]>([
  ['Read(./x)', ['x', 'src/x', 'x/a.ts'], ['xy']],
  ['Read(x)', ['x', 'src/x', 'src/x/a.ts'], ['xy']],
  ['Read(x/**)', ['x/a.ts', 'x/b/c.ts', 'pkg/x/a.ts'], ['xy/a.ts']],
  ['Read(x/)', ['x/a.ts', 'pkg/x/a.ts'], ['xy/a.ts']],
  ['Read(/x)', ['x', 'x/a.ts'], ['src/x']],
  ['Read(/x/**)', ['x/a.ts'], ['src/x/a.ts']],
  ['Read(src/x/**)', ['src/x/a.ts'], ['pkg/src/x/a.ts']],
  ['Read(*.env)', ['a.env', 'src/b.env'], ['a.env.ts']],
  ['Read(**/x/*.ts)', ['x/a.ts', 'src/deep/x/a.ts'], ['x/deep/a.ts', 'x/a.js']],
  ['Read(src/**/*.test.ts)', ['src/a.test.ts', 'src/b/c/a.test.ts'], ['a.test.ts', 'src/a.ts']],
  ['Read(src/*)', ['src/a.ts', 'src/deep/a.ts'], ['a.ts']],
  ['Read(//**/x)', ['x', 'src/x'], ['xy']],
  ['Read(Finance (2024)/**)', ['Finance (2024)/a.csv'], ['Finance/a.csv']],
  ['Read(SRC/a.?s)', ['src/a.ts', 'src/a.js'], ['src/a.jsx']],
  ['Read(../eshop/x)', ['x'], ['src/x']],
  ['Read(../other/**)', [], ['x', 'other/x']],
])('reads %s as Claude Code does', (rule, yes, no) => {
  deny([rule])
  expect(denied(...yes, ...no)).toEqual(yes)
  expect(readRules(project).any).toBe(true)
})

it('reads absolute rules, also through a linked folder', () => {
  deny([`Read(/${project}/x)`])
  expect(denied('x', 'src/x')).toEqual(['x'])
  const link = join(tempDir(), 'link')
  symlinkSync(project, link)
  deny([`Read(/${link}/x/**)`])
  expect(denied('x/a.ts', 'y')).toEqual(['x/a.ts'])
  deny([`Read(/${project}/x)`])
  expect(readRules(link).covers('x')).toBe(true)
})

it('reads rules under the home folder', () => {
  project = join(home, 'work')
  mkdirSync(project)
  deny(['Read(~/work/x)', 'Read(~/notes/**)'], 'settings.json', join(home, '.claude'))
  expect(denied('x', 'src/x', 'notes/a')).toEqual(['x'])
  deny(['Read(~)'], 'settings.json', join(home, '.claude'))
  expect(readRules(project).problem).toBeDefined()
})

it('takes them from the owner, the project, its local file and the root of the repository', () => {
  deny(['Read(a)'], 'settings.json', join(home, '.claude'))
  deny(['Read(b)'])
  deny(['Read(c)'], '.claude/settings.local.json')
  const root = tempDir()
  deny(['Read(/d)'], '.claude/settings.local.json', root)
  expect(['a', 'b', 'c', 'd', 'e'].filter(readRules(project, [root]).covers)).toEqual(['a', 'b', 'c', 'd'])
  // In the owner's own settings a single slash means the folder of those settings.
  deny(['Read(/e)'], 'settings.json', join(home, '.claude'))
  expect(denied('e')).toEqual([])
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'elsewhere'))
  deny(['Read(f)'], 'settings.json', join(home, 'elsewhere'))
  expect(denied('a', 'f')).toEqual(['f'])
})

it('follows a link to what a rule covers', () => {
  put(project, { 'secret/a.ts': 'x' })
  symlinkSync(join(project, 'secret'), join(project, 'open'))
  deny(['Read(/secret/**)'])
  expect(denied('open/a.ts')).toEqual(['open/a.ts'])
})

it.each(['Read', 'Read()', 'Read(*)', 'Read(**)', 'Read(./**)', 'Read(.)', 'Read(./)', 'Read(//**)', '*', 'Re*'])('allows nothing at all under %s', rule => {
  deny([rule])
  expect(readRules(project).problem).toContain(rule.startsWith('Read(') ? 'Read(' : rule)
  expect(readRules(project).covers('a.ts')).toBe(true)
})

it.each(['Read(app/[id]/**)', 'Read(a.{ts,js})', 'Read(a\\b)', 'Read(a/../b)', 'Read(a', 'Read(a) b'])('does not guess what %s means', rule => {
  deny(['Read(x)', rule])
  expect(readRules(project).problem).toContain(rule)
  expect(readRules(project).covers('a.ts')).toBe(true)
})

it('does not guess when the settings cannot be read', () => {
  put(project, { '.claude/settings.json': '{ "permissions": ' })
  expect(readRules(project).problem).toContain('settings.json')
  deny('Read(x)')
  expect(readRules(project).problem).toContain('settings.json')
})

it('keeps to the stricter reading of a rule with an exception', () => {
  deny(['Read(*.env)', 'Read(!sample.env)'])
  expect(denied('sample.env', 'a.ts')).toEqual(['sample.env'])
})
