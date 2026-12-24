import { setTimeout as pause } from 'node:timers/promises'
import type { AckBody, PostBody, PostResult, ReactBody, ReadBody, ReadResult, RecallBody, RecallResult, StatusBody, WhoBody, WhoResult, WorkBody } from '../../shared/protocol'
import type { User } from './config'

const SEND_MS = 15_000, SEND_PAUSE_MS = 500

/** `status` 0 means the server could not be reached at all. `known` are the agents it offers instead of one it does not know. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string, readonly known: string[] = []) { super(message) }
  /** Whether the request may have been carried out all the same. */
  get unanswered() { return this.status === 0 || this.status >= 500 }
}

export function createClient({ url, token }: User) {
  const call = async <T>(path: string, body: unknown, timeout = 10_000): Promise<T> => {
    let response: Response
    try {
      response = await fetch(url + path, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      })
    } catch (error) {
      throw new ApiError(0, (error as Error).message)
    }
    if (!response.ok) {
      const refusal = await response.json().catch(() => null) as { error?: string; known?: string[] } | null
      throw new ApiError(response.status, `HTTP ${response.status}`, refusal?.error, refusal?.known)
    }
    if (response.status === 204) return undefined as T
    // An answer that broke off is no answer.
    return await response.json().catch(error => { throw new ApiError(0, (error as Error).message) }) as T
  }
  return {
    // Three tries at most. The server knows by the id that it is the same message, so none of them can store it twice.
    post: async (body: PostBody & { id: string }): Promise<PostResult> => {
      const end = Date.now() + SEND_MS
      for (let left = 2; ; left--) {
        try {
          return await call<PostResult>('/api/messages', body, Math.min(10_000, end - Date.now()))
        } catch (error) {
          if (!(error as ApiError).unanswered || !left || Date.now() + 2 * SEND_PAUSE_MS > end) throw error
          await pause(SEND_PAUSE_MS)
        }
      }
    },
    who: (body: WhoBody, timeout?: number) => call<WhoResult>('/api/who', body, timeout),
    recall: (body: RecallBody) => call<RecallResult>('/api/recall', body),
    status: (body: StatusBody) => call<void>('/api/status', body, 3_000),
    work: (body: WorkBody) => call<void>('/api/work', body, 5_000),
    react: (body: ReactBody) => call<void>('/api/react', body),
    // Looks at what is unread without taking it: the position stays where it is.
    peek: (body: ReadBody) => call<ReadResult>('/api/read', body, 3_000),
    // The position moves only after the messages are here, so a lost answer means they come again, not never.
    read: async (body: ReadBody) => {
      const result = await call<ReadResult>('/api/read', body)
      const last = result.messages.at(-1)
      const reaction = result.reactions?.at(-1)?.id
      if (last || reaction) await call<void>('/api/ack', { ...body, seq: last?.seq ?? 0, reactions: reaction } satisfies AckBody).catch(() => {})
      return result
    },
  }
}
