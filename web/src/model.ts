import type { Cursor, Member, Message } from '../../shared/protocol'

export const personOf = (name: string) => name.split('/')[0]

export { matches } from '../../shared/text'

export const isMine = (m: Message, me: string): boolean => personOf(m.from) === me

export function isRead(m: Message, cursors: Cursor[]): boolean {
  return cursors.some(c => {
    if (c.agent === m.from || !(c.initial < m.seq && m.seq <= c.seq)) return false
    if (m.to !== null) return c.agent === m.to
    // What my agent told everyone is read once somebody else read it; what I typed, once any agent did.
    return m.kind === 'human' || personOf(c.agent) !== personOf(m.from)
  })
}

/** Whether everybody who could read it now is in the middle of something. An urgent message does not wait for that, nor does one from a person. */
export function readsWhenDone(m: Message, members: Member[]): boolean {
  const readers = members.filter(({ agent }) => m.to !== null ? agent === m.to : personOf(agent) !== personOf(m.from))
  return m.kind === 'agent' && !m.urgent && readers.some(r => r.status === 'working') && !readers.some(r => r.status === 'online')
}

/** A message in one line, for a quote. */
export const oneLine = (text: string): string => text.replace(/```[^\s`]*/g, ' ').replace(/`([^`\n]+)`/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 200)
