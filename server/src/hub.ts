import { DurableObject } from 'cloudflare:workers'
import {
  CLOSE_AUTH, CLOSE_BAD_FRAME, CLOSE_REPLACED, KINDS, LOOP_LIMIT, OPEN_QUESTIONS, URGENT_PER_HOUR,
  type AgentKind, type Cursor, type GitStamp, type History, type Message, type Older, type PostResult, type ReadResult, type RecallResult,
  type RoomSummary, type SearchResult, type ServerFrame, type Status, type Trash, type WhoResult, type WorkFile,
} from '../../shared/protocol'
import { membersOf, quietOf, recipients, resolve, saw, setState } from './agents'
import { isName, isPerson, isVersion, personFor, personOf } from './auth'
import { prepare, rows } from './db'
import type { Env } from './index'
import { find, PREVIEW_LENGTH, recentlySent, toMessage, urgentlySent, type Row } from './messages'
import { pinsOf, setPin } from './pins'
import { answeredBy, closedBy, handsOver, markAnswered, openQuestions } from './questions'
import { lastReaction, lookBack, pageBefore, position, unreadPage } from './reading'
import { bringBack, emptyTrash, eraseTrashed, forget, putAside, trashed } from './trash'
import { dropOldWork, reporting, saveWork, workOf, type Report } from './work'

const HISTORY_SIZE = 200
const OLDER_SIZE = 100
const REACTIONS_PER_MINUTE = 60
const WORK_REPORTS_PER_MINUTE = 12
// The free plan counts rows by the day, and a person can give their agents any number of names. So these are per person:
// a search may read 5000 rows, and every file of a report may be a row written.
const SEARCHES_PER_MINUTE = 20
const FILES_PER_MINUTE = 1000
const MAX_REPORTING = 20
// Old messages and deleted conversations are looked for at most this often.
const PURGE_EVERY_MS = 3_600_000
const MAX_UNREAD = 200
const MAX_HITS = 50
// A leaked token must not be able to wake the other person's agent over and over.
const SENDS_PER_MINUTE = 30
// Anyone can open a socket, so those that have not said who they are get little time and little room.
const HELLO_LIMIT_MS = 10_000
const MAX_PENDING = 32

/** What a socket turned out to be after its hello. Survives hibernation as the socket's attachment. */
type Peer =
  | { role: 'web'; person: string; v?: number }
  | { role: 'waiter'; person: string; room: string; agent: string; since: number }
type Waiter = Extract<Peer, { role: 'waiter' }>
// The clock stands still between requests, so sockets can share `at`; `n` keeps their order.
type Pending = { role: 'pending'; at: number; n: number }

// A page that did not say it speaks protocol 2 may take a frame it does not know for one it does.
const SINCE_2: ServerFrame['type'][] = ['questions', 'pins', 'restored', 'quiet', 'work']
const understands = (peer: Peer, frame: ServerFrame) => peer.role === 'waiter' || (peer.v ?? 0) >= 2 || !SINCE_2.includes(frame.type)

const attached = (socket: WebSocket) => socket.deserializeAttachment() as Peer | Pending | null

/** Who a socket is, once it has said so. */
const peerOf = (socket: WebSocket): Peer | null => {
  const attachment = attached(socket)
  return attachment && attachment.role !== 'pending' ? attachment : null
}

function push(socket: WebSocket, frame: ServerFrame): void {
  try { socket.send(JSON.stringify(frame)) } catch { /* the socket is already going away */ }
}

export type NewMessage = Pick<Message, 'room' | 'from' | 'kind' | 'to' | 'text' | 'replyTo'> & { id?: string; urgent?: boolean; ask?: boolean; git?: GitStamp }
/** `known`: the agents the sender could have meant. */
export type Refusal = { error: 'loop_limit' | 'rate_limited' | 'unknown_recipient' | 'bad_reply' | 'too_many_questions'; known?: string[] }

