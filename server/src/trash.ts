// A deleted conversation keeps its rows for a while, under a name that no request can carry.
// Whatever goes through all conversations has to leave out names with a #.
import { PAGE_SIZE, TRASH_DAYS, type Cursor, type Trash } from '../../shared/protocol'
import { ROOM_TABLES, rows } from './db'
import { firstTo } from './reading'

const TRASH_MS = TRASH_DAYS * 86_400_000
const hidden = ({ room, id }: { room: string; id: string }) => `${room}#${id}`

function erase(sql: SqlStorage, room: string): void {
  for (const table of ROOM_TABLES) sql.exec(`DELETE FROM ${table} WHERE room = ?`, room)
}

/** Takes a conversation away from under its name. Those who listen stay in it: they are there for whoever writes next. */
export function putAside(sql: SqlStorage, room: string, by: string, listening: string[]): void {
  const staying = rows<{ agent: string }>(sql, 'SELECT agent, kind, state, at, reported, seen, v, since FROM agents WHERE room = ?', room)
    .filter(row => listening.includes(row.agent))
  clear(sql, room, by)
  for (const row of staying) {
    sql.exec('INSERT INTO agents (room, agent, kind, state, at, reported, seen, v, since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', room, ...Object.values(row))
  }
}

/** One without a message or a pin has nothing worth keeping. */
function clear(sql: SqlStorage, room: string, by: string): void {
  const [{ messages }] = rows<{ messages: number }>(sql, 'SELECT COUNT(*) AS messages FROM messages WHERE room = ?', room)
  if (!messages && !rows(sql, 'SELECT 1 FROM pins WHERE room = ? LIMIT 1', room).length) return erase(sql, room)
  const id = crypto.randomUUID()
  sql.exec('INSERT INTO trash (id, room, "by", at, messages) VALUES (?, ?, ?, ?, ?)', id, room, by, Date.now(), messages)
  // The sender's ids only serve a repeated request; kept, they could clash with the same ones after a restore.
  sql.exec('UPDATE messages SET client_id = NULL WHERE room = ? AND client_id IS NOT NULL', room)
  for (const table of ROOM_TABLES) sql.exec(`UPDATE ${table} SET room = ? WHERE room = ?`, hidden({ room, id }), room)
}

export const trashed = (sql: SqlStorage): Trash[] =>
  rows<Trash>(sql, 'SELECT id, room, "by", at, messages FROM trash WHERE at > ? ORDER BY at DESC, rowid DESC', Date.now() - TRASH_MS)

const entry = (sql: SqlStorage, id: string) => trashed(sql).find(t => t.id === id)

/** Makes one position out of two, for everybody who has one under the live name. Better to show a message twice than never. */
function joinPositions(sql: SqlStorage, old: string, room: string): void {
  type Position = Cursor & { reacted: number }
  const positions = (name: string) => rows<Position>(sql, 'SELECT agent, initial, seq, reacted FROM cursors WHERE room = ?', name)
  const first = (query: string, ...bindings: SqlStorageValue[]) => rows<{ first: number | null }>(sql, query, ...bindings)[0]?.first ?? Infinity
  const unread = (name: string, { agent, seq }: Position) =>
    first('SELECT MIN(seq) AS first FROM messages WHERE room = ? AND seq > ? AND sender != ?', name, seq, agent)
  const unseen = (name: string, agent: string, reacted: number) =>
    first(`SELECT MIN(r.id) AS first FROM reactions r JOIN messages m ON m.seq = r.seq
      WHERE r.room = ? AND r.id > ? AND m.sender = ? AND r.sender != ?`, name, reacted, agent, agent)

  const before = new Map(positions(old).map(p => [p.agent, p]))
  const last = rows<{ last: number | null }>(sql, 'SELECT MAX(seq) AS last FROM messages WHERE room = ?', old)[0].last ?? 0
  // Where somebody new would start in the two together.
  const start = first('SELECT seq AS first FROM messages WHERE room IN (?, ?) ORDER BY seq DESC LIMIT 1 OFFSET ?', old, room, PAGE_SIZE - 1)
  for (const now of positions(room)) {
    const { agent } = now
    const then = before.get(agent)
    const next = Math.min(unread(room, now), then ? unread(old, then) : firstTo(sql, old, agent))
    const seq = Math.min(next - 1, Math.max(now.seq, then ? then.seq : start === Infinity ? 0 : start - 1))
    // Somebody who was only in the new one has read nothing of the old one.
    const initial = then ? then.initial : Math.min(seq, Math.max(now.initial, last))
    const seen = then?.reacted ?? 0
    const reacted = Math.min(Math.min(unseen(room, agent, now.reacted), unseen(old, agent, seen)) - 1, Math.max(now.reacted, seen))
    sql.exec('UPDATE cursors SET initial = ?, seq = ?, reacted = ? WHERE room = ? AND agent = ?', initial, seq, reacted, room, agent)
  }
}

