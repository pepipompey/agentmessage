// What waits for this person, from all conversations. It only says so and leads there: agreeing to anything happens elsewhere.
import type { RoomSummary } from '../../shared/protocol'
import { element, keyed, patch, refill } from './dom'
import { t } from './i18n'
import { oneLine, personOf } from './model'
import { span } from './time'

/** An agent is given this long to answer before its silence is worth anybody's attention. */
const PATIENCE_MS = 10 * 60_000
/** First what holds an agent up, last what may still sort itself out. */
const ORDER = ['approval', 'asked', 'paused', 'unanswered'] as const

export type Waits = { kind: typeof ORDER[number]; room: string; agent?: string; to?: string; since?: number; seq?: number; text?: string; owner?: boolean }

export function waitingFor(rooms: RoomSummary[], me: string, now: number): Waits[] {
  const found = rooms.flatMap(({ room, paused, members, open = [] }): Waits[] => [
    ...members.filter(m => m.status === 'approval' && personOf(m.agent) === me).map(({ agent, since }): Waits => ({ kind: 'approval', room, agent, since })),
    ...open.flatMap(({ seq, from, to, text, ts, owner }): Waits[] => {
      const question = { room, agent: from, to, since: ts, seq, text, owner }
      if (to === me || (owner && personOf(to) === me)) return [{ kind: 'asked', ...question }]
      return personOf(from) === me && now - ts > PATIENCE_MS ? [{ kind: 'unanswered', ...question }] : []
    }),
    ...paused ? [{ kind: 'paused' as const, room }] : [],
  ])
  return found.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.since ?? 0) - (b.since ?? 0))
}

function describe({ kind, room, agent = '', to, text = '', owner }: Waits): [string, string] {
  switch (kind) {
    case 'approval': return [agent, `${room} · ${t('waitsApproval')}`]
    case 'asked': return [agent, `${room} · ${t('waitsDecision')}: ${oneLine(text)}`]
    case 'unanswered': return [`${agent} → ${to}`, `${room} · ${t(owner ? 'waitsOwner' : 'noAnswer')}: ${oneLine(text)}`]
    case 'paused': return [room, t('waitsContinue')]
  }
}

function waitingItem(waits: Waits, now: number): HTMLElement {
  const { kind, room, agent, seq, since } = waits
  const [title, text] = describe(waits)
  const link = element('a', `entry ${kind}`)
  link.href = `#${encodeURIComponent(room)}`
  if (seq) link.dataset.seq = String(seq)
  // What is written after going there is the answer.
  if (kind === 'asked') link.dataset.reply = 'yes'
  link.append(element('strong', '', title), element('time', '', since ? span(now - since) : ''), element('span', 'preview', text))
  const item = keyed(element('li'), [kind, room, seq ?? agent].join(' '))
  item.append(link)
  return item
}

export function renderWaiting(box: HTMLElement, list: Waits[], now = Date.now()): void {
  box.hidden = !list.length
  patch(box.querySelector('ul')!, list.map(waits => waitingItem(waits, now)), refill)
}
