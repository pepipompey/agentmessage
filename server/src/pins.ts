import { MAX_PINS, type Pin } from '../../shared/protocol'
import { rows } from './db'
import type { Row } from './messages'

type PinRow = { seq: number; room: string; sender: string; text: string; ts: number; by: string; at: number }
export const pinsOf = (sql: SqlStorage, room: string): Pin[] =>
  rows<PinRow>(sql, 'SELECT * FROM pins WHERE room = ? ORDER BY seq', room).map(({ sender, ...rest }) => ({ ...rest, from: sender }))

/** Pins a message or takes the pin off. `ok` means it already was that way. */
export function setPin(sql: SqlStorage, room: string, seq: number, by: string, remove: boolean): 'changed' | 'ok' | 'no_message' | 'too_many_pins' {
  const pins = pinsOf(sql, room)
  if (pins.some(pin => pin.seq === seq) === !remove) return 'ok'
  if (remove) sql.exec('DELETE FROM pins WHERE room = ? AND seq = ?', room, seq)
  else {
    const [message] = rows<Row>(sql, 'SELECT * FROM messages WHERE room = ? AND seq = ?', room, seq)
    if (!message) return 'no_message'
    if (pins.length >= MAX_PINS) return 'too_many_pins'
    sql.exec('INSERT INTO pins (room, seq, sender, text, ts, "by", at) VALUES (?, ?, ?, ?, ?, ?, ?)', room, seq, message.sender, message.text, message.ts, by, Date.now())
  }
  return 'changed'
}
