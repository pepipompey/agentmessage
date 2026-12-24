import { PAGE_BYTES, type Message, type Reaction } from '../../shared/protocol'
import { matches } from '../../shared/text'
import { personOf } from './auth'
import { rows } from './db'

export const PREVIEW_LENGTH = 200
// A search reads this many of the newest messages and no more: every row looked at counts on the free plan.
const SEARCHED = 5000
// Enough to find SENDS_PER_MINUTE of one person among those of the others.
const RECENT = 200

export type Row = {
  seq: number; room: string; sender: string; kind: 'agent' | 'human'; recipient: string | null; text: string; ts: number
  urgent: number | null; ask: number | null; closed_by: number | null; reply_to: number | null; git: string | null; client_id: string | null
}
/** What says nothing stays undefined and so is not in the JSON: an older client sees the message it knows. */
export const toMessage = (row: Row): Message => ({
  seq: row.seq, room: row.room, from: row.sender, kind: row.kind, to: row.recipient, text: row.text, ts: row.ts,
  urgent: row.urgent ? true : undefined, ask: row.ask ? true : undefined,
  replyTo: row.reply_to ?? undefined, git: row.git ? JSON.parse(row.git) : undefined,
})

export type ReactionRow = { id: number; room: string; seq: number; sender: string; emoji: string; ts: number }
export const toReaction = ({ sender, ...rest }: ReactionRow): Reaction => ({ ...rest, from: sender })

const encoder = new TextEncoder()
/** The text as the reader's plugin escapes it: & < > become 5, 4 and 4 bytes. */
const escapedLength = (text: string) => encoder.encode(text.replace(/&/g, '&amp;').replace(/[<>]/g, '&lt;')).length

/** As many from the start as fit into `limit`; the first one comes whatever its size. */
export function fitting<T extends { text: string }>(items: T[], limit = PAGE_BYTES): T[] {
  let bytes = 0
  const over = items.findIndex((item, i) => (bytes += escapedLength(item.text)) > limit && i > 0)
  return over < 0 ? items : items.slice(0, over)
}
export const sizeOf = (items: { text: string }[]) => items.reduce((sum, item) => sum + escapedLength(item.text), 0)

/** The newest messages whose text contains `query`, newest first, at most `max`. Without a room it looks into all but the deleted ones. */
export function find(sql: SqlStorage, query: string, max: number, room?: string): Message[] {
  const found: Message[] = []
  // Read one by one, so that it stops at the last one wanted.
  const newest = room === undefined
    ? sql.exec<Row>('SELECT * FROM messages ORDER BY seq DESC LIMIT ?', SEARCHED)
    : sql.exec<Row>('SELECT * FROM messages WHERE room = ? ORDER BY seq DESC LIMIT ?', room, SEARCHED)
  for (const row of newest) {
    if (row.room.includes('#') || !matches(query, row.text)) continue
    found.push(toMessage(row))
    if (found.length === max) break
  }
  return found
}

/** How many messages this person, or their agents, wrote to the room in the last minute. */
export function recentlySent(sql: SqlStorage, room: string, from: string): number {
  let sent = 0
  // Read one by one, so that in a quiet conversation it ends at the first message.
  for (const row of sql.exec<{ sender: string; ts: number }>('SELECT sender, ts FROM messages WHERE room = ? ORDER BY seq DESC LIMIT ?', room, RECENT)) {
    if (row.ts <= Date.now() - 60_000) break
    if (personOf(row.sender) === personOf(from)) sent++
  }
  return sent
}

/** The same for urgent ones in the last hour. */
export const urgentlySent = (sql: SqlStorage, room: string, from: string): number =>
  rows<{ sender: string }>(sql, 'SELECT sender FROM messages INDEXED BY messages_urgent WHERE urgent = 1 AND room = ? AND ts > ?', room, Date.now() - 3_600_000)
    .filter(row => personOf(row.sender) === personOf(from)).length
