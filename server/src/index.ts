import { KINDS, MAX_TEXT_BYTES, STATES, type AgentKind, type Status } from '../../shared/protocol'
import { isAgentName, isEmoji, isName, personFor } from './auth'
import type { Hub } from './hub'

export { Hub } from './hub'

export interface Env {
  HUB: DurableObjectNamespace<Hub>
  TOKENS: string
  BY_IP: RateLimit
  /** Optional: messages older than this many days are deleted. Unset means they are kept. */
  RETENTION_DAYS?: string
}

const fail = (status: number, error: string) => Response.json({ error }, { status })
// Control characters can drive the reader's terminal, and bidi overrides show text other than what it says.
const UNPRINTABLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g
const badRequest = () => fail(400, 'bad_request')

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
    if (route === 'GET /api/messages') {
      const room = url.searchParams.get('room')
      if (!isName(room)) return badRequest()
      const before = url.searchParams.get('before')
      if (before === null) return Response.json(await hub.history(room))
      return /^\d{1,15}$/.test(before) ? Response.json(await hub.older(room, Number(before))) : badRequest()
    }
    if (!['POST /api/messages', 'POST /api/read', 'POST /api/ack', 'POST /api/status', 'POST /api/continue', 'POST /api/delete', 'POST /api/react'].includes(route)) return fail(404, 'not_found')

    const body = await request.json<Record<string, unknown> | null>().catch(() => null)
    const room = body?.room
    if (!body || !isName(room)) return badRequest()

    if (route === 'POST /api/continue' || route === 'POST /api/delete') {
      await (route === 'POST /api/delete' ? hub.deleteRoom(room) : hub.resume(room))
      return new Response(null, { status: 204 })
    }

    const { agent, to, text } = body
    if (agent !== undefined && !isName(agent)) return badRequest()

    if (route === 'POST /api/read') {
      return agent === undefined ? badRequest() : Response.json(await hub.read(room, `${person}/${agent}`))
    }
    if (route === 'POST /api/status') {
      const { state, kind, at } = body
      if (agent === undefined || !STATES.includes(state as Status)) return badRequest()
      if (kind !== undefined && !KINDS.includes(kind as AgentKind)) return badRequest()
      if (at !== undefined && !Number.isFinite(at)) return badRequest()
      // A clock that runs ahead must not lock out everything reported later.
      const when = Math.min(at as number | undefined ?? Date.now(), Date.now())
      await hub.report(room, `${person}/${agent}`, state as Status, when, kind as AgentKind | undefined)
      return new Response(null, { status: 204 })
    }
    if (route === 'POST /api/react') {
      const { seq, emoji, remove } = body
      if (!Number.isSafeInteger(seq) || (seq as number) < 1 || (remove !== undefined && typeof remove !== 'boolean')) return badRequest()
      if (!remove && !isEmoji(emoji)) return badRequest()
      const result = await hub.react(room, seq as number, agent === undefined ? person : `${person}/${agent}`, remove ? null : emoji as string)
      return result === 'ok' ? new Response(null, { status: 204 }) : result === 'no_message' ? fail(404, 'no_message') : fail(429, 'rate_limited')
    }
    if (route === 'POST /api/ack') {
      const { seq, reactions } = body
      if (agent === undefined || !Number.isSafeInteger(seq) || (seq as number) < 0) return badRequest()
      if (reactions !== undefined && (!Number.isSafeInteger(reactions) || (reactions as number) < 0)) return badRequest()
      await hub.ack(room, `${person}/${agent}`, seq as number, reactions as number | undefined)
      return new Response(null, { status: 204 })
    }

    const clean = typeof text === 'string' ? text.replace(UNPRINTABLE, '') : ''
    if (!clean.trim()) return badRequest()
    if (to !== undefined && !isAgentName(to)) return badRequest()
    if (new TextEncoder().encode(clean).length > MAX_TEXT_BYTES) return fail(413, 'too_long')
    const result = await hub.post({
      room,
      from: agent === undefined ? person : `${person}/${agent}`,
      kind: agent === undefined ? 'human' : 'agent',
      to: to ?? null,
      text: clean,
    })
    return typeof result === 'string' ? fail(429, result) : Response.json(result)
  },
}
