import { KINDS, MAX_TEXT_BYTES, PAGE_SIZE, STATES, type AgentKind, type Status } from '../../shared/protocol'
import { isAgentName, isEmoji, isName, isVersion, personFor } from './auth'
import { bytes, gitStamp, isCount, isFlag, isId, isSeq, printable, searched, workReport } from './body'
import type { Hub } from './hub'

export { Hub } from './hub'

export interface Env {
  HUB: DurableObjectNamespace<Hub>
  TOKENS: string
  BY_IP: RateLimit
  /** Optional: messages older than this many days are deleted. Unset means they are kept. */
  RETENTION_DAYS?: string
}

const MAX_QUIET_MS = 30 * 86_400_000
const fail = (status: number, error: string, more?: object) => Response.json({ error, ...more }, { status })
const badRequest = () => fail(400, 'bad_request')
const done = () => new Response(null, { status: 204 })
const STATUS: Record<string, number> = { loop_limit: 429, rate_limited: 429, no_message: 404, not_yours: 403 }
const refuse = (error: string, more?: object) => fail(STATUS[error] ?? 400, error, more)

type Body = Record<string, unknown>
type Call = { hub: DurableObjectStub<Hub>; person: string; body: Body }
/** `from` is the agent that asks, or the person when no agent is given. */
type RoomCall = Call & { room: string; from: string; agent: string | undefined }

/** Requests that belong to no conversation, or say in their own way to which. */
const GENERAL: Record<string, (call: Call) => Promise<Response>> = {
  async '/api/search'({ hub, person, body: { q, room } }) {
    const query = searched(q)
    if (!query || (room !== undefined && !isName(room))) return badRequest()
    const found = await hub.search(person, query, room)
    return found ? Response.json(found) : refuse('rate_limited')
  },
  async '/api/quiet'({ hub, person, body: { until } }) {
    if (until !== null && !(typeof until === 'number' && until <= Date.now() + MAX_QUIET_MS)) return badRequest()
    await hub.quiet(person, until !== null && until > Date.now() ? until : null)
    return done()
  },
  async '/api/restore'({ hub, body: { id } }) {
    if (!isId(id)) return badRequest()
    return await hub.restore(id) ? done() : fail(404, 'not_found')
  },
  async '/api/delete'({ hub, person, body: { id, room } }) {
    if (id !== undefined) return !isId(id) ? badRequest() : await hub.deleteForever(id) ? done() : fail(404, 'not_found')
    if (!isName(room)) return badRequest()
    await hub.deleteRoom(room, person)
    return done()
  },
}

