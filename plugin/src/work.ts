// Tells the server which files this agent has changed, so that others hear of it before they change the same ones.
// An async hook: it never prints, and a report that cannot be sent waits for the next occasion.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { WorkBody } from '../../shared/protocol'
import { createClient } from './client'
import { loadProject, loadUser, readJson, sharesWork, type Project, type User } from './config'
import { branch, BRANCH, changedFiles, repoId, repository, unpushedFiles } from './git'
import { LOCKFILES, SENSITIVE } from './places'
import { pushesSince, type Push } from './pushes'
import { deniedIn } from './rules'
import { age, agentFile, replaceFile } from './state'

const EDITS = ['Edit', 'Write', 'NotebookEdit'], SHELLS = ['Bash', 'PowerShell']
// What moves the list although no file was edited. Colleagues are told of a push in the same turn, so the list has to be there too.
const MOVES = /\bgit\b[^\n;|&]*\s(push|commit|merge|rebase|pull|checkout|switch|restore|reset|revert|cherry-pick|stash|am|apply)\b/
const EVERY_MS = Number(process.env.AGENTMESSAGE_WORK_MS) || 60_000
// Git may take 5 s for each question. A hook that holds on for longer than this was killed.
const LOCK_MS = 30_000
const WAIT_MS = 10_000
// What the server takes and how long it keeps a push.
const MAX_OPEN = 200, MAX_PUSHED = 100, MAX_PATH_BYTES = 200
const PUSHED_MS = 3 * 86_400_000

/** What was said before: `open` as it was sent, `pushed` the last commit told of for each remote branch, `at` the last look. */
type Told = { at?: number; repo?: string; open?: string; pushed?: Record<string, string> }

// One path the server refuses would lose the whole report.
const accepted = (path: string) => Buffer.byteLength(path) <= MAX_PATH_BYTES
  && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(path) && !/^([\\/]|[a-z]:)/i.test(path) && !path.split(/[\\/]/).includes('..')
const worthTelling = (path: string) => !SENSITIVE.test(path) && !LOCKFILES.test(path) && accepted(path)

/** Each path once, under the newest commit. */
function trim(pushes: Push[], mayTell: (path: string) => boolean): Push[] {
  const seen = new Set<string>()
  return pushes.map(({ sha, paths }) => ({
    sha, paths: paths.filter(path => mayTell(path) && !seen.has(path) && seen.size < MAX_PUSHED && seen.add(path)),
  })).filter(push => push.paths.length)
}

async function report(dir: string, user: User, project: Project, path: string, looked: boolean): Promise<void> {
  const told: Told = readJson(path) ?? {}
  if (looked && Date.now() - (told.at ?? 0) < EVERY_MS) return
  const send = (body: Omit<WorkBody, 'room' | 'agent'>) => createClient(user).work({ ...project, ...body })
  const at = Date.now()
  const place = await repository(dir)
  // What the owner does not let Claude read is not for colleagues either, not even its name.
  const denied = place && deniedIn(dir, place)
  if (!sharesWork() || (place && !denied)) {
    if (told.repo) await send({ repo: told.repo, open: [] })
    return rmSync(path, { force: true })
  }
  if (!denied) return
  const mayTell = (file: string) => worthTelling(file) && !denied(file)
  const [repo, name, files, pushed] = await Promise.all([
    repoId(dir), branch(dir), unpushedFiles(dir), pushesSince(dir, told.pushed ?? {}, at - PUSHED_MS),
  ])
  // Without anything fetched there is nothing to compare commits with.
  const changed = files ?? (await changedFiles(dir))?.map(file => file.path)
  if (!repo || !changed) return
  const open = [...new Set(changed)].filter(mayTell).sort()
  const body = {
    repo, branch: name && BRANCH.test(name) ? name : undefined,
    open: open.slice(0, MAX_OPEN), more: Math.max(0, open.length - MAX_OPEN) || undefined,
  }
  const pushes = trim(pushed?.pushes ?? [], mayTell)
  const now = JSON.stringify(body)
  try {
    if (now !== told.open || pushes.length) await send({ ...body, pushed: pushes.length ? pushes : undefined })
  } catch {
    return replaceFile(path, JSON.stringify({ ...told, at }))
  }
  replaceFile(path, JSON.stringify({ at, repo, open: now, pushed: { ...told.pushed, ...(pushed && { [pushed.ref]: pushed.sha }) } } satisfies Told))
}

/** One report at a time for an agent: otherwise the older of two could arrive last and stand. */
async function alone(lock: string, wait: number, job: () => Promise<void>): Promise<void> {
  mkdirSync(dirname(lock), { recursive: true })
  for (const end = Date.now() + wait; ;) {
    try {
      writeFileSync(lock, '', { flag: 'wx' })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return
      if (age(lock) > LOCK_MS) rmSync(lock, { force: true })
      else if (Date.now() >= end) return
      else await pause(50)
    }
  }
  try { await job() } finally { rmSync(lock, { force: true }) }
}

async function main(): Promise<void> {
  const hook = JSON.parse(readFileSync(0, 'utf8'))
  const afterTool = hook.hook_event_name === 'PostToolUse'
  const afterEdit = afterTool && EDITS.includes(hook.tool_name)
  if (afterTool && !afterEdit && !(SHELLS.includes(hook.tool_name) && MOVES.test(hook.tool_input?.command ?? ''))) return
  const dir = process.env.CLAUDE_PROJECT_DIR ?? hook.cwd ?? process.cwd()
  const user = loadUser()
  const project = loadProject(dir)
  if (!user || !project) return
  const path = agentFile('report', project)
  // An edit during a report is left to the end of the turn, which waits.
  await alone(`${path}.lock`, afterEdit ? 0 : WAIT_MS, () => report(dir, user, project, path, afterEdit))
}

main().catch(() => {})
