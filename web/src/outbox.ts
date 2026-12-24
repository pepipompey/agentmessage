// Messages on their way to the server. Each has an id made here, so that trying again never stores it twice.
import type { Message, PostBody, PostResult } from '../../shared/protocol'
import type { Draft } from './drafts'
import { store, stored } from './storage'

// Kept for this window only: another one must not offer to send what this one is just sending.
const OUTBOX_KEY = 'agentmessage.outbox'

export type Reason = 'tooLong' | 'tooMany' | 'unknownRecipient' | 'gone'
/** `after`: the newest message there was when it was first sent, so whatever the server made of it is newer. */
export type Waiting = Draft & { id: string; room: string; at: number; after?: number; failed?: true; reason?: Reason }

type Options = {
  me: () => string
  /** The newest message this page knows of, 0 when it knows of none. */
  newest: () => number
  post: (body: PostBody) => Promise<PostResult>
  /** After every change of what waits in a room. */
  changed: (room: string) => void
  /** The server took a message it has not announced yet. */
  delivered: (sent: Waiting, seq: number) => void
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')

/** Why it will not help to try again at once; nothing when it might. */
function reasonOf({ status, code }: { status?: number; code?: string }): Reason | undefined {
  return status === 413 ? 'tooLong' : status === 429 ? 'tooMany' : code === 'unknown_recipient' ? 'unknownRecipient' : code === 'bad_reply' ? 'gone' : undefined
}

export function createOutbox({ me, newest, post, changed, delivered }: Options) {
  // The page went away before it learnt how these ended.
  const entries = new Map(Object.values(stored<Waiting>(OUTBOX_KEY, sessionStorage)).map(entry => [entry.id, { ...entry, failed: true as true | undefined }]))
  const known = new Set<number>()
  let queue = Promise.resolve()

  const keep = () => store(OUTBOX_KEY, Object.fromEntries(entries), sessionStorage)
  const save = (room: string) => {
    keep()
    changed(room)
  }

  async function deliver(id: string) {
    const entry = entries.get(id)
    if (!entry) return
    const { room, text, to, replyTo } = entry
    entry.after ??= newest()
    keep()
    try {
      const { seq } = await post({ room, text, id, ...(to && { to }), ...(replyTo && { replyTo }) })
      // Announced and drawn before the answer came.
      if (!entries.delete(id)) return
      known.add(seq)
      delivered(entry, seq)
      save(room)
    } catch (error) {
      if (!entries.has(id)) return
      entries.set(id, { ...entry, failed: true, reason: reasonOf(error as object) })
      save(room)
    }
  }
  /** What says the same as `message`. One the server refused for a reason is not stored anywhere. */
  function alike(message: Message, among = [...entries.values()]): Waiting | undefined {
    const same = among.filter(entry => !entry.reason && entry.room === message.room && entry.text === message.text
      && (entry.to ?? null) === message.to && (message.replyTo === undefined || entry.replyTo === message.replyTo))
    return same.find(entry => !entry.failed) ?? same[0]
  }
  function take(entry: Waiting | undefined, seq: number): string | undefined {
    if (!entry) return undefined
    known.add(seq)
    entries.delete(entry.id)
    keep()
    return entry.id
  }
  const strange = (message: Message) => message.from !== me() || known.has(message.seq)

  // One after another, so that they arrive in the order they were written.
  const enqueue = (id: string) => { queue = queue.then(() => deliver(id)) }

  return {
    list: (room: string): Waiting[] => [...entries.values()].filter(entry => entry.room === room),
    /** Whether a message is on its way right now. */
    get sending(): boolean { return [...entries.values()].some(entry => !entry.failed) },
    send(message: Draft & { room: string }): void {
      const id = newId()
      entries.set(id, { ...message, id, at: Date.now(), failed: undefined })
      save(message.room)
      enqueue(id)
    },
    retry(id: string): void {
      const entry = entries.get(id)
      if (!entry?.failed) return
      const { reason: _, ...rest } = entry
      entries.set(id, { ...rest, failed: undefined })
      save(entry.room)
      enqueue(id)
    },
    discard(id: string): void {
      const entry = entries.get(id)
      if (entries.delete(id)) save(entry!.room)
    },
    /** Which waiting message the server has just announced as `message`. An older server does not send the id back, so what was said decides. */
    claim(message: Message, id?: string): string | undefined {
      if (strange(message)) return undefined
      return take(id ? entries.get(id) : alike(message), message.seq)
    },
    /** The same for a message out of a loaded conversation, which never has an id: its announcement was missed. */
    claimLoaded(message: Message): string | undefined {
      if (strange(message)) return undefined
      return take(alike(message, [...entries.values()].filter(({ after }) => after && message.seq > after)), message.seq)
    },
    clear(): void {
      entries.clear()
      store(OUTBOX_KEY, {}, sessionStorage)
    },
  }
}
