// Every question to git goes through here. The repository is somebody else's work too: none of its settings may run a program.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
import type { GitStamp } from '../../shared/protocol'
import { real, within } from './places'

const TIMEOUT_MS = 5_000
// Without the lock, the owner's own git never finds the index taken by a question of ours. A folder that is a bare repository
// itself could have come with somebody's commit, and its settings with it.
const ALWAYS = ['-c', 'core.fsmonitor=false', '-c', 'safe.bareRepository=explicit', '--no-optional-locks']
// log.showSignature would start gpg.program.
export const LOG = ['log', '-z', '--no-show-signature', '--no-ext-diff', '--no-textconv']
/** The files of each commit, by their paths from the root of the repository. */
export const NAMES = ['--name-only', '--no-renames', '--no-relative']

/** `code` is -1 when git could not be run or did not finish in time. `cut`: there was more output than asked for. */
export type GitResult = { code: number; out: string; error: string; cut: boolean }

/** GIT_DIR and the like would point git at another repository than the folder we ask about. */
const environment = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
})

export function git(dir: string, args: string[], maxBuffer = 4 * 1024 * 1024): Promise<GitResult> {
  return new Promise(resolve => {
    execFile('git', [...ALWAYS, ...args], { cwd: dir, env: environment(), timeout: TIMEOUT_MS, maxBuffer, encoding: 'utf8' }, (failure, out, error) => {
      const cut = failure?.code as unknown === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
      const code = !failure || cut ? 0 : typeof failure.code === 'number' ? failure.code : -1
      resolve({ code, out, error, cut })
    })
  })
}

/** The whole answer, or null: half a list is worse than none. */
export async function ask(dir: string, ...args: string[]): Promise<string | null> {
  const { code, out, cut } = await git(dir, args)
  return code === 0 && !cut ? out : null
}
export const line = async (dir: string, ...args: string[]) => (await ask(dir, ...args))?.replace(/\n$/, '') || null