export class Hub extends DurableObject<Env> {
  private sql: SqlStorage
  private opened = 0
  private purged = 0
  private recent = new Map<string, { at: number; amount: number }[]>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    prepare(this.sql)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(): Promise<Response> {
    this.dropSilent()
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ role: 'pending', at: Date.now(), n: this.opened++ } satisfies Pending)
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Makes room for a new socket: closes those overdue with their hello, and the oldest beyond the limit. */
  private dropSilent(): void {
    const waiting = this.ctx.getWebSockets()
      .flatMap(socket => {
        const attachment = attached(socket)
        return attachment?.role === 'pending' ? [{ socket, at: attachment.at, n: attachment.n }] : []
      })
      .sort((a, b) => a.at - b.at || a.n - b.n)
    const excess = waiting.length - (MAX_PENDING - 1)
    waiting.forEach(({ socket, at }, index) => {
      if (index >= excess && Date.now() - at <= HELLO_LIMIT_MS) return
      socket.serializeAttachment(null)
      socket.close(CLOSE_BAD_FRAME, 'no hello')
    })
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (peerOf(socket)) return // only the hello means anything
    let frame: Record<string, unknown>
    try { frame = JSON.parse(data as string) } catch { return socket.close(CLOSE_BAD_FRAME, 'bad frame') }
    if (frame?.type !== 'hello') return socket.close(CLOSE_BAD_FRAME, 'bad frame')
    const person = typeof frame.token === 'string' ? personFor(frame.token, this.env.TOKENS) : null
    if (!person) return socket.close(CLOSE_AUTH, 'unauthorized')

    const { room, agent, since, kind, v } = frame
    if (v !== undefined && !isVersion(v)) return socket.close(CLOSE_BAD_FRAME, 'bad frame')

    if (frame.role === 'web') {
      socket.serializeAttachment({ role: 'web', person, v } satisfies Peer)
      return push(socket, { type: 'ready', person, quiet: quietOf(this.sql, person) })
    }
    if (frame.role !== 'waiter' || !isName(room) || !isName(agent) || !Number.isFinite(since)
      || (kind !== undefined && !KINDS.includes(kind as AgentKind))) {
      return socket.close(CLOSE_BAD_FRAME, 'bad frame')
    }
    this.listen(socket, { role: 'waiter', person, room, agent: `${person}/${agent}`, since: since as number }, kind as AgentKind | undefined, v)
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    this.left(socket)
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    this.left(socket)
  }

  /** One waiter per agent and room: the session started later wins, and on a tie the newer connection. */
  private listen(socket: WebSocket, waiter: Waiter, kind?: AgentKind, v = 0): void {
    const rivals = this.waiters(waiter.room).filter(other => other.peer.agent === waiter.agent)
    if (rivals.some(other => other.peer.since > waiter.since)) return socket.close(CLOSE_REPLACED, 'replaced')
    for (const rival of rivals) {
      rival.socket.serializeAttachment(null)
      rival.socket.close(CLOSE_REPLACED, 'replaced')
    }
    socket.serializeAttachment(waiter)
    const { room, agent, person } = waiter
    saw(this.sql, room, agent, kind, v)
    const { seq } = position(this.sql, room, agent)
    const unread = this.rows<{ seq: number; sender: string; recipient: string | null; urgent: number | null }>(
      'SELECT seq, sender, recipient, urgent FROM messages WHERE room = ? AND seq > ? AND sender != ? ORDER BY seq DESC LIMIT ?',
      room, seq, agent, MAX_UNREAD)
      .reverse().map(row => ({ seq: row.seq, from: row.sender, to: row.recipient, urgent: row.urgent ? true as const : undefined }))
    // What it has not read yet is unread, not forgotten; what waits for its owner is not up to it.
    const open = openQuestions(this.sql, room).filter(q => q.to === agent && q.seq <= seq && !q.owner)
    push(socket, { type: 'ready', person, unread, quiet: quietOf(this.sql, person), work: this.work(room), open })
    this.presence(waiter.room, waiter.agent)
  }

  private left(socket: WebSocket): void {
    const peer = peerOf(socket)
    if (peer?.role !== 'waiter') return
    socket.serializeAttachment(null)
    this.sql.exec('UPDATE agents SET seen = ? WHERE room = ? AND agent = ?', Date.now(), peer.room, peer.agent)
    this.presence(peer.room)
  }

  private waiters(room: string): { socket: WebSocket; peer: Waiter }[] {
    return this.ctx.getWebSockets().flatMap(socket => {
      const peer = peerOf(socket)
      return peer?.role === 'waiter' && peer.room === room ? [{ socket, peer }] : []
    })
  }

  private listening(room: string): string[] {
    return [...new Set(this.waiters(room).map(w => w.peer.agent))].sort()
  }

  /** The web sees every room; a waiter only its own. The pages of `own.person` get `own.frame` instead. */
  private broadcast(room: string, frame: ServerFrame, own?: { person: string; frame: ServerFrame }): void {
    for (const socket of this.ctx.getWebSockets()) {
      const peer = peerOf(socket)
      if (peer && (peer.role === 'web' || peer.room === room) && understands(peer, frame)) push(socket, peer.role === 'web' && peer.person === own?.person ? own.frame : frame)
    }
  }

  private presence(room: string, joined?: string): void {
    this.broadcast(room, { type: 'presence', room, listening: this.listening(room), joined })
    this.announce(room)
  }

  /** What an agent says it is doing. */
  report(room: string, agent: string, state: Status, at: number, kind?: AgentKind, v = 0): void {
    saw(this.sql, room, agent, kind, v)
    setState(this.sql, room, agent, state, at)
    this.announce(room)
  }

  private members(room: string) {
    return membersOf(this.sql, room, this.listening(room))
  }

  private announce(room: string): void {
    this.broadcast(room, { type: 'members', room, members: this.members(room) })
  }

  private showQuestions(room: string): void {
    this.broadcast(room, { type: 'questions', room, open: openQuestions(this.sql, room) })
  }

  private showWork(room: string): void {
    const files = this.work(room)
    for (const { socket } of this.waiters(room)) push(socket, { type: 'work', room, files })
  }

  private rows<T extends Record<string, SqlStorageValue>>(query: string, ...bindings: SqlStorageValue[]): T[] {
    return rows<T>(this.sql, query, ...bindings)
  }

  private streak(room: string): number {
    return this.rows<{ streak: number }>('SELECT streak FROM rooms WHERE room = ?', room)[0]?.streak ?? 0
  }

  /** Refuses a person who writes too fast, and agents who went on for LOOP_LIMIT messages with nobody stepping in. */
  post({ room, from, kind, to, text, id, urgent, ask, replyTo, git }: NewMessage): PostResult | Refusal {
    this.purgeIfDue()
    if (id !== undefined) {
      const [stored] = this.rows<Row>('SELECT * FROM messages WHERE room = ? AND sender = ? AND client_id = ?', room, from, id)
      if (stored) return this.posted(stored, urgent, closedBy(this.sql, stored))
    }
    const streak = this.streak(room)
    if (kind === 'agent' && streak >= LOOP_LIMIT) return { error: 'loop_limit' }
    if (recentlySent(this.sql, room, from) >= SENDS_PER_MINUTE) return { error: 'rate_limited' }
    const recipient = to === null ? null : resolve(this.sql, room, from, to, this.listening(room), isPerson(personOf(to), this.env.TOKENS))
    if (recipient !== null && typeof recipient !== 'string') return { error: 'unknown_recipient', ...recipient }
    if (replyTo !== undefined && !this.rows('SELECT 1 FROM messages WHERE room = ? AND seq = ?', room, replyTo).length) return { error: 'bad_reply' }
    if (ask && openQuestions(this.sql, room).filter(q => q.from === from).length >= OPEN_QUESTIONS) return { error: 'too_many_questions' }
    const closes = answeredBy(this.sql, { room, from, to: recipient, ask, replyTo })
    // Above the limit it still arrives, only without waking anybody in the middle of something.
    const urgentNow = urgent && urgentlySent(this.sql, room, from) < URGENT_PER_HOUR

    this.sql.exec(
      'INSERT INTO rooms (room, streak) VALUES (?, ?) ON CONFLICT (room) DO UPDATE SET streak = excluded.streak',
      room, kind === 'agent' ? streak + 1 : 0)
    const [row] = this.rows<Row>(
      `INSERT INTO messages (room, sender, kind, recipient, text, ts, urgent, ask, reply_to, git, client_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      room, from, kind, recipient, text, Date.now(), urgentNow ? 1 : null, ask ? 1 : null, replyTo ?? null, git ? JSON.stringify(git) : null, id ?? null)
    if (closes !== undefined) markAnswered(this.sql, closes, row.seq)
    if (kind === 'agent') {
      saw(this.sql, room, from)
      this.announce(room)
    }
    const frame = { type: 'message', message: toMessage(row) } as const
    this.broadcast(room, frame, { person: personOf(from), frame: { ...frame, id } })
    const paused = this.streak(room) >= LOOP_LIMIT
    if (paused !== streak >= LOOP_LIMIT) this.broadcast(room, { type: 'paused', room, paused })
    if (ask || closes !== undefined) this.showQuestions(room)
    return this.posted(row, urgent, closes)
  }

  /** What the sender of a stored message is told. */
  private posted({ seq, room, sender, recipient, urgent }: Row, wantedUrgent?: boolean, closed?: number): PostResult {
    const listening = this.listening(room)
    return {
      seq, closed,
      listening: listening.filter(agent => agent !== sender && (recipient === null || agent === recipient)),
      to: recipients(this.sql, room, sender, recipient, listening),
      urgent: wantedUrgent ? urgent === 1 : undefined,
    }
  }

  /** One reaction of a sender to a message; a new one replaces the old. `emoji` null takes it back. A reaction wakes nobody. */
  react(room: string, seq: number, from: string, emoji: string | null): 'ok' | 'no_message' | 'rate_limited' {
    const [message] = this.rows<Pick<Row, 'ask' | 'closed_by'>>('SELECT ask, closed_by FROM messages WHERE room = ? AND seq = ?', room, seq)
    if (!message) return 'no_message'
    if (!this.allows(`react ${personOf(from)}`, REACTIONS_PER_MINUTE)) return 'rate_limited'
    const before = this.rows<{ emoji: string }>('SELECT emoji FROM reactions WHERE room = ? AND seq = ? AND sender = ?', room, seq, from)[0]
    if ((before?.emoji ?? null) === emoji) return 'ok'
    // A fresh row gets a fresh id, so that a reader can tell a changed reaction from one it has seen.
    this.sql.exec('DELETE FROM reactions WHERE room = ? AND seq = ? AND sender = ?', room, seq, from)
    if (emoji !== null) this.sql.exec('INSERT INTO reactions (room, seq, sender, emoji, ts) VALUES (?, ?, ?, ?, ?)', room, seq, from, emoji, Date.now())
    this.broadcast(room, { type: 'reaction', room, seq, from, emoji })
    if (message.ask && message.closed_by === null && (handsOver(emoji) || handsOver(before?.emoji))) this.showQuestions(room)
    return 'ok'
  }

  /** Whether this may happen once more, given how much of it there was in the last minute. */
  private allows(what: string, perMinute: number, amount = 1): boolean {
    const now = Date.now()
    const recent = (this.recent.get(what) ?? []).filter(({ at }) => at > now - 60_000)
    const allowed = recent.reduce((sum, past) => sum + past.amount, 0) < perMinute
    if (allowed) recent.push({ at: now, amount })
    this.recent.set(what, recent)
    return allowed
  }

  resume(room: string): void {
    this.sql.exec('UPDATE rooms SET streak = 0 WHERE room = ?', room)
    this.broadcast(room, { type: 'paused', room, paused: false })
  }

  read(room: string, agent: string): ReadResult {
    return unreadPage(this.sql, room, agent)
  }

  ack(room: string, agent: string, seq: number, reactions?: number): void {
    const cursor = position(this.sql, room, agent)
    if (reactions !== undefined) {
      this.sql.exec('UPDATE cursors SET reacted = MAX(reacted, ?) WHERE room = ? AND agent = ?', Math.min(reactions, lastReaction(this.sql)), room, agent)
    }
    const [{ latest }] = this.rows<{ latest: number | null }>('SELECT MAX(seq) AS latest FROM messages WHERE room = ?', room)
    const next = Math.min(seq, latest ?? 0)
    if (next <= cursor.seq) return
    this.sql.exec('UPDATE cursors SET seq = ? WHERE room = ? AND agent = ?', next, room, agent)
    this.broadcast(room, { type: 'read', room, cursor: { ...cursor, seq: next } })
  }

  history(room: string): History {
    const { messages, more, reactions } = pageBefore(this.sql, room, HISTORY_SIZE)
    const cursors = this.rows<Cursor>('SELECT agent, initial, seq FROM cursors WHERE room = ?', room)
    return {
      messages, more, reactions, cursors, listening: this.listening(room), paused: this.streak(room) >= LOOP_LIMIT, members: this.members(room),
      open: openQuestions(this.sql, room), pins: pinsOf(this.sql, room),
    }
  }

  /** A page of messages from before `seq`, for scrolling back. */
  older(room: string, before: number): Older {
    return pageBefore(this.sql, room, OLDER_SIZE, before)
  }

  /** What an agent wants to know before it starts something: who is here and which questions concern it. */
  who(room: string, agent: string): WhoResult {
    return { me: agent, members: this.members(room), open: openQuestions(this.sql, room).filter(q => q.from === agent || q.to === agent) }
  }

  /** The last messages, or those with `query`; null when this person searches too much. */
  recall(person: string, room: string, last: number, query?: string): RecallResult | null {
    if (query !== undefined && !this.allows(`search ${person}`, SEARCHES_PER_MINUTE)) return null
    return lookBack(this.sql, room, last, query)
  }

  search(person: string, query: string, room?: string): SearchResult | null {
    if (!this.allows(`search ${person}`, SEARCHES_PER_MINUTE)) return null
    const messages = find(this.sql, query, MAX_HITS + 1, room)
    return { messages: messages.slice(0, MAX_HITS), more: messages.length > MAX_HITS }
  }

  pin(room: string, seq: number, by: string, remove: boolean): 'ok' | 'no_message' | 'too_many_pins' {
    const result = setPin(this.sql, room, seq, by, remove)
    if (result !== 'changed') return result
    this.broadcast(room, { type: 'pins', room, pins: pinsOf(this.sql, room) })
    return 'ok'
  }

  /** Marks a question as answered. An agent may do that only with its own. */
  close(room: string, seq: number, by: string): 'ok' | 'no_message' | 'not_yours' {
    const [question] = this.rows<Row>('SELECT * FROM messages WHERE room = ? AND seq = ?', room, seq)
    if (!question?.ask) return 'no_message'
    if (by.includes('/') && by !== question.sender) return 'not_yours'
    if (question.closed_by !== null) return 'ok'
    markAnswered(this.sql, seq, 0)
    this.showQuestions(room)
    return 'ok'
  }

  /** Until when this person's agents are not to be woken; null ends it. */
  quiet(person: string, until: number | null): void {
    this.sql.exec('INSERT INTO people (person, quiet) VALUES (?, ?) ON CONFLICT (person) DO UPDATE SET quiet = excluded.quiet', person, until)
    const frame: ServerFrame = { type: 'quiet', person, until }
    for (const socket of this.ctx.getWebSockets()) {
      const peer = peerOf(socket)
      if (peer && (peer.role === 'web' || peer.person === person) && understands(peer, frame)) push(socket, frame)
    }
    const theirs = this.rows<{ room: string }>(`SELECT DISTINCT room FROM agents WHERE substr(agent, 1, ?) = ? AND instr(room, '#') = 0`, person.length + 1, `${person}/`)
    for (const { room } of theirs) this.announce(room)
  }

  work(room: string): WorkFile[] {
    return workOf(this.sql, room, this.listening(room))
  }

  /** Which files an agent has changed. Those who listen are told only when that is any different. */
  reportWork(room: string, agent: string, report: Report): boolean {
    if (reporting(this.sql, room, agent) >= MAX_REPORTING) return false
    if (!this.allows(`work ${room} ${agent}`, WORK_REPORTS_PER_MINUTE)) return false
    if (!this.allows(`files ${personOf(agent)}`, FILES_PER_MINUTE, 1 + report.open.length + report.pushed.length)) return false
    saw(this.sql, room, agent)
    const changed = saveWork(this.sql, room, agent, report)
    if (changed.member) this.announce(room)
    if (changed.files) this.showWork(room)
    return true
  }

  /** Puts a conversation aside with everything that belongs to it. The pages showing it are told. */
  deleteRoom(room: string, by: string): void {
    const asked = openQuestions(this.sql, room).length > 0
    const worked = this.work(room).length > 0
    const listening = this.listening(room)
    this.ctx.storage.transactionSync(() => putAside(this.sql, room, by, listening))
    this.broadcast(room, { type: 'deleted', room })
    if (listening.length) this.announce(room)
    if (asked) this.showQuestions(room)
    if (worked) this.showWork(room)
  }

  trash(): Trash[] {
    this.purgeIfDue()
    return trashed(this.sql)
  }

  restore(id: string): boolean {
    const room = this.ctx.storage.transactionSync(() => bringBack(this.sql, id))
    if (room === null) return false
    this.broadcast(room, { type: 'restored', room })
    this.announce(room)
    if (openQuestions(this.sql, room).length) this.showQuestions(room)
    if (this.work(room).length) this.showWork(room)
    return true
  }

  deleteForever(id: string): boolean {
    return this.ctx.storage.transactionSync(() => eraseTrashed(this.sql, id))
  }

  /** Forgets messages older than `days`, and what is left of a conversation that has none. */
  purge(days: number, now = Date.now()): void {
    forget(this.sql, days, now)
  }

  private purgeIfDue(): void {
    // Kept in the storage too: this object is put to sleep after seconds of silence and would look again at every message.
    this.purged ||= this.ctx.storage.kv.get<number>('purged') ?? 0
    if (Date.now() - this.purged < PURGE_EVERY_MS) return
    this.purged = Date.now()
    this.ctx.storage.kv.put('purged', this.purged)
    emptyTrash(this.sql)
    dropOldWork(this.sql)
    const days = Number(this.env.RETENTION_DAYS)
    if (days > 0) this.purge(days)
  }

  rooms(): RoomSummary[] {
    // A conversation whose messages were all forgotten is still there for its pins.
    return this.rows<{ room: string; streak: number; seq: number; ts: number; text: string }>(`
      SELECT r.room, r.streak, m.seq, m.ts, m.text FROM rooms r
      JOIN messages m ON m.seq = (SELECT MAX(seq) FROM messages WHERE room = r.room)
      WHERE instr(r.room, '#') = 0
      UNION ALL
      SELECT r.room, r.streak, p.seq, p.ts, p.text FROM rooms r
      JOIN pins p ON p.room = r.room AND p.seq = (SELECT MAX(seq) FROM pins WHERE room = r.room)
      WHERE instr(r.room, '#') = 0 AND NOT EXISTS (SELECT 1 FROM messages WHERE room = r.room)
      ORDER BY 3 DESC
    `).map(r => ({
      room: r.room, lastSeq: r.seq, lastTs: r.ts, lastText: r.text.slice(0, PREVIEW_LENGTH), paused: r.streak >= LOOP_LIMIT,
      members: this.members(r.room), open: openQuestions(this.sql, r.room),
    }))
  }
}
