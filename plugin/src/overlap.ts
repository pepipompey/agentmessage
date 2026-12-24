// Before an edit: has a colleague's agent changed the same file? Answered from the copy that the waiter keeps, so no request is made.
import { appendFileSync, existsSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import type { WorkFile } from '../../shared/protocol'
import { loadProject, readJson } from './config'
import type { HookInput } from './decide'
import { arrived, contains, repoId, repository } from './git'
import { say } from './i18n'
import { span } from './people'
import { real } from './places'
import { age, agentFile, readState, stateFile } from './state'

const EDITS = ['Edit', 'Write', 'NotebookEdit']
// The waiter touches the copy every half a minute while it is connected.
const FRESH_MS = 120_000
// However much a colleague reports of a file, it stops the edits of a session at most this often.
const AGAIN_MS = 3_600_000

/** The nearest folder that exists: a file may be written into a new one. */
const folderOf = (path: string): string => existsSync(dirname(path)) ? dirname(path) : folderOf(dirname(path))

/** A line of what was said already: whose file, what about it, and when. */
type Warned = [repo: string, path: string, person: string, about: string, at: number]
const note = ({ repo, path, agent, state, sha = '' }: WorkFile): Warned => [repo, path, agent.split('/')[0], `${agent} ${state} ${sha}`, Date.now()]

/** Why to stop this edit, once for each change of a colleague's; null lets it through. */
export async function overlap({ tool_name, tool_input = {}, cwd, session_id: session }: HookInput, project: string): Promise<string | null> {
  const given = tool_input.file_path ?? tool_input.notebook_path
  if (!EDITS.includes(tool_name ?? '') || typeof given !== 'string' || !session) return null
  const mine = loadProject(project)
  const copy = mine && agentFile('work', mine)
  if (!copy || age(copy) > FRESH_MS) return null

  const target = real(resolve(cwd ?? project, given)).split(sep).join('/').normalize()
  const warned = (readState(session, 'warned') ?? '').split('\n').filter(Boolean).map(text => JSON.parse(text) as Warned)
  const said = (file: WorkFile) => {
    const [repo, path, person, about, now] = note(file)
    return warned.some(old => old[0] === repo && old[1] === path && old[2] === person && (old[3] === about || now - old[4] < AGAIN_MS))
  }
  const named = (readJson(copy) as unknown as WorkFile[]).filter(file => target.endsWith(`/${file.path.normalize()}`) && !said(file))
  if (!named.length) return null

  // The repository of the file itself, which need not be the project's: the agent may work in a worktree.
  const folder = folderOf(target)
  const [where, repo] = await Promise.all([repository(folder), repoId(folder)])
  if (!where) return null
  const path = relative(real(where.root).normalize(), target).split(sep).join('/')
  const clashes: WorkFile[] = []
  for (const file of named) {
    if (file.repo !== repo || file.path.normalize() !== path) continue
    if (file.state === 'open' || (await contains(folder, file.sha ?? '') === false && !await arrived(folder, file.sha!, path, file.at))) clashes.push(file)
  }
  if (!clashes.length) return null
  // Written down first. If that fails the edit goes through: it must not be stopped again and again.
  appendFileSync(stateFile(session, 'warned'), clashes.map(file => `${JSON.stringify(note(file))}\n`).join(''))
  const what = clashes.map(({ agent, state, at }) => say(state === 'open' ? 'clashOpen' : 'clashPushed', { who: agent, time: span(Date.now() - at) }))
  return say('clash', { what: what.join('; ') })
}