/** `root` is where the files are, `main` the first checkout when this one is a worktree. Null when the folder is not in it, which core.worktree can bring about. */
export async function repository(dir: string): Promise<{ root: string; main: string } | null> {
  const [root, shared] = (await line(dir, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'))?.split('\n') ?? []
  if (!root || !shared) return null
  return within(real(root), real(dir)) ? { root, main: dirname(shared) } : null
}

/** Null when no branch is checked out. */
export const branch = (dir: string) => line(dir, 'symbolic-ref', '--short', '-q', 'HEAD')

/** Files in this folder that differ from the last commit, new ones too. The repository may reach far beyond it, up to somebody's whole
 *  home folder. Paths start at the root of the repository all the same; a renamed file is two paths. */
export async function changedFiles(dir: string): Promise<{ state: string; path: string }[] | null> {
  // Who does not want to see new files has many that are nobody's business.
  const hidden = /^(no|false|off|0)$/i.test(await line(dir, 'config', 'status.showUntrackedFiles') ?? '')
  const out = await ask(dir, 'status', '--porcelain=v1', '-z', '--no-renames', `--untracked-files=${hidden ? 'no' : 'all'}`, '--ignore-submodules=dirty', '--', '.')
  return out?.split('\0').filter(Boolean).map(entry => ({ state: entry.slice(0, 2).trim(), path: entry.slice(3) })) ?? null
}

/** Changed files in this folder that are on no remote, committed or not. Null when there is no remote. */
export async function unpushedFiles(dir: string): Promise<string[] | null> {
  if (!await line(dir, 'for-each-ref', '--count=1', 'refs/remotes')) return null
  const [changed, committed] = await Promise.all([
    changedFiles(dir),
    ask(dir, ...LOG, '--format=', ...NAMES, 'HEAD', '--not', '--remotes', '--', '.'),
  ])
  if (!changed || committed === null) return null
  return [...new Set([...changed.map(file => file.path), ...committed.split('\0').filter(Boolean)])]
}

/** Against the branch it follows, as of the last fetch. Null when it follows none. */
export async function position(dir: string): Promise<{ ahead: number; behind: number } | null> {
  const counts = (await line(dir, 'rev-list', '--left-right', '--count', 'HEAD...@{upstream}'))?.split('\t').map(Number)
  return counts?.length === 2 ? { ahead: counts[0], behind: counts[1] } : null
}

/** What moved a branch or HEAD, the newest first. Only this computer writes that down, so no colleague can have worded or forged it. */
async function moves(dir: string, ref: string): Promise<{ sha: string; how: string }[]> {
  const out = await ask(dir, ...LOG, '-g', '--format=%H%x1f%gs', ref, '--')
  return out?.split('\0').filter(Boolean).map(entry => ({ sha: entry.split('\x1f')[0], how: entry.split('\x1f')[1] ?? '' })) ?? []
}

// A repeated or combined commit brings the words of the one it was made from.
const BORROWED = /^(revert|reapply|merge|fixup!|squash!|amend!)/i

/** `subject` only where it was written here: a revert, a merge or a commit picked from elsewhere repeats what a colleague chose. */
export type Commit = { sha: string; email: string; date: string; subject?: string }
export async function lastCommits(dir: string, count: number): Promise<Commit[]> {
  const [out, history] = await Promise.all([ask(dir, ...LOG, `-${count}`, '--format=%H%x1f%h%x1f%ae%x1f%cs%x1f%P%x1f%s'), moves(dir, 'HEAD')])
  const written = new Set(history.filter(({ how }) => /^commit( \((initial|amend)\))?: /.test(how)).map(({ sha }) => sha))
  return out?.split('\0').filter(Boolean).map(entry => {
    const [full, sha, email, date, parents, ...rest] = entry.split('\x1f')
    const subject = rest.join(' ')
    return { sha, email, date, subject: written.has(full) && !parents.includes(' ') && !BORROWED.test(subject) ? subject : undefined }
  }) ?? []
}

/** Whether a branch got its name here. Otherwise somebody else may have chosen it, and a name can hold a whole sentence. */
export async function namedHere(dir: string, name: string): Promise<boolean> {
  if (/^(main|master|trunk|dev|develop)$/.test(name)) return true
  const first = (await moves(dir, `refs/heads/${name}`)).at(-1)?.how ?? ''
  const from = first.match(/^branch: Created from (.+)$/)?.[1]
  return from ? !`/${from}`.endsWith(`/${name}`) : first.startsWith('commit (initial)')
}

export const ownerEmail = (dir: string) => line(dir, 'config', 'user.email')

/** The server refuses unusual branch names, so those are left out. */
export const BRANCH = /^[\w./+@#-]{1,100}$/

/** Where the repository stands, to go with a message. */
export async function stamp(dir: string): Promise<GitStamp | undefined> {
  const [sha, name, files, ahead] = await Promise.all([
    line(dir, 'rev-parse', '--verify', '-q', 'HEAD'),
    branch(dir),
    unpushedFiles(dir),
    ask(dir, 'rev-list', '-n1', 'HEAD', '--not', '--remotes'),
  ])
  if (!sha) return undefined
  return {
    sha: sha.slice(0, 12),
    ...(name && BRANCH.test(name) && { branch: name }),
    ...(files && ahead !== null && { pushed: ahead === '' }),
    ...(files?.length && { unpushed: files.length }),
  }
}
/** The address of a remote without what differs between people: how they connect, as whom, and `.git` at the end. */
function plainAddress(url: string): string | null {
  const local = url.replace(/^file:\/\//, '')
  // One letter in front of the colon is a disk on Windows, not a host.
  const [, host, path] = local.match(/^[a-z][\w+.-]*:\/\/(?:[^@/]*@)?([^/]+)\/(.*)$/i) ?? local.match(/^(?:[^@/]*@)?([^:/\\]{2,}):(.*)$/) ?? []
  const place = host ? `${host.toLowerCase()}/${path}` : /^([\\/]|[a-z]:)/i.test(local) ? local : null
  return place && place.replace(/\/{2,}/g, '/').replace(/\/+$/, '').replace(/\.git$/, '')
}

/** Tells whether two people work in the same repository without saying which. Null when its remote has no address others could have too. */
export async function repoId(dir: string): Promise<string | null> {
  const url = await line(dir, 'remote', 'get-url', 'origin')
  const address = url && plainAddress(url)
  return address ? createHash('sha256').update(address).digest('hex').slice(0, 16) : null
}

/** Whether what is checked out contains a commit. Null when git does not say. */
export async function contains(dir: string, sha: string): Promise<boolean | null> {
  if (!/^[0-9a-f]{7,64}$/.test(sha)) return null
  const { code } = await git(dir, ['merge-base', '--is-ancestor', sha, 'HEAD'])
  // 128: the commit was never fetched, so it is not contained either.
  return code === 0 ? true : code === 1 || code === 128 ? false : null
}

/** Whether a commit's change of a file got here some other way than with the commit itself. Merging on GitHub by "squash" or "rebase"
 *  makes a new commit, and the old one goes away with its branch. `path` starts at the root of the repository, `at` is when it was pushed. */
export async function arrived(dir: string, sha: string, path: string, at: number): Promise<boolean> {
  const place = `:(top,literal)${path}`
  const blob = await line(dir, 'rev-parse', '--verify', '-q', `${sha}:${path}`)
  if (blob && await line(dir, ...LOG, '-1', '--format=%H', `--find-object=${blob}`, 'HEAD', '--', place)) return true
  // Without the commit nothing can be compared. A later change of the same file by somebody else is most likely it.
  const [owner, authors] = await Promise.all([ownerEmail(dir), ask(dir, ...LOG, `--since=${Math.floor(at / 1000)}`, '--format=%ae', 'HEAD', '--', place)])
  return !!owner && !!authors?.split('\0').some(author => author && author.toLowerCase() !== owner.toLowerCase())
}
