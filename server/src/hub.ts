import { DurableObject } from 'cloudflare:workers'
import {
  CLOSE_AUTH, CLOSE_REPLACED, KINDS, LOOP_LIMIT, PAGE_BYTES, PAGE_SIZE,
  type AgentKind, type Member, type Status, type Cursor, type History, type Message, type Older, type Reaction, type PostResult, type ReadResult, type RoomSummary, type ServerFrame,
} from '../../shared/protocol'
import { isName, personFor } from './auth'
import type { Env } from './index'

const HISTORY_SIZE = 200
const OLDER_SIZE = 100
const REACTIONS_PER_MINUTE = 60
// Messages older than RETENTION_DAYS (if it is set) are looked for at most this often.
const PURGE_EVERY_MS = 3_600_000
const PREVIEW_LENGTH = 200
const MAX_UNREAD = 200
const CLOSE_BAD_FRAME = 1008
// A leaked token must not be able to wake the other person's agent over and over.
const SENDS_PER_MINUTE = 30
const RECENT = 200
// "Working" and "waiting for approval" are only believed for a while: a session can die without saying so.
const BUSY_MS = 30 * 60_000
const MEMBER_MS = 14 * 24 * 3600_000
// Anyone can open a socket, so those that have not said who they are get little time and little room.
const HELLO_LIMIT_MS = 10_000
const MAX_PENDING = 32

/** What a socket turned out to be after its hello. Survives hibernation as the socket's attachment. */
type Peer =
  | { role: 'web'; person: string }
  | { role: 'waiter'; person: string; room: string; agent: string; since: number }
type Waiter = Extract<Peer, { role: 'waiter' }>
// The clock stands still between requests, so sockets can share `at`; `n` keeps their order.
type Pending = { role: 'pending'; at: number; n: number }

function firstPage(messages: Message[]): Message[] {
  const encoder = new TextEncoder()
  let bytes = 0
  const over = messages.findIndex((m, i) => (bytes += encoder.encode(m.text).length) > PAGE_BYTES && i > 0)
  return over < 0 ? messages : messages.slice(0, over)
}

const attached = (socket: WebSocket) => socket.deserializeAttachment() as Peer | Pending | null

/** Who a socket is, once it has said so. */
const peerOf = (socket: WebSocket): Peer | null => {
  const attachment = attached(socket)
  return attachment && attachment.role !== 'pending' ? attachment : null
}

function push(socket: WebSocket, frame: ServerFrame): void {
  try { socket.send(JSON.stringify(frame)) } catch { /* the socket is already going away */ }
}

type Row = { seq: number; room: string; sender: string; kind: 'agent' | 'human'; recipient: string | null; text: string; ts: number }
const toMessage = ({ sender, recipient, ...rest }: Row): Message => ({ ...rest, from: sender, to: recipient })
type ReactionRow = { id: number; room: string; seq: number; sender: string; emoji: string; ts: number }
const toReaction = ({ sender, ...rest }: ReactionRow): Reaction => ({ ...rest, from: sender })

export type NewMessage = Pick<Message, 'room' | 'from' | 'kind' | 'to' | 'text'>