/** Gives a conversation its name back and returns it. If the name lives again, the two become one. */
export function bringBack(sql: SqlStorage, id: string): string | null {
  const found = entry(sql, id)
  if (!found) return null
  const { room } = found
  const from = hidden(found)
  joinPositions(sql, from, room)
  // An agent that has reported its files since then has said all there is to say about them.
  sql.exec('DELETE FROM work WHERE room = ? AND agent IN (SELECT agent FROM agents WHERE room = ? AND unpushed IS NOT NULL)', from, room)
  // Of the others the old conversation knows more than the new one: a message alone says nothing about its agent.
  sql.exec(
    `UPDATE agents SET kind = CASE WHEN agents.v IS NULL THEN old.kind ELSE agents.kind END, v = COALESCE(agents.v, old.v),
       branch = CASE WHEN agents.unpushed IS NULL THEN old.branch ELSE agents.branch END, unpushed = COALESCE(agents.unpushed, old.unpushed)
     FROM (SELECT * FROM agents WHERE room = ?1) AS old WHERE agents.room = ?2 AND agents.agent = old.agent`, from, room)
  for (const table of ROOM_TABLES) sql.exec(`UPDATE OR IGNORE ${table} SET room = ? WHERE room = ?`, room, from)
  // Left behind is what clashed with something newer.
  erase(sql, from)
  sql.exec('DELETE FROM trash WHERE id = ?', id)
  return room
}

export function eraseTrashed(sql: SqlStorage, id: string): boolean {
  const found = entry(sql, id)
  if (!found) return false
  erase(sql, hidden(found))
  sql.exec('DELETE FROM trash WHERE id = ?', id)
  return true
}

/** Really removes what has been deleted for TRASH_DAYS. */
export function emptyTrash(sql: SqlStorage): void {
  for (const old of rows<{ id: string; room: string }>(sql, 'SELECT id, room FROM trash WHERE at <= ?', Date.now() - TRASH_MS)) {
    erase(sql, hidden(old))
    sql.exec('DELETE FROM trash WHERE id = ?', old.id)
  }
}

/** Forgets messages older than `days`, and what is left of a conversation that has none and nothing pinned. */
export function forget(sql: SqlStorage, days: number, now: number): void {
  const before = now - days * 86_400_000
  sql.exec('DELETE FROM messages WHERE ts < ?', before)
  sql.exec('DELETE FROM reactions WHERE NOT EXISTS (SELECT 1 FROM messages m WHERE m.room = reactions.room AND m.seq = reactions.seq)')
  const empty = 'room NOT IN (SELECT room FROM messages UNION SELECT room FROM pins)'
  sql.exec(`DELETE FROM cursors WHERE ${empty}`)
  sql.exec(`DELETE FROM rooms WHERE ${empty}`)
  // Who was here lately may be waiting for the first message, with files that it will not report again.
  sql.exec(`DELETE FROM agents WHERE ${empty} AND (seen < ? OR instr(room, '#') > 0)`, before)
  sql.exec(`DELETE FROM work WHERE ${empty} AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.room = work.room AND a.agent = work.agent)`)
  sql.exec("UPDATE trash SET messages = (SELECT COUNT(*) FROM messages m WHERE m.room = trash.room || '#' || trash.id)")
  sql.exec("DELETE FROM trash WHERE messages = 0 AND NOT EXISTS (SELECT 1 FROM pins p WHERE p.room = trash.room || '#' || trash.id)")
}
