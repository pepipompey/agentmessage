// What was pushed from this computer. Git keeps a history of where each remote branch stood, and says when a push moved it.
import { ask, line, LOG, NAMES } from './git'

const ENTRIES = 50

export type Push = { sha: string; paths: string[] }

/** Pushes to the branch this one follows, the newest first, with their files in this folder: those after the commit in `known`, and none from before `after`.
 *  Null when it follows none or git keeps no history of it. */
export async function pushesSince(dir: string, known: Record<string, string>, after: number): Promise<{ ref: string; sha: string; pushes: Push[] } | null> {
  const ref = await line(dir, 'rev-parse', '--symbolic-full-name', '@{upstream}')
  if (!ref?.startsWith('refs/remotes/')) return null
  const history = await ask(dir, ...LOG, '-g', `-${ENTRIES}`, '--date=unix', '--format=%H%x1f%gd%x1f%gs', ref, '--')
  const entries = (history ?? '').split('\0').filter(Boolean).map(entry => {
    const [sha, selector, what] = entry.split('\x1f')
    return { sha, at: Number(selector.match(/@\{(\d+)\}$/)?.[1]) * 1000, push: what === 'update by push' }
  })
  if (!entries.length) return null

  // Commits that are on another remote branch too came from there, most likely with a merge.
  const others = [`--exclude=${ref.slice('refs/remotes/'.length)}`, '--exclude=*/HEAD', '--remotes']
  const hasOthers = async () => (await line(dir, 'for-each-ref', '--format=%(refname)', 'refs/remotes'))?.split('\n').some(name => name !== ref && !name.endsWith('/HEAD'))
  const pushes: Push[] = []
  for (const [i, { sha, at, push }] of entries.entries()) {
    if (sha === known[ref] || at < after) break
    if (!push) continue
    // Git knows where the branch stood before the oldest entry as well, unless that entry created it.
    const before = entries[i + 1]?.sha ?? (i + 1 < ENTRIES ? await line(dir, 'rev-parse', '--verify', '-q', `${ref}@{${i + 1}}`) : null)
    if (!before && !await hasOthers()) continue
    const paths = await ask(dir, ...LOG, '--format=', ...NAMES, sha, '--not', ...(before ? [before] : []), ...others, '--', '.')
    pushes.push({ sha, paths: [...new Set((paths ?? '').split('\0').filter(Boolean))] })
  }
  return { ref, sha: entries[0].sha, pushes: pushes.filter(push => push.paths.length) }
}
