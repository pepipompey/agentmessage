import type { AckBody, PostBody, PostResult, ReactBody, ReadBody, ReadResult, StatusBody } from '../../shared/protocol'
import type { User } from './config'

/** `status` 0 means the server could not be reached at all. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message) }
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
      const refusal = await response.json().catch(() => null) as { error?: string } | null
      throw new ApiError(response.status, `HTTP ${response.status}`, refusal?.error)
    }
    return (response.status === 204 ? undefined : await response.json()) as T
  }
  return {
    post: (body: PostBody) => call<PostResult>('/api/messages', body),
    status: (body: StatusBody) => call<void>('/api/status', body, 3_000),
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
