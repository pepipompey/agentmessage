// Search for an agent that answers a colleague on its own. The question may come from a message, so the search must not lead
// anywhere the owner would not want: out of the project, to a place where secrets sit, or to what they denied Claude to read.
import { join } from 'node:path'
import { PAGE_BYTES } from '../../shared/protocol'
import { loadUser } from './config'
import { git, repository } from './git'
import { say } from './i18n'
import { GIT_EXCLUDES, real, SENSITIVE, within } from './places'
import { readRules } from './rules'
import { findSecret } from './secrets'

const LINE_CHARS = 300
export type Answer = { text: string; isError: boolean }
export const ok = (text: string): Answer => ({ text, isError: false })
export const fail = (text: string): Answer => ({ text, isError: true })

/** Relative, inside the project, and nothing that git would read as an option or as pathspec magic. */
const plainPath = (path: string) => !/^([:~/\\-]|[a-z]:)/i.test(path) && !path.split(/[\\/]/).includes('..')

/** A path shown on one line, whatever its name holds. */
export const printable = (path: string) => path.replace(/[\u0000-\u001f\u007f-\u009f]/g, c => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)

export async function searchProject(dir: string, { text, path = '.', regex = false }: { text: string; path?: string; regex?: boolean }): Promise<Answer> {
  // Git takes every line as another pattern, and a program cannot be given a zero byte.
  if (/[\0\r\n]/.test(text)) return fail(say('searchOneLine'))
  if (!path || /[\0\r\n]/.test(path) || !plainPath(path)) return fail(say('searchBadPath'))
  if (SENSITIVE.test(path.replace(/\/+$/, ''))) return fail(say('searchSecret'))
  const repo = await repository(dir)
  if (!repo) return fail(say('notRepository'))
  const rules = readRules(dir, [repo.root, repo.main])
  if (rules.problem) return fail(rules.problem)
  if (rules.covers(path) || rules.coversFolder(path)) return fail(say('searchDenied'))

  const result = await git(dir, ['grep', '--no-textconv', '--no-recurse-submodules', '--no-color', '--no-column', '--no-full-name', '-nIz',
    regex ? '-E' : '-F', '-e', text, '--', path, ...GIT_EXCLUDES])
  if (result.code === -1) return fail(say('searchTimeout'))
  // 1 means that nothing was found.
  if (result.code > 1) return fail(say('searchFailed', { error: result.error.split('\n')[0] }))

  const base = real(dir)
  const allowed = new Map<string, boolean>()
  // Git follows a folder that was replaced by a link, so where a file really is decides, not what git calls it.
  const mayShow = (file: string) => {
    if (!allowed.has(file)) {
      const place = real(join(base, file))
      allowed.set(file, within(base, place) && !SENSITIVE.test(file) && !SENSITIVE.test(place.slice(base.length)) && !rules.covers(file))
    }
    return allowed.get(file)!
  }
  const token = loadUser()?.token ?? ''
  const lines: string[] = []
  let size = 0
  let cut = result.cut
  for (const [, file, number, found] of result.out.matchAll(/([^\0]+)\0(\d+)\0([^\n]*)\n/g)) {
    if (!mayShow(file)) continue
    const secret = findSecret(found, token)
    const content = secret ? say('searchHidden', { what: secret }) : found.trimEnd()
    const line = `${printable(file)}:${number}: ${content.length > LINE_CHARS ? `${[...content.slice(0, 2 * LINE_CHARS)].slice(0, LINE_CHARS).join('')}…` : content}`
    size += Buffer.byteLength(line) + 1
    if (size > PAGE_BYTES) { cut = true; break }
    lines.push(line)
  }
  const note = rules.any ? `\n${say('searchRules')}` : ''
  if (!lines.length) return ok((cut ? say('searchCutEmpty') : say('searchNothing')) + note)
  return ok([say('searchFound'), ...lines, ...(cut ? [say('searchCut')] : [])].join('\n') + note)
}
