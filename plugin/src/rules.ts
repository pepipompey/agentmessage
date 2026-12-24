// The owner's `Read(...)` deny rules. Claude Code applies them to its own tools only, so a search of ours has to keep them itself.
// Where a rule leaves room for doubt, the stricter reading counts.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { say } from './i18n'
import { real } from './places'

/** `any`: there are rules. `problem`: why nothing may be read. Paths start at the project folder. `coversFolder`: all that is in it. */
export type Rules = { any: boolean; problem?: string; covers: (path: string) => boolean; coversFolder: (path: string) => boolean }

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Rules are written with forward slashes, a drive as `/c`. macOS may hand out accents in two spellings. */
const posix = (path: string) => (sep === '/' ? path : path.replaceAll(sep, '/').replace(/^([a-z]):/i, '/$1')).normalize('NFC')

/** Gitignore's wildcards: `*` stays within a folder, `**` does not. What matches a folder covers all in it. No pattern means the folder itself. */
function expression(folder: string, pattern: string): RegExp {
  const parts = pattern.normalize('NFC').split('/').filter(Boolean)
  const body = parts.map((part, i) => {
    if (part === '**') return i === parts.length - 1 ? '.+' : '(?:.*/)?'
    return part.split(/(\*+|\?)/).map(piece => piece.startsWith('*') ? '[^/]*' : piece === '?' ? '[^/]' : literal(piece)).join('')
      + (i === parts.length - 1 ? '' : '/')
  }).join('')
  return new RegExp(`^${literal(posix(folder).replace(/\/$/, ''))}${body && `/${body}`}(?:/.*)?$`, 'is')
}

/** `slash` is the folder that a rule with a single leading slash starts from. Null for a rule that cannot be translated. */
function translate(rule: string, project: string, slash: string): RegExp[] | null {
  if (/[[\\{]/.test(rule)) return null
  let folder = project
  let pattern = rule === '~' ? '~/' : rule.replace(/^\.$|^(\.\/)+/, '')
  if (pattern.startsWith('//')) [folder, pattern] = ['/', pattern.slice(2)]
  else if (pattern.startsWith('~/')) [folder, pattern] = [homedir(), pattern.slice(2)]
  else if (pattern.startsWith('/')) [folder, pattern] = [slash, pattern.slice(1)]
  // A bare name, or one folder and all in it, counts at any depth.
  else if (/^[^/]+(\/(\*\*)?)?$/.test(pattern) && pattern !== '..') pattern = `**/${pattern}`
  while (/^\.\.(\/|$)/.test(pattern)) [folder, pattern] = [dirname(folder), pattern.slice(3)]
  if (pattern.split('/').includes('..')) return null
  // What has no wildcards moves from the pattern to the path in front of it, so that links in it can be followed.
  const parts = pattern.split('/')
  while (parts.length && !/[*?]/.test(parts[0])) folder = join(folder, parts.shift()!)
  return [...new Set([folder, real(folder)])].map(start => expression(start, parts.join('/')))
}

/** `roots` are the repository's own folders: the local settings of a project are kept there. */
export function readRules(project: string, roots: string[] = []): Rules {
  const stop = (problem: string): Rules => ({ any: true, problem, covers: () => true, coversFolder: () => true })
  const own = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  const files = [[join(own, 'settings.json'), own], [join(project, '.claude/settings.json'), project],
    ...[...new Set([project, ...roots])].map(root => [join(root, '.claude/settings.local.json'), project])]
  const expressions: RegExp[] = []
  for (const [file, slash] of files) {
    let rules: unknown
    try {
      rules = JSON.parse(readFileSync(file, 'utf8'))?.permissions?.deny ?? []
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) continue
      return stop(say('rulesUnreadable', { file }))
    }
    if (!Array.isArray(rules)) return stop(say('rulesUnreadable', { file }))
    for (const rule of rules) {
      const [, tool, path, rest] = String(rule).trim().match(/^([^(]*)(?:\((.*)\))?(.*)$/s)!
      // Rules may name tools with a wildcard, `*` being all of them.
      if (!new RegExp(`^${tool.split('*').map(literal).join('.*')}$`).test('Read')) continue
      if (rest) return stop(say('rulesUnclear', { rule }))
      if (!path?.trim()) return stop(say('rulesAll', { rule }))
      // An exception to another rule. Leaving it out only keeps more from being read.
      if (path.startsWith('!')) continue
      const translated = translate(path.trim(), project, slash)
      if (!translated) return stop(say('rulesUnclear', { rule }))
      expressions.push(...translated)
    }
  }
  const covers = (path: string) => {
    const full = resolve(project, path)
    // Under the name it was asked by, and where it really is.
    const spellings = new Set([full, join(real(project), path), real(full)])
    return [...spellings].some(spelling => expressions.some(expression => expression.test(posix(spelling))))
  }
  // A name that nobody uses is covered only by a rule for everything in the folder.
  const coversFolder = (path: string) => covers(join(path, 'nobody\u0001here'))
  if (coversFolder('')) return stop(say('rulesAll', { rule: 'Read(**)' }))
  return { any: expressions.length > 0, covers, coversFolder }
}

/** The same rules for paths that start at the root of the repository, as git gives them. Null when the rules leave it open what may be told. */
export function deniedIn(dir: string, { root, main }: { root: string; main: string }): ((path: string) => boolean) | null {
  const rules = readRules(dir, [root, main])
  return rules.problem ? null : path => rules.any && rules.covers(relative(real(dir), join(real(root), path)))
}
