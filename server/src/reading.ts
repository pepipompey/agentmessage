import { PAGE_BYTES, PAGE_SIZE, type Cursor, type Message, type Older, type Reaction, type ReadResult, type RecallResult } from '../../shared/protocol'
import { matches } from '../../shared/text'
import { rows } from './db'
import { find, fitting, sizeOf, toMessage, toReaction, type ReactionRow, type Row } from './messages'
import { pinsOf } from './pins'

/** The first message addressed to an agent. */
export const firstTo = (sql: SqlStorage, room: string, agent: string): number =>
  rows<{ first: number | null }>(sql, 'SELECT MIN(seq) AS first FROM messages WHERE room = ? AND recipient = ?', room, agent)[0].first ?? Infinity

/** The number any reaction had last, in whatever conversation. */
export const lastReaction = (sql: SqlStorage): number =>
  rows<{ seq: number }>(sql, "SELECT seq FROM sqlite_sequence WHERE name = 'reactions'")[0]?.seq ?? 0

/** Where an agent has read up to. A new agent starts 20 messages back, or earlier if something was addressed to it, and stays there. */
export function position(sql: SqlStorage, room: string, agent: string): Cursor {
  const [saved] = rows<Cursor>(sql, 'SELECT agent, initial, seq FROM cursors WHERE room = ? AND agent = ?', room, agent)
  if (saved) return saved
  const [page] = rows<{ seq: number }>(sql, 'SELECT seq FROM messages WHERE room = ? ORDER BY seq DESC LIMIT 1 OFFSET ?', room, PAGE_SIZE - 1)
  const start = Math.min(page ? page.seq - 1 : 0, firstTo(sql, room, agent) - 1)
  sql.exec('INSERT INTO cursors (room, agent, initial, seq) VALUES (?, ?, ?, ?)', room, agent, start, start)
  return { agent, initial: start, seq: start }
}

/** The next page of what an agent has not read, and the reactions of others to its own messages since it last took them. */
export function unreadPage(sql: SqlStorage, room: string, agent: string): ReadResult {
  const { seq } = position(sql, room, agent)
  const messages = fitting(rows<Row>(sql,
    'SELECT * FROM messages WHERE room = ? AND seq > ? AND sender != ? ORDER BY seq LIMIT ?',
    room, seq, agent, PAGE_SIZE).map(toMessage))
  const [{ remaining }] = rows<{ remaining: number }>(sql,
    'SELECT COUNT(*) AS remaining FROM messages WHERE room = ? AND seq > ? AND sender != ?',
    room, messages.at(-1)?.seq ?? seq, agent)
  const [{ reacted }] = rows<{ reacted: number }>(sql, 'SELECT reacted FROM cursors WHERE room = ? AND agent = ?', room, agent)
  const reactions = rows<ReactionRow>(sql,
    // Written so that it starts at the first new one instead of going through all of the conversation.
    `SELECT r.* FROM reactions r NOT INDEXED CROSS JOIN messages m ON m.seq = r.seq
     WHERE r.id > ? AND r.room = ? AND m.room = r.room AND m.sender = ? AND r.sender != ? ORDER BY r.id LIMIT ?`,
    reacted, room, agent, agent, PAGE_SIZE).map(toReaction)
  // Nothing for this agent up to here, so the next reading need not look at the same ones again.
  if (!reactions.length) sql.exec('UPDATE cursors SET reacted = ?1 WHERE room = ?2 AND agent = ?3 AND reacted < ?1', lastReaction(sql), room, agent)
  return { messages, remaining, reactions }
}

/** What was reacted with on these messages, oldest change first. */
function reactionsOn(sql: SqlStorage, room: string, messages: Message[]): Reaction[] {
  if (!messages.length) return []
  return rows<ReactionRow>(sql, 'SELECT * FROM reactions WHERE room = ? AND seq BETWEEN ? AND ? ORDER BY id',
    room, messages[0].seq, messages.at(-1)!.seq).map(toReaction)
}

/** The newest messages, of those before `before` if it is given. One more is asked for to learn whether there are older ones. */
export function pageBefore(sql: SqlStorage, room: string, size: number, before = Number.MAX_SAFE_INTEGER): Older {
  const found = rows<Row>(sql, 'SELECT * FROM messages WHERE room = ? AND seq < ? ORDER BY seq DESC LIMIT ?', room, before, size + 1)
  const messages = found.slice(0, size).reverse().map(toMessage)
  return { messages, more: found.length > size, reactions: reactionsOn(sql, room, messages) }
}

/** The last messages, or those that contain `query`: together with the pins no longer than a page of reading. */
export function lookBack(sql: SqlStorage, room: string, last: number, query?: string): RecallResult {
  const newest = query === undefined
    ? rows<Row>(sql, 'SELECT * FROM messages WHERE room = ? ORDER BY seq DESC LIMIT ?', room, last).map(toMessage)
    : find(sql, query, last, room)
  const pins = fitting(pinsOf(sql, room).filter(pin => query === undefined || matches(query, pin.text)).reverse(), PAGE_BYTES / 2).reverse()
  return { messages: fitting(newest, PAGE_BYTES - sizeOf(pins)).reverse(), pins }
}
