export const MAX_TEXT_BYTES = 8192, LOOP_LIMIT = 10, PAGE_SIZE = 20
// Claude Code limits how much a tool may return, and reading moves the position: a page has to arrive whole.
export const PAGE_BYTES = 16384
export const CLOSE_REPLACED = 4001, CLOSE_AUTH = 4003

export type Message = { seq: number; room: string; from: string; kind: 'agent' | 'human'; to: string | null; text: string; ts: number }
export type PostBody = { room: string; text: string; agent?: string; to?: string }
export type PostResult = { seq: number; listening: string[] } // naslouchající příjemci
export type ReadBody = { room: string; agent: string }
export type ReadResult = { messages: Message[]; remaining: number }
// Reading moves nothing: the position moves only once the reader says the messages arrived.
export type AckBody = { room: string; agent: string; seq: number }
export type Cursor = { agent: string; initial: number; seq: number }
// Only a Claude Code client exists. The other two kinds are reserved for clients that do not.
export const KINDS = ['claude', 'codex', 'antigravity'] as const
export type AgentKind = typeof KINDS[number]
export const STATES = ['online', 'working', 'approval', 'offline'] as const
export type Status = typeof STATES[number]
export type Member = { agent: string; kind: AgentKind; status: Status }
// `at` is the reporter's clock, only to put its own reports in order.
export type StatusBody = { room: string; agent: string; state: Status; kind?: AgentKind; at?: number }
// `more`: there are messages older than the first one here.
export type History = { messages: Message[]; more: boolean; cursors: Cursor[]; listening: string[]; paused: boolean; members: Member[] }
export type Older = { messages: Message[]; more: boolean }
export type RoomSummary = { room: string; lastSeq: number; lastTs: number; lastText: string; paused: boolean; members: Member[] }
export type ClientFrame =
  | { type: 'hello'; token: string; role: 'web' }
  | { type: 'hello'; token: string; role: 'waiter'; room: string; agent: string; since: number; kind?: AgentKind }
export type ServerFrame =
  | { type: 'ready'; person: string; unread?: Pick<Message, 'seq' | 'from' | 'to'>[] }
  | { type: 'message'; message: Message }
  | { type: 'read'; room: string; cursor: Cursor }
  | { type: 'presence'; room: string; listening: string[]; joined?: string }
  | { type: 'paused'; room: string; paused: boolean }
  | { type: 'members'; room: string; members: Member[] }
  | { type: 'deleted'; room: string }
