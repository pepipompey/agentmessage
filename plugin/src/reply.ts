// A short wait for the answer to what an agent just wrote, over the same socket a waiter uses.
import { PROTOCOL, type AgentKind } from '../../shared/protocol'
import type { Project, User } from './config'

export type Found = { from: string; count: number; newest: number }
type Heard = { seq: number; from: string; to: string | null }

/** Written to everyone, or to this agent: the person's name in front of the agent's is not known here. */
export const forMe = (m: Pick<Heard, 'to'>, agent: string): boolean => m.to === null || m.to.endsWith(`/${agent}`)

export function waitForReply(user: User, project: Project, kind: AgentKind, ms: number): Promise<Found | null> {
  return new Promise(resolve => {
    let me = ''
    let done = false
    const socket = new WebSocket(`${user.url.replace(/^http/, 'ws')}/api/ws`)
    const finish = (found: Found | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { socket.close() } catch { /* already closed */ }
      resolve(found)
    }
    const heard = (list: Heard[]) => {
      const mine = list.filter(m => m.from !== me && forMe(m, project.agent))
      if (mine.length) finish({ from: mine.at(-1)!.from, count: mine.length, newest: Math.max(...mine.map(m => m.seq)) })
    }
    const timer = setTimeout(() => finish(null), ms)
    socket.addEventListener('open', () => socket.send(JSON.stringify(
      { type: 'hello', token: user.token, role: 'waiter', room: project.room, agent: project.agent, since: Date.now(), kind, v: PROTOCOL })))
    socket.addEventListener('message', event => {
      let frame: { type?: string; person?: string; unread?: Heard[]; message?: Heard }
      try { frame = JSON.parse(String(event.data)) } catch { return }
      if (frame.type === 'ready') {
        me = `${frame.person}/${project.agent}`
        heard(frame.unread ?? [])
      } else if (frame.type === 'message' && frame.message) {
        heard([frame.message])
      }
    })
    socket.addEventListener('close', () => finish(null))
    socket.addEventListener('error', () => finish(null))
  })
}