const IN_ROOM: Record<string, (call: RoomCall) => Promise<Response>> = {
  async '/api/continue'({ hub, room }) {
    await hub.resume(room)
    return done()
  },
  async '/api/messages'({ hub, room, from, agent, body: { to, text, id, urgent, ask, replyTo, git } }) {
    const clean = printable(text)
    if (!clean.trim()) return badRequest()
    if (to !== undefined && !isAgentName(to) && !isName(to)) return badRequest()
    if ((id !== undefined && !isId(id)) || (replyTo !== undefined && !isSeq(replyTo)) || !isFlag(urgent) || !isFlag(ask)) return badRequest()
    // Both want something of somebody, so they have to say of whom.
    if ((urgent || ask) && to === undefined) return badRequest()
    const stamp = gitStamp(git)
    if (stamp === null) return badRequest()
    if (bytes(clean) > MAX_TEXT_BYTES) return fail(413, 'too_long')
    const result = await hub.post({
      room, from, kind: agent === undefined ? 'human' : 'agent', to: to ?? null, text: clean, id, urgent, ask, replyTo, git: stamp,
    })
    if (!('error' in result)) return Response.json(result)
    return refuse(result.error, result.known && { known: result.known })
  },
  async '/api/read'({ hub, room, from, agent }) {
    return agent === undefined ? badRequest() : Response.json(await hub.read(room, from))
  },
  async '/api/ack'({ hub, room, from, agent, body: { seq, reactions } }) {
    if (agent === undefined || !isCount(seq) || (reactions !== undefined && !isCount(reactions))) return badRequest()
    await hub.ack(room, from, seq, reactions)
    return done()
  },
  async '/api/status'({ hub, room, from, agent, body: { state, kind, at, v } }) {
    if (agent === undefined || !STATES.includes(state as Status)) return badRequest()
    if (kind !== undefined && !KINDS.includes(kind as AgentKind)) return badRequest()
    if ((at !== undefined && !Number.isFinite(at)) || (v !== undefined && !isVersion(v))) return badRequest()
    // A clock that runs ahead must not lock out everything reported later.
    const when = Math.min(at as number | undefined ?? Date.now(), Date.now())
    await hub.report(room, from, state as Status, when, kind as AgentKind | undefined, v)
    return done()
  },
  async '/api/react'({ hub, room, from, body: { seq, emoji, remove } }) {
    if (!isSeq(seq) || !isFlag(remove) || (!remove && !isEmoji(emoji))) return badRequest()
    const result = await hub.react(room, seq, from, remove ? null : emoji as string)
    return result === 'ok' ? done() : refuse(result)
  },
  async '/api/who'({ hub, room, from, agent }) {
    return agent === undefined ? badRequest() : Response.json(await hub.who(room, from))
  },
  async '/api/recall'({ hub, person, room, agent, body: { last = PAGE_SIZE, query } }) {
    const wanted = query === undefined ? undefined : searched(query)
    if (agent === undefined || wanted === null || !isSeq(last) || last > PAGE_SIZE) return badRequest()
    const found = await hub.recall(person, room, last, wanted)
    return found ? Response.json(found) : refuse('rate_limited')
  },
  // What is pinned stands for what people agreed on, so an agent cannot do it.
  async '/api/pin'({ hub, room, from, agent, body: { seq, remove } }) {
    if (agent !== undefined || !isSeq(seq) || !isFlag(remove)) return badRequest()
    const result = await hub.pin(room, seq, from, remove ?? false)
    return result === 'ok' ? done() : refuse(result)
  },
  async '/api/close'({ hub, room, from, body: { seq } }) {
    if (!isSeq(seq)) return badRequest()
    const result = await hub.close(room, seq, from)
    return result === 'ok' ? done() : refuse(result)
  },
  async '/api/work'({ hub, room, from, agent, body }) {
    const report = workReport(body)
    if (agent === undefined || !report) return badRequest()
    return await hub.reportWork(room, from, report) ? done() : refuse('rate_limited')
  },
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    // Counted before anything else, so a flood never reaches the Durable Object. Cloudflare always sets the header.
    const address = request.headers.get('cf-connecting-ip')
    if (address && !(await env.BY_IP.limit({ key: address })).success) return fail(429, 'rate_limited')
    // The token travels in the first WebSocket frame, never in the URL, so this route has no header check.
    if (url.pathname === '/api/ws') {
      return request.headers.get('upgrade') === 'websocket' ? env.HUB.getByName('hub').fetch(request) : fail(426, 'upgrade_required')
    }
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1] ?? ''
    const person = personFor(token, env.TOKENS)
    if (!person) return fail(401, 'unauthorized')

    const hub = env.HUB.getByName('hub')
    const route = `${request.method} ${url.pathname}`

    if (route === 'GET /api/rooms') return Response.json(await hub.rooms())
    if (route === 'GET /api/trash') return Response.json(await hub.trash())
    if (route === 'GET /api/messages' || route === 'GET /api/work') {
      const room = url.searchParams.get('room')
      if (!isName(room)) return badRequest()
      if (route === 'GET /api/work') return Response.json({ files: await hub.work(room) })
      const before = url.searchParams.get('before')
      if (before === null) return Response.json(await hub.history(room))
      return /^\d{1,15}$/.test(before) ? Response.json(await hub.older(room, Number(before))) : badRequest()
    }
    const pick = <T>(routes: Record<string, T>) => request.method === 'POST' && Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : undefined
    const general = pick(GENERAL), inRoom = pick(IN_ROOM)
    if (!general && !inRoom) return fail(404, 'not_found')

    const body = await request.json<Body | null>().catch(() => null)
    if (!body) return badRequest()
    if (general) return general({ hub, person, body })
    const { room, agent } = body
    if (!isName(room) || (agent !== undefined && !isName(agent))) return badRequest()
    return inRoom!({ hub, person, body, room, agent, from: agent === undefined ? person : `${person}/${agent}` })
  },
}
