// Which files the agents of a conversation have changed, as they report it.
import type { WorkFile } from '../../shared/protocol'
import { FRESH_MS } from './agents'
import { personOf } from './auth'
import { rows } from './db'

// Every waiter gets the whole list whenever it changes.
const MAX_FILES = 2000

/** A report as it is after checking. */
export type Report = { repo: string; branch: string | null; open: string[]; more: number; pushed: { path: string; sha: string }[] }

/** How many other agents of the same person have lately reported files here. */
export const reporting = (sql: SqlStorage, room: string, agent: string): number =>
  rows<{ agent: string }>(sql, 'SELECT agent FROM agents WHERE room = ? AND unpushed IS NOT NULL AND seen > ? AND agent != ?', room, Date.now() - FRESH_MS, agent)
    .filter(other => personOf(other.agent) === personOf(agent)).length

/** Stores what an agent reported. Says whether the files are any different from before, and whether the member is. */
export function saveWork(sql: SqlStorage, room: string, agent: string, { repo, branch, open, more, pushed }: Report): { files: boolean; member: boolean } {
  const now = Date.now()
  let written = 0
  const write = (query: string, ...bindings: SqlStorageValue[]) => { written += sql.exec(query, ...bindings).rowsWritten }
  const wanted = new Set(open)
  for (const { path } of rows<{ path: string }>(sql, "SELECT path FROM work WHERE room = ? AND agent = ? AND state = 'open'", room, agent)) {
    if (!wanted.has(path)) write("DELETE FROM work WHERE room = ? AND agent = ? AND state = 'open' AND path = ?", room, agent, path)
  }
  // A file that stays keeps the time it was first reported.
  for (const path of wanted) {
    write(`INSERT INTO work (room, agent, state, path, repo, at) VALUES (?, ?, 'open', ?, ?, ?)
      ON CONFLICT DO UPDATE SET repo = excluded.repo, at = excluded.at WHERE repo != excluded.repo`, room, agent, path, repo, now)
  }
  for (const { path, sha } of pushed) {
    write(`INSERT INTO work (room, agent, state, path, repo, sha, at) VALUES (?, ?, 'pushed', ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET repo = excluded.repo, sha = excluded.sha, at = excluded.at WHERE repo != excluded.repo OR sha != excluded.sha`,
      room, agent, path, repo, sha, now)
  }
  const member = sql.exec('UPDATE agents SET branch = ?1, unpushed = ?2 WHERE room = ?3 AND agent = ?4 AND (branch IS NOT ?1 OR unpushed IS NOT ?2)',
    branch, wanted.size + more, room, agent).rowsWritten > 0
  return { files: written > 0, member }
}

/** Files that still matter: open ones of agents who were here lately, and what was pushed in the last days. */
export function workOf(sql: SqlStorage, room: string, listening: string[]): WorkFile[] {
  const since = Date.now() - FRESH_MS
  const here = new Set([...listening, ...rows<{ agent: string }>(sql, 'SELECT agent FROM agents WHERE room = ? AND seen > ?', room, since).map(r => r.agent)])
  const files = rows<{ agent: string; state: 'open' | 'pushed'; path: string; repo: string; sha: string | null; at: number }>(sql,
    'SELECT agent, state, path, repo, sha, at FROM work WHERE room = ? ORDER BY agent, state, path', room)
    .filter(w => w.state === 'pushed' ? w.at > since : here.has(w.agent))
    .map(({ agent, repo, path, state, sha, at }) => ({ agent, repo, path, state, sha: sha ?? undefined, at }))
  if (files.length <= MAX_FILES) return files
  const newest = new Set(files.toSorted((a, b) => b.at - a.at).slice(0, MAX_FILES))
  return files.filter(file => newest.has(file))
}

/** Once in a while: what nobody will be shown again. */
export function dropOldWork(sql: SqlStorage): void {
  sql.exec("DELETE FROM work WHERE state = 'pushed' AND at < ?", Date.now() - FRESH_MS)
}
