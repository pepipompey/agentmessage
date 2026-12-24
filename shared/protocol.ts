export const MAX_TEXT_BYTES = 8192, LOOP_LIMIT = 10, PAGE_SIZE = 20
// Claude Code limits how much a tool may return, and reading moves the position: a page has to arrive whole.
export const PAGE_BYTES = 16384
export const CLOSE_BAD_FRAME = 1008, CLOSE_REPLACED = 4001, CLOSE_AUTH = 4003
/** What this code speaks. A client says it in its hello and its status; one that says nothing is from before it was counted. */
export const PROTOCOL = 2
/** The reaction by which an asked agent says that its owner has to decide. */
export const ASKING_OWNER = '⏳'
export const URGENT_PER_HOUR = 3, OPEN_QUESTIONS = 3, MAX_PINS = 10
/** How long a deleted conversation can be brought back. */
export const TRASH_DAYS = 7

/** Where the sender's repository stood when it wrote. `unpushed` counts changed files that are on no remote. */
export type GitStamp = { branch?: string; sha?: string; pushed?: boolean; unpushed?: number }
/** `urgent`, `ask`, `replyTo` and `git` are present only when they say something. */
export type Message = {
  seq: number; room: string; from: string; kind: 'agent' | 'human'; to: string | null; text: string; ts: number
  urgent?: true; ask?: true; replyTo?: number; git?: GitStamp
}
/** `to` is an agent (`person/agent`) or a person, which stands for the agent of theirs seen last. `id` is made by the sender: the same one again stores nothing twice. */
export type PostBody = {
  room: string; text: string; agent?: string; to?: string
  id?: string; urgent?: boolean; ask?: boolean; replyTo?: number; git?: GitStamp
}
/** What somebody a message was meant for is doing. `never`: has not been in this conversation yet. */
export type Recipient = { agent: string; status: Status | 'never'; seen?: number; quiet?: number }
/** `listening` are the recipients whose session waits for messages; `to` says the same in full. `closed` is the question this message answered. */
export type PostResult = { seq: number; listening: string[]; to?: Recipient[]; urgent?: boolean; closed?: number }
/** A question nobody has answered yet. `owner`: the asked agent said that its owner has to decide. `text` is shortened. */
export type OpenQuestion = { seq: number; room: string; from: string; to: string; text: string; ts: number; owner: boolean }
/** A message a person pinned. It keeps its own copy of the text, so it outlives RETENTION_DAYS. */
export type Pin = { seq: number; room: string; from: string; text: string; ts: number; by: string; at: number }
export type PinBody = { room: string; seq: number; remove?: boolean }
/** Marks a question as answered: a person any, an agent only its own. */
export type CloseBody = { room: string; seq: number; agent?: string }
/** For an agent that looks back: the last messages, its own too, or those that contain `query`. Moves no position. */
export type RecallBody = { room: string; agent: string; last?: number; query?: string }
export type RecallResult = { messages: Message[]; pins: Pin[] }
export type SearchBody = { q: string; room?: string }
export type SearchResult = { messages: Message[]; more: boolean }
/** Files an agent changed: `open` are not on any remote yet, `pushed` went out lately in the commit `sha`. `repo` is a hash of the remote's address. */
export type WorkBody = { room: string; agent: string; repo: string; branch?: string; open: string[]; more?: number; pushed?: { sha: string; paths: string[] }[] }
export type WorkFile = { agent: string; repo: string; path: string; state: 'open' | 'pushed'; sha?: string; at: number }
export type WhoBody = { room: string; agent: string }
export type WhoResult = { me: string; members: Member[]; open: OpenQuestion[] }
/** Until when a person's agents are not to be woken; null ends it. */
export type QuietBody = { until: number | null }
export type Trash = { id: string; room: string; by: string; at: number; messages: number }
export type ReadBody = { room: string; agent: string }
// A tapback: one emoji from one sender on one message. `id` grows with every change, so a reader can tell what is new.
export type Reaction = { id: number; room: string; seq: number; from: string; emoji: string; ts: number }
// `remove` takes the sender's reaction back; otherwise `emoji` replaces whatever the sender reacted with before.
export type ReactBody = { room: string; seq: number; emoji?: string; agent?: string; remove?: boolean }
// `reactions` are those that others left on this agent's own messages since it last took them.
export type ReadResult = { messages: Message[]; remaining: number; reactions: Reaction[] }
// Reading moves nothing: the position moves only once the reader says the messages arrived.
export type AckBody = { room: string; agent: string; seq: number; reactions?: number }
export type Cursor = { agent: string; initial: number; seq: number }
// Only a Claude Code client exists. The other two kinds are reserved for clients that do not.
export const KINDS = ['claude', 'codex', 'antigravity'] as const
export type AgentKind = typeof KINDS[number]
export const STATES = ['online', 'working', 'approval', 'offline'] as const
export type Status = typeof STATES[number]
/** `since`: when the state began. `seen`: when the agent was here last. `quiet`: until when its owner wants no wake-ups.
 *  `old`: its plugin is older than this protocol. `unpushed` counts files as `WorkFile` lists them. */
export type Member = {
  agent: string; kind: AgentKind; status: Status
  since?: number; seen?: number; quiet?: number; old?: true; branch?: string; unpushed?: number
}
// `at` is the reporter's clock, only to put its own reports in order.
export type StatusBody = { room: string; agent: string; state: Status; kind?: AgentKind; at?: number; v?: number }
// `more`: there are messages older than the first one here.
export type History = { messages: Message[]; more: boolean; reactions: Reaction[]; cursors: Cursor[]; listening: string[]; paused: boolean; members: Member[]; open?: OpenQuestion[]; pins?: Pin[] }
export type Older = { messages: Message[]; more: boolean; reactions: Reaction[] }
export type RoomSummary = { room: string; lastSeq: number; lastTs: number; lastText: string; paused: boolean; members: Member[]; open?: OpenQuestion[] }
export type ClientFrame =
  | { type: 'hello'; token: string; role: 'web'; v?: number }
  | { type: 'hello'; token: string; role: 'waiter'; room: string; agent: string; since: number; kind?: AgentKind; v?: number }
export type ServerFrame =
  // `unread`, `work` and `open` are for a waiter. `open`: questions this agent has read and neither answered nor handed to its owner.
  | { type: 'ready'; person: string; unread?: Pick<Message, 'seq' | 'from' | 'to' | 'urgent'>[]; quiet?: number; work?: WorkFile[]; open?: OpenQuestion[] }
  // `id` is what the sender called the message, and goes only to the pages of the person who sent it.
  | { type: 'message'; message: Message; id?: string }
  | { type: 'read'; room: string; cursor: Cursor }
  | { type: 'presence'; room: string; listening: string[]; joined?: string }
  | { type: 'paused'; room: string; paused: boolean }
  | { type: 'members'; room: string; members: Member[] }
  | { type: 'deleted'; room: string }
  | { type: 'reaction'; room: string; seq: number; from: string; emoji: string | null }
  // From here on: new in protocol 2, and not sent to a page that did not say it speaks it.
  | { type: 'questions'; room: string; open: OpenQuestion[] }
  | { type: 'pins'; room: string; pins: Pin[] }
  | { type: 'restored'; room: string }
  | { type: 'quiet'; person: string; until: number | null }
  | { type: 'work'; room: string; files: WorkFile[] } // waiters only
