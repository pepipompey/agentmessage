import { ASKING_OWNER, type OpenQuestion } from '../../shared/protocol'
import { personOf } from './auth'
import { rows } from './db'
import { PREVIEW_LENGTH, type Row } from './messages'

/** A question nobody answered in this time is not waited for any more. */
const QUESTION_MS = 7 * 86_400_000

/** Some keyboards add a variation selector that changes nothing on this emoji. */
export const handsOver = (emoji: string | null | undefined) => emoji?.replace('\uFE0F', '') === ASKING_OWNER

// The index is named because SQLite would rather go through all messages of the conversation.
export function openQuestions(sql: SqlStorage, room: string): OpenQuestion[] {
  return rows<{ seq: number; sender: string; recipient: string; text: string; ts: number }>(sql,
    'SELECT seq, sender, recipient, text, ts FROM messages INDEXED BY messages_ask WHERE ask = 1 AND closed_by IS NULL AND room = ? AND ts > ? ORDER BY seq',
    room, Date.now() - QUESTION_MS)
    .map(({ seq, sender, recipient, text, ts }) => ({
      seq, room, from: sender, to: recipient, text: text.slice(0, PREVIEW_LENGTH), ts,
      owner: rows<{ sender: string; emoji: string }>(sql, 'SELECT sender, emoji FROM reactions WHERE room = ? AND seq = ?', room, seq)
        .some(r => handsOver(r.emoji) && personOf(r.sender) === personOf(recipient)),
    }))
}

/** The question that a message about to be stored answers. */
export function answeredBy(sql: SqlStorage, { room, from, to, ask, replyTo }: { room: string; from: string; to: string | null; ask?: boolean; replyTo?: number }): number | undefined {
  // Asking back is not an answer, unless it says that it is one.
  if (replyTo === undefined && (to === null || ask)) return undefined
  const open = openQuestions(sql, room)
  if (replyTo !== undefined) return open.find(q => q.seq === replyTo && q.from !== from && personOf(q.to) === personOf(from))?.seq
  // Without saying which, it can only be meant for a question that is the only one and that the agent has read.
  // One that waits for the owner is not over because the agent wrote about something else meanwhile.
  const [only, ...others] = open.filter(q => q.from === to && q.to === from)
  if (!only || others.length || only.owner) return undefined
  const [cursor] = rows<{ seq: number }>(sql, 'SELECT seq FROM cursors WHERE room = ? AND agent = ?', room, from)
  return cursor && cursor.seq >= only.seq ? only.seq : undefined
}

export function markAnswered(sql: SqlStorage, seq: number, by: number): void {
  sql.exec('UPDATE messages SET closed_by = ? WHERE seq = ? AND ask = 1 AND closed_by IS NULL', by, seq)
}

/** The question a stored message closed. */
export const closedBy = (sql: SqlStorage, { room, seq }: Pick<Row, 'room' | 'seq'>): number | undefined =>
  rows<{ seq: number }>(sql, 'SELECT seq FROM messages INDEXED BY messages_ask WHERE ask = 1 AND room = ? AND closed_by = ?', room, seq)[0]?.seq
