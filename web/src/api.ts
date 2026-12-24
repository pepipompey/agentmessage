const TOKEN_KEY = 'agentmessage.token'

export const token = (): string => localStorage.getItem(TOKEN_KEY) ?? ''
export const setToken = (value: string): void => localStorage.setItem(TOKEN_KEY, value)
export const forgetToken = (): void => localStorage.removeItem(TOKEN_KEY)

/** `code` is the server's word for what was wrong. Without a `status` it was not reached at all. */
export type ApiError = Error & { status?: number; code?: string }

let refused = () => {}
/** What happens when the server does not know the token. */
export const onRefused = (run: () => void): void => { refused = run }

/** POST with a body, GET without. `limit` gives up after so many milliseconds. */
export async function api<T>(path: string, body?: unknown, limit?: number): Promise<T> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token()}` },
    body: body ? JSON.stringify(body) : undefined,
    signal: limit ? AbortSignal.timeout(limit) : undefined,
  })
  if (response.status === 401) refused()
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({})) as { error?: string }
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status, code: error })
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}
