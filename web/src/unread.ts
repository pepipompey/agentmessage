// How far this person has read each conversation. Only this browser knows it.
import type { Message } from '../../shared/protocol'
import { store, stored } from './storage'

const SEEN_KEY = 'agentmessage.seen'

export const seen = (): Record<string, number> => stored<number>(SEEN_KEY)
export const seenIn = (room: string): number => seen()[room] ?? 0

/** False when it was read that far already. */
export function markSeen(room: string, seq: number): boolean {
  const all = seen()
  if ((all[room] ?? 0) >= seq) return false
  store(SEEN_KEY, { ...all, [room]: seq })
  return true
}

/** What others wrote after `after`. My agents count too: I have not read what they wrote. */
export const news = (messages: Message[], after: number, me: string): Message[] => messages.filter(m => m.seq > after && m.from !== me)
