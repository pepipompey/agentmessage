// Files that several people build on, listed under "shared" in .agentmessage.json. When one changed during a session, the agent
// is told at the end of its turn to send the colleague the changed lines. A synchronous hook, because only such one can keep the agent going.
// And because it can, it is the one that says whether the turn is over: the waiter wakes nobody until it does.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadProject, loadUser, readJson, sharedFiles } from './config'
import { ask, changedFiles, line, LOG, NAMES, ownerEmail, repository, unpushedFiles } from './git'
import { say } from './i18n'
import { SENSITIVE } from './places'
import { isPrintRun } from './print'
import { deniedIn } from './rules'
import { printable } from './search'
import { agentFile, replaceFile, stateFile, writeState } from './state'
import { beginTurn, endTurn } from './turn'

const MAX_FILES = 1000, MAX_SHOWN = 10
// The owner waits for this at the end of every turn. A hint that takes longer is not worth it.
const BUDGET_MS = Number(process.env.AGENTMESSAGE_SHARED_MS) || 6_000

/** What is in each file, by its path from the root of the repository. */
type Contents = Record<string, string>
/** How things stood at the last look. `head` is the commit that was checked out. */
type Seen = { head: string | null; files: Contents }
type Hook = { hook_event_name?: string; session_id?: string; cwd?: string; source?: string; stop_hook_active?: boolean }

function contentOf(path: string): string {
  try { return lstatSync(path).isFile() ? createHash('sha256').update(readFileSync(path)).digest('hex') : '' } catch { return '' }
}

const pathspecs = (patterns: string[]) => patterns.map(pattern => `:(glob)${pattern}`)

/** Only files that git tracks: the list came with somebody's commit, and what was never meant for the repository is not theirs to ask for. */
async function contents(dir: string, place: { root: string; main: string }, patterns: string[]): Promise<Contents | null> {
  const denied = deniedIn(dir, place)
  const list = denied && await ask(dir, 'ls-files', '-z', '--full-name', '--cached', '--', ...pathspecs(patterns))
  if (typeof list !== 'string') return null
  const paths = [...new Set(list.split('\0'))].filter(path => path && !SENSITIVE.test(path) && !denied!(path)).sort().slice(0, MAX_FILES)
  return Object.fromEntries(paths.map(path => [path, contentOf(join(place.root, path))]))
}

/** Who made the newest commit of each file between two checkouts, on either side. Asked once for all files: there can be hundreds. */
async function authors(dir: string, patterns: string[], before: string | null, head: string): Promise<Map<string, string> | null> {
  const found = new Map<string, string>()
  if (before === head) return found
  const out = await ask(dir, ...LOG, '--format=%x1f%ae', ...NAMES, before ? `${before}...${head}` : head, '--', ...pathspecs(patterns))
  if (out === null) return null
  let author = ''
  for (const entry of out.split('\0')) {
    // Git puts a line break between the author and the first file.
    const text = entry.replace(/^\n/, '')
    if (text.startsWith('\x1f')) author = text.slice(1).trim().toLowerCase()
    else if (text && !found.has(text)) found.set(text, author)
  }
  return found
}

/** Whether the change was made here. One that came with a pull was somebody else's, who knows about it. */
async function madeHere(dir: string, paths: string[], patterns: string[], before: Seen, head: string | null): Promise<string[]> {
  const [unpushed, owner, brought] = await Promise.all([unpushedFiles(dir), ownerEmail(dir), head ? authors(dir, patterns, before.head, head) : new Map<string, string>()])
  const open = new Set(unpushed ?? (await changedFiles(dir))?.map(file => file.path))
  return paths.filter(path => {
    if (open.has(path)) return true
    if (!brought) return false
    const author = brought.get(path)
    // No commit brought it: it was put back to what is committed. A file not looked at before did not change at all then.
    return author === undefined ? path in before.files : !owner || author === owner.toLowerCase()
  })
}

/** What to tell the agent before it may stop, or null. */
async function news(hook: Hook, session: string): Promise<string | null> {
  const dir = process.env.CLAUDE_PROJECT_DIR ?? hook.cwd ?? process.cwd()
  const project = loadProject(dir)
  const patterns = sharedFiles(dir)
  if (!project || !loadUser() || !patterns.length || hook.stop_hook_active || isPrintRun()) return null
  const place = await repository(dir)
  const [files, head] = place ? await Promise.all([contents(dir, place, patterns), line(dir, 'rev-parse', '--verify', '-q', 'HEAD')]) : []
  if (!files) return null
  const now: Seen = { head: head ?? null, files }

  const before = readJson(stateFile(session, 'shared')) as Seen | null
  const start = hook.hook_event_name === 'SessionStart'
  // Compacting starts the "session" again in the middle of it.
  if (start && hook.source === 'compact' && before) return null
  // Written down first: a look that took too long or could not remember must not be repeated after every turn.
  writeState(session, 'shared', JSON.stringify(now))
  if (!before || start) return null

  const changed = Object.keys({ ...before.files, ...files }).filter(path => (files[path] ?? '') !== (before.files[path] ?? ''))
  if (!changed.length) return null
  const toldFile = agentFile('told', project)
  // What another session in this folder already passed on.
  const told = (readJson(toldFile) ?? {}) as Contents
  const made = (await madeHere(dir, changed.filter(path => told[path] !== (files[path] ?? '')), patterns, before, now.head)).sort()
  if (!made.length) return null
  replaceFile(toldFile, JSON.stringify({ ...told, ...Object.fromEntries(made.map(path => [path, files[path] ?? ''])) }))
  const shown = made.slice(0, MAX_SHOWN).map(printable).join(', ') + (made.length > MAX_SHOWN ? `, ${say('stateMore', { n: made.length - MAX_SHOWN })}` : '')
  return say('sharedChanged', { files: shown })
}

async function main(): Promise<void> {
  const hook: Hook = JSON.parse(readFileSync(0, 'utf8'))
  const session = hook.session_id
  if (!session) return
  const late = new Promise<null>(resolve => setTimeout(resolve, BUDGET_MS, null))
  const reason = await Promise.race([news(hook, session).catch(() => null), late])
  if (hook.hook_event_name === 'Stop') reason ? beginTurn(session) : endTurn(session)
  // What git may still be doing is of no use any more.
  if (reason) process.stdout.write(`${JSON.stringify({ decision: 'block', reason })}\n`, () => process.exit(0))
  else process.exit(0)
}

main().catch(() => {})
