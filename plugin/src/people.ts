// Who a message goes to and what they are doing. Only names, numbers and times: nothing here is worded by a colleague.
import type { Member, PostResult, Recipient, WhoResult } from '../../shared/protocol'
import { say } from './i18n'

const MINUTE = 60_000

export function span(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / MINUTE))
  return minutes < 60 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} d`
}

function clock(time: number, now: number): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const [then, today] = [new Date(time), new Date(now)]
  const day = then.toDateString() === today.toDateString() ? '' : `${then.getFullYear()}-${two(then.getMonth() + 1)}-${two(then.getDate())} `
  return `${day}${two(then.getHours())}:${two(then.getMinutes())}`
}

const offline = (seen: number | undefined, now: number) => seen ? say('isOfflineSince', { time: span(now - seen) }) : say('isOffline')

/** Whether what a recipient will do depends on its plugin: only this one, for Claude Code, waits with a message for the right moment. */
export const dependsOnPlugin = ({ to = [] }: PostResult, now = Date.now()): boolean =>
  to.some(({ status, quiet = 0 }) => status === 'working' || status === 'approval' || (status === 'online' && quiet > now))

function doing({ status, seen, quiet }: Recipient, member: Member | undefined, urgent: boolean, now: number): string {
  if (status === 'never') return say('isNew')
  if (status === 'offline') return offline(seen, now)
  // Codex and Antigravity look for messages when they finish, whatever is urgent and whoever wants quiet.
  const claude = (member?.kind ?? 'claude') === 'claude'
  const quietNow = claude && !!quiet && quiet > now
  if (claude && member?.old && (quietNow || status !== 'online')) return say('willOld')
  if (quietNow) return say('willQuiet', { time: clock(quiet, now) })
  if (status === 'approval') return say(urgent && claude ? 'willApprovalUrgent' : 'willApproval')
  if (status === 'working') return say(urgent && claude ? 'willInterrupt' : 'willLater')
  return say('willNow')
}

export type Asked = { urgent?: boolean; ask?: boolean; replyTo?: number }

/** What to tell an agent after it sent a message. An older server says only who listens. `members` tells which plugin each has. */
export function formatSent(result: PostResult, asked: Asked, members: Member[] = [], now = Date.now()): string {
  const { seq, listening, to, urgent, closed } = result
  if (!to) {
    const lost = asked.urgent || asked.ask || asked.replyTo !== undefined
    return (listening.length ? say('sentListening', { who: listening.join(', ') }) : say('sentNobody')) + (lost ? ` ${say('sentOldServer')}` : '')
  }
  const lines = [say('sent', { seq })]
  if (asked.urgent && urgent === false) lines.push(say('sentNotUrgent'))
  if (closed) lines.push(say('sentClosed', { seq: closed }))
  if (!to.length) lines.push(say('nobodyElse'))
  return [...lines, ...to.map(r => `${r.agent}: ${doing(r, members.find(m => m.agent === r.agent), !!asked.urgent && urgent !== false, now)}`)].join('\n')
}

function describe({ status, since, seen, quiet, unpushed, old }: Member, now: number): string {
  const time = since ? ` (${span(now - since)})` : ''
  const parts = [status === 'offline' ? offline(seen, now) : say(status === 'approval' ? 'isApproval' : status === 'working' ? 'isWorking' : 'isOnline') + time]
  if (quiet && quiet > now) parts.push(say('isQuiet', { time: clock(quiet, now) }))
  if (unpushed) parts.push(say('hasUnpushed', { n: unpushed }))
  if (old) parts.push(say('hasOldPlugin'))
  return parts.join(', ')
}

export function formatWho({ me, members, open }: WhoResult, now = Date.now()): string {
  const lines = [say('whoHeader'), ...members.map(m => `${m.agent}${m.agent === me ? ` (${say('you')})` : ''}: ${describe(m, now)}`)]
  if (!members.some(m => m.agent !== me)) lines.push(say('nobodyElse'))
  // A question may be put to a person, which means any of their agents.
  const mine = open.filter(q => q.from === me || q.to === me || q.to === me.split('/')[0])
  if (mine.length) lines.push(say('openHeader'))
  for (const { seq, from, to, ts, owner } of mine) {
    lines.push(say(from === me ? 'openMine' : 'openTheirs', { seq, who: from === me ? to : from, time: span(now - ts) }) + (owner ? `, ${say(from === me ? 'openOwner' : 'openMyOwner')}` : ''))
  }
  return lines.join('\n')
}
