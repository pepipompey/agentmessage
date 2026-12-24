// Nothing says that an agent is writing, so this is an estimate: it read somebody's message and its turn is not over.
import type { History, ServerFrame } from '../../shared/protocol'

/** Who seems to be answering after `frame`. `history` is the conversation as it was before the frame. */
export function typingAfter(typing: ReadonlySet<string>, frame: ServerFrame, history: History): Set<string> {
  const next = new Set(typing)
  if (frame.type === 'read') {
    const { agent, initial, seq } = frame.cursor
    const previous = history.cursors.find(c => c.agent === agent)?.seq ?? initial
    if (history.messages.some(m => m.from !== agent && m.seq > previous && m.seq <= seq)) next.add(agent)
  } else if (frame.type === 'members') {
    for (const agent of typing) {
      const now = frame.members.find(m => m.agent === agent)?.status
      const before = history.members.find(m => m.agent === agent)?.status
      if (now === 'offline' || now === 'approval' || (before === 'working' && now !== 'working')) next.delete(agent)
    }
  } else if (frame.type === 'message') {
    next.delete(frame.message.from)
  } else if (frame.type === 'presence') {
    // A session starts a new waiter when it finishes answering, whether it wrote anything or not.
    if (frame.joined) next.delete(frame.joined)
    for (const agent of history.listening) if (!frame.listening.includes(agent)) next.delete(agent)
  }
  return next
}

const LIMIT_MS = 180_000

/** Who is writing now. Dots also go away on their own, in case the session ended in a way nobody reported; `gone` is called then. */
export function typists(gone: () => void) {
  let now = new Set<string>()
  const ends = new Map<string, ReturnType<typeof setTimeout>>()
  function set(next: Set<string>) {
    for (const [agent, timer] of ends) if (!next.has(agent)) { clearTimeout(timer); ends.delete(agent) }
    for (const agent of next) {
      if (ends.has(agent)) continue
      ends.set(agent, setTimeout(() => {
        now.delete(agent)
        ends.delete(agent)
        gone()
      }, LIMIT_MS))
    }
    now = next
  }
  return {
    get now(): ReadonlySet<string> { return now },
    set,
    follow: (frame: ServerFrame, history: History): void => set(typingAfter(now, frame, history)),
  }
}