export class Hub extends DurableObject<Env> {
  private sql: SqlStorage
  private opened = 0
  private purged = 0
  private reacting = new Map<string, number[]>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, sender TEXT NOT NULL,
        kind TEXT NOT NULL, recipient TEXT, text TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_room ON messages (room, seq);
      CREATE TABLE IF NOT EXISTS cursors (
        room TEXT NOT NULL, agent TEXT NOT NULL, initial INTEGER NOT NULL, seq INTEGER NOT NULL,
        PRIMARY KEY (room, agent));
      CREATE TABLE IF NOT EXISTS rooms (room TEXT PRIMARY KEY, streak INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS reactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, seq INTEGER NOT NULL, sender TEXT NOT NULL,
        emoji TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE (room, seq, sender));
      CREATE TABLE IF NOT EXISTS agents (
        room TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
        at INTEGER NOT NULL, reported INTEGER NOT NULL, seen INTEGER NOT NULL,
        PRIMARY KEY (room, agent));
    `)
    // Tables made before reactions existed have no column for how far an agent took them.
    if (!this.rows<{ name: string }>("SELECT name FROM pragma_table_info('cursors')").some(column => column.name === 'reacted')) {
      this.sql.exec('ALTER TABLE cursors ADD COLUMN reacted INTEGER NOT NULL DEFAULT 0')
    }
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

    if (frame.role === 'web') {
      socket.serializeAttachment({ role: 'web', person } satisfies Peer)
      return push(socket, { type: 'ready', person })
    }
    const { room, agent, since, kind } = frame
    if (frame.role !== 'waiter' || !isName(room) || !isName(agent) || !Number.isFinite(since)
      || (kind !== undefined && !KINDS.includes(kind as AgentKind))) {
      return socket.close(CLOSE_BAD_FRAME, 'bad frame')
    }
    this.listen(socket, { role: 'waiter', person, room, agent: `${person}/${agent}`, since: since as number }, kind as AgentKind | undefined)
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    this.left(socket)
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    this.left(socket)
  }

  /** One waiter per agent and room: the session started later wins, and on a tie the newer connection. */
  private listen(socket: WebSocket, waiter: Waiter, kind?: AgentKind): void {
    const rivals = this.waiters(waiter.room).filter(other => other.peer.agent === waiter.agent)
    if (rivals.some(other => other.peer.since > waiter.since)) return socket.close(CLOSE_REPLACED, 'replaced')
    for (const rival of rivals) {
      rival.socket.serializeAttachment(null)
      rival.socket.close(CLOSE_REPLACED, 'replaced')
    }
    socket.serializeAttachment(waiter)
    this.saw(waiter.room, waiter.agent, kind)
    const { seq } = this.position(waiter.room, waiter.agent)
    const unread = this.rows<{ seq: number; sender: string; recipient: string | null }>(
      'SELECT seq, sender, recipient FROM messages WHERE room = ? AND seq > ? AND sender != ? ORDER BY seq DESC LIMIT ?',
      waiter.room, seq, waiter.agent, MAX_UNREAD)
      .reverse().map(row => ({ seq: row.seq, from: row.sender, to: row.recipient }))
    push(socket, { type: 'ready', person: waiter.person, unread })
    this.presence(waiter.room, waiter.agent)
  }

  private left(socket: WebSocket): void {
    const peer = peerOf(socket)
    if (peer?.role !== 'waiter') return
    socket.serializeAttachment(null)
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

  /** The web sees every room; a waiter only its own. */
  private broadcast(room: string, frame: ServerFrame): void {
    for (const socket of this.ctx.getWebSockets()) {
      const peer = peerOf(socket)
      if (peer && (peer.role === 'web' || peer.room === room)) push(socket, frame)
    }
  }

  private presence(room: string, joined?: string): void {
    this.broadcast(room, { type: 'presence', room, listening: this.listening(room), joined })
    this.announce(room)
  }

  /** Notes that an agent was here. A kind given now replaces the one on file. */
  private saw(room: string, agent: string, kind?: AgentKind): void {
    this.sql.exec(
      `INSERT INTO agents (room, agent, kind, state, at, reported, seen) VALUES (?, ?, ?, 'online', 0, 0, ?)
       ON CONFLICT (room, agent) DO UPDATE SET seen = excluded.seen, kind = COALESCE(?, kind)`,
      room, agent, kind ?? 'claude', Date.now(), kind ?? null)
  }

  /** What an agent says it is doing. */
  report(room: string, agent: string, state: Status, at: number, kind?: AgentKind): void {
    this.saw(room, agent, kind)
    this.sql.exec('UPDATE agents SET state = ?, at = ?, reported = ? WHERE room = ? AND agent = ? AND at <= ?',
      state, at, Date.now(), room, agent, at)
    this.announce(room)
  }

  /** The agents of a conversation: busy if they lately said so, otherwise online while they listen. */
  private members(room: string): Member[] {
    const listening = new Set(this.listening(room))
    return this.rows<{ agent: string; kind: AgentKind; state: Status; reported: number }>(
      'SELECT agent, kind, state, reported FROM agents WHERE room = ? AND seen > ? ORDER BY agent', room, Date.now() - MEMBER_MS)
      .map(({ agent, kind, state, reported }) => {
        const busy = (state === 'working' || state === 'approval') && Date.now() - reported < BUSY_MS
        return { agent, kind, status: busy ? state : listening.has(agent) ? 'online' : 'offline' }
      })
  }

  private announce(room: string): void {
    this.broadcast(room, { type: 'members', room, members: this.members(room) })
  }

  private rows<T extends Record<string, SqlStorageValue>>(query: string, ...bindings: SqlStorageValue[]): T[] {
    return this.sql.exec<T>(query, ...bindings).toArray()
  }

  private streak(room: string): number {
    return this.rows<{ streak: number }>('SELECT streak FROM rooms WHERE room = ?', room)[0]?.streak ?? 0
  }

  /** How many messages this person, or their agents, wrote to the room in the last minute. */
  private recentlySent(room: string, from: string): number {
    const person = from.split('/')[0]
    const [{ sent }] = this.rows<{ sent: number }>(
      `SELECT COUNT(*) AS sent FROM (SELECT sender, ts FROM messages WHERE room = ? ORDER BY seq DESC LIMIT ?)
       WHERE ts > ? AND (sender = ? OR substr(sender, 1, ?) = ?)`,
      room, RECENT, Date.now() - 60_000, person, person.length + 1, `${person}/`)
    return sent
  }

  /** Refuses a person who writes too fast, and agents who went on for LOOP_LIMIT messages with nobody stepping in. */
  post({ room, from, kind, to, text }: NewMessage): PostResult | 'loop_limit' | 'rate_limited' {
    this.purgeIfDue()
    const streak = this.streak(room)
    if (kind === 'agent' && streak >= LOOP_LIMIT) return 'loop_limit'
    if (this.recentlySent(room, from) >= SENDS_PER_MINUTE) return 'rate_limited'
    this.sql.exec(
      'INSERT INTO rooms (room, streak) VALUES (?, ?) ON CONFLICT (room) DO UPDATE SET streak = excluded.streak',
      room, kind === 'agent' ? streak + 1 : 0)
    const [row] = this.rows<Row>(
      'INSERT INTO messages (room, sender, kind, recipient, text, ts) VALUES (?, ?, ?, ?, ?, ?) RETURNING *',
      room, from, kind, to, text, Date.now())
    if (kind === 'agent') {
      this.saw(room, from)
      this.announce(room)
    }
    this.broadcast(room, { type: 'message', message: toMessage(row) })
    const paused = this.streak(room) >= LOOP_LIMIT
    if (paused !== streak >= LOOP_LIMIT) this.broadcast(room, { type: 'paused', room, paused })
    const listening = this.listening(room).filter(agent => agent !== from && (to === null || agent === to))
    return { seq: row.seq, listening }
  }

  /** One reaction of a sender to a message; a new one replaces the old. `emoji` null takes it back. A reaction wakes nobody. */
  react(room: string, seq: number, from: string, emoji: string | null): 'ok' | 'no_message' | 'rate_limited' {
    const [{ found }] = this.rows<{ found: number }>('SELECT COUNT(*) AS found FROM messages WHERE room = ? AND seq = ?', room, seq)
    if (!found) return 'no_message'
    if (!this.mayReact(from.split('/')[0])) return 'rate_limited'
    const before = this.rows<{ emoji: string }>('SELECT emoji FROM reactions WHERE room = ? AND seq = ? AND sender = ?', room, seq, from)[0]
    if ((before?.emoji ?? null) === emoji) return 'ok'
    // A fresh row gets a fresh id, so that a reader can tell a changed reaction from one it has seen.
    this.sql.exec('DELETE FROM reactions WHERE room = ? AND seq = ? AND sender = ?', room, seq, from)
    if (emoji !== null) this.sql.exec('INSERT INTO reactions (room, seq, sender, emoji, ts) VALUES (?, ?, ?, ?, ?)', room, seq, from, emoji, Date.now())
    this.broadcast(room, { type: 'reaction', room, seq, from, emoji })
    return 'ok'
  }

  private mayReact(person: string, now = Date.now()): boolean {
    const recent = (this.reacting.get(person) ?? []).filter(at => at > now - 60_000)
    const allowed = recent.length < REACTIONS_PER_MINUTE
    if (allowed) recent.push(now)
    this.reacting.set(person, recent)
    return allowed
  }

  resume(room: string): void {
    this.sql.exec('UPDATE rooms SET streak = 0 WHERE room = ?', room)
    this.broadcast(room, { type: 'paused', room, paused: false })
  }

  /** Where an agent has read up to. A new agent starts 20 messages back, or earlier if something was addressed to it, and stays there. */
  private position(room: string, agent: string): Cursor {
    const saved = this.rows<Cursor>('SELECT agent, initial, seq FROM cursors WHERE room = ? AND agent = ?', room, agent)[0]
    if (saved) return saved
    const page = this.rows<{ seq: number }>(
      'SELECT seq FROM messages WHERE room = ? ORDER BY seq DESC LIMIT 1 OFFSET ?', room, PAGE_SIZE - 1)[0]
    const [{ first }] = this.rows<{ first: number | null }>(
      'SELECT MIN(seq) AS first FROM messages WHERE room = ? AND recipient = ?', room, agent)
    const recent = page ? page.seq - 1 : 0
    const start = first === null ? recent : Math.min(recent, first - 1)
    this.sql.exec('INSERT INTO cursors (room, agent, initial, seq) VALUES (?, ?, ?, ?)', room, agent, start, start)
    return { agent, initial: start, seq: start }
  }

  read(room: string, agent: string): ReadResult {
    const { seq } = this.position(room, agent)
    const messages = firstPage(this.rows<Row>(
      'SELECT * FROM messages WHERE room = ? AND seq > ? AND sender != ? ORDER BY seq LIMIT ?',
      room, seq, agent, PAGE_SIZE).map(toMessage))
    const [{ remaining }] = this.rows<{ remaining: number }>(
      'SELECT COUNT(*) AS remaining FROM messages WHERE room = ? AND seq > ? AND sender != ?',
      room, messages.at(-1)?.seq ?? seq, agent)
    // What others reacted with on this agent's own messages, since it last took them.
    const [{ reacted }] = this.rows<{ reacted: number }>('SELECT reacted FROM cursors WHERE room = ? AND agent = ?', room, agent)
    const reactions = this.rows<ReactionRow>(
      `SELECT r.* FROM reactions r JOIN messages m ON m.room = r.room AND m.seq = r.seq
       WHERE r.room = ? AND m.sender = ? AND r.sender != ? AND r.id > ? ORDER BY r.id LIMIT ?`,
      room, agent, agent, reacted, PAGE_SIZE).map(toReaction)
    return { messages, remaining, reactions }
  }

  ack(room: string, agent: string, seq: number, reactions?: number): void {
    const cursor = this.position(room, agent)
    if (reactions !== undefined) {
      const [issued] = this.rows<{ seq: number }>("SELECT seq FROM sqlite_sequence WHERE name = 'reactions'")
      this.sql.exec('UPDATE cursors SET reacted = MAX(reacted, ?) WHERE room = ? AND agent = ?', Math.min(reactions, issued?.seq ?? 0), room, agent)
    }
    const [{ latest }] = this.rows<{ latest: number | null }>('SELECT MAX(seq) AS latest FROM messages WHERE room = ?', room)
    const next = Math.min(seq, latest ?? 0)
    if (next <= cursor.seq) return
    this.sql.exec('UPDATE cursors SET seq = ? WHERE room = ? AND agent = ?', next, room, agent)
    this.broadcast(room, { type: 'read', room, cursor: { ...cursor, seq: next } })
  }

  /** The newest messages first, with one more asked for to learn whether there are older ones. */
  private latest(room: string, query: string, size: number, ...more: SqlStorageValue[]): Older {
    const rows = this.rows<Row>(query, room, ...more, size + 1)
    const messages = rows.slice(0, size).reverse().map(toMessage)
    return { messages, more: rows.length > size, reactions: this.reactionsOn(room, messages) }
  }

  /** What was reacted with on these messages, oldest change first. */
  private reactionsOn(room: string, messages: Message[]): Reaction[] {
    if (!messages.length) return []
    return this.rows<ReactionRow>('SELECT * FROM reactions WHERE room = ? AND seq BETWEEN ? AND ? ORDER BY id',
      room, messages[0].seq, messages.at(-1)!.seq).map(toReaction)
  }

  history(room: string): History {
    const { messages, more, reactions } = this.latest(room, 'SELECT * FROM messages WHERE room = ? ORDER BY seq DESC LIMIT ?', HISTORY_SIZE)
    const cursors = this.rows<Cursor>('SELECT agent, initial, seq FROM cursors WHERE room = ?', room)
    return { messages, more, reactions, cursors, listening: this.listening(room), paused: this.streak(room) >= LOOP_LIMIT, members: this.members(room) }
  }

  /** A page of messages from before `seq`, for scrolling back. */
  older(room: string, before: number): Older {
    return this.latest(room, 'SELECT * FROM messages WHERE room = ? AND seq < ? ORDER BY seq DESC LIMIT ?', OLDER_SIZE, before)
  }

  /** Removes a conversation with its read positions and agents. The pages showing it are told. */
  deleteRoom(room: string): void {
    for (const table of ['messages', 'reactions', 'cursors', 'rooms', 'agents']) this.sql.exec(`DELETE FROM ${table} WHERE room = ?`, room)
    this.broadcast(room, { type: 'deleted', room })
  }

  /** Forgets messages older than `days`, and what is left of a conversation that has none. */
  purge(days: number, now = Date.now()): void {
    this.sql.exec('DELETE FROM messages WHERE ts < ?', now - days * 86_400_000)
    for (const table of ['cursors', 'rooms', 'agents']) this.sql.exec(`DELETE FROM ${table} WHERE room NOT IN (SELECT room FROM messages)`)
    this.sql.exec('DELETE FROM reactions WHERE NOT EXISTS (SELECT 1 FROM messages m WHERE m.room = reactions.room AND m.seq = reactions.seq)')
  }

  private purgeIfDue(): void {
    const days = Number(this.env.RETENTION_DAYS)
    if (!(days > 0) || Date.now() - this.purged < PURGE_EVERY_MS) return
    this.purged = Date.now()
    this.purge(days)
  }

  rooms(): RoomSummary[] {
    return this.rows<{ room: string; streak: number; seq: number; ts: number; text: string }>(`
      SELECT r.room, r.streak, m.seq, m.ts, m.text FROM rooms r
      JOIN messages m ON m.seq = (SELECT MAX(seq) FROM messages WHERE room = r.room)
      ORDER BY m.seq DESC
    `).map(r => ({
      room: r.room, lastSeq: r.seq, lastTs: r.ts, lastText: r.text.slice(0, PREVIEW_LENGTH), paused: r.streak >= LOOP_LIMIT,
      members: this.members(r.room),
    }))
  }
}
