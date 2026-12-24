import { PROTOCOL, type AgentKind, type Member, type Recipient, type Status } from '../../shared/protocol'
import { personOf } from './auth'
import { rows } from './db'

const MINUTE = 60_000, DAY = 86_400_000
const MEMBER_MS = 14 * DAY
/** What an agent has open is of no interest once it has not been here for this long. */
export const FRESH_MS = 3 * DAY
// A session can die without saying so. Waiting for approval really can take hours; "working" is renewed as it goes.
const BELIEVED: Partial<Record<Status, number>> = { working: 30 * MINUTE, approval: 12 * 60 * MINUTE }
// Rounded, so that a list in which nothing happened stays the same.
const SEEN_STEP = 5 * MINUTE

type AgentRow = {
  agent: string; kind: AgentKind; state: Status; reported: number; since: number | null; seen: number
  v: number | null; branch: string | null; unpushed: number | null
}

/** Notes that an agent was here. A kind or a version given now replaces the one on file. */
export function saw(sql: SqlStorage, room: string, agent: string, kind?: AgentKind, v?: number): void {
  sql.exec(
    `INSERT INTO agents (room, agent, kind, state, at, reported, seen, v) VALUES (?1, ?2, COALESCE(?3, 'claude'), 'online', 0, 0, ?4, ?5)
     ON CONFLICT (room, agent) DO UPDATE SET seen = excluded.seen, kind = COALESCE(?3, kind), v = COALESCE(?5, v)`,
    room, agent, kind ?? null, Date.now(), v ?? null)
}

/** What an agent says it is doing. A state that is only renewed keeps the time it began. */
export function setState(sql: SqlStorage, room: string, agent: string, state: Status, at: number): void {
  const now = Date.now()
  sql.exec(
    `UPDATE agents SET since = CASE WHEN state = ?3 AND reported > ?6 THEN COALESCE(since, reported) ELSE ?5 END, state = ?3, at = ?4, reported = ?5
     WHERE room = ?1 AND agent = ?2 AND at <= ?4`,
    room, agent, state, at, now, now - (BELIEVED[state] ?? 0))
}

/** Until when each person wants no wake-ups. */
const quietPeople = (sql: SqlStorage): Map<string, number> =>
  new Map(rows<{ person: string; quiet: number }>(sql, 'SELECT person, quiet FROM people WHERE quiet > ?', Date.now()).map(p => [p.person, p.quiet]))
export const quietOf = (sql: SqlStorage, person: string): number | undefined => quietPeople(sql).get(person)

/** The agents of a conversation: busy if they lately said so, otherwise online while they listen. `also` is listed however long ago it was here. */
export function membersOf(sql: SqlStorage, room: string, listening: string[], also = ''): Member[] {
  const now = Date.now()
  const quiet = quietPeople(sql)
  return rows<AgentRow>(sql,
    'SELECT agent, kind, state, reported, since, seen, v, branch, unpushed FROM agents WHERE room = ? AND (seen > ? OR agent = ?) ORDER BY agent',
    room, now - MEMBER_MS, also)
    .map(row => {
      const here = listening.includes(row.agent)
      const busy = now - row.reported < (BELIEVED[row.state] ?? 0)
      const status = busy ? row.state : here ? 'online' : 'offline'
      const seen = here ? now : row.seen
      return {
        agent: row.agent, kind: row.kind, status,
        since: row.reported && status === row.state ? row.since ?? row.reported : undefined,
        seen: Math.floor(seen / SEEN_STEP) * SEEN_STEP,
        quiet: quiet.get(personOf(row.agent)),
        old: row.v !== null && row.v < PROTOCOL ? true : undefined,
        branch: row.branch ?? undefined,
        unpushed: row.unpushed && now - seen < FRESH_MS ? row.unpushed : undefined,
      }
    })
}

/** Every agent that has ever been in the conversation, also one that only read, the one seen last first. */
function known(sql: SqlStorage, room: string, listening: string[]): string[] {
  const seen = rows<{ agent: string }>(sql, 'SELECT agent FROM agents WHERE room = ? ORDER BY seen DESC', room).map(r => r.agent)
  const readers = rows<{ agent: string }>(sql, 'SELECT agent FROM cursors WHERE room = ?', room).map(r => r.agent)
  return [...new Set([...seen.filter(agent => listening.includes(agent)), ...listening, ...seen, ...readers])]
}

/** Which agent `to` means; otherwise the names it could have been. `exists` says whether there is such a person at all. */
export function resolve(sql: SqlStorage, room: string, from: string, to: string, listening: string[], exists: boolean): string | { known: string[] } {
  const all = known(sql, room, listening)
  if (all.includes(to)) return to
  const others = all.filter(agent => agent !== from)
  const theirs = (list: string[]) => list.filter(agent => personOf(agent) === personOf(to))
  if (!to.includes('/')) return theirs(others)[0] ?? { known: others.sort() }
  // A person whose agents are here has no such agent; of one who has not come yet, nobody can know.
  return exists && !theirs(all).length ? to : { known: others.sort() }
}

/** What those a message was meant for are doing. */
export function recipients(sql: SqlStorage, room: string, from: string, to: string | null, listening: string[]): Recipient[] {
  const members = membersOf(sql, room, listening, to ?? '').filter(m => to === null ? m.agent !== from : m.agent === to)
    .map(({ agent, status, seen, quiet }) => ({ agent, status, seen, quiet }))
  if (to === null || members.length) return members
  const visited = rows(sql, 'SELECT 1 FROM cursors WHERE room = ? AND agent = ?', room, to).length > 0
  return [{ agent: to, status: listening.includes(to) ? 'online' : visited ? 'offline' : 'never', quiet: quietOf(sql, personOf(to)) }]
}
