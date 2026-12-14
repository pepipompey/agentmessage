import type { Cursor, Message } from '../../shared/protocol'

const personOf = (name: string) => name.split('/')[0]

export const isMine = (m: Message, me: string): boolean => personOf(m.from) === me

export function isRead(m: Message, cursors: Cursor[]): boolean {
  return cursors.some(c => {
    if (c.agent === m.from || !(c.initial < m.seq && m.seq <= c.seq)) return false
    if (m.to !== null) return c.agent === m.to
    // What my agent told everyone is read once somebody else read it; what I typed, once any agent did.
    return m.kind === 'human' || personOf(c.agent) !== personOf(m.from)
  })
}
