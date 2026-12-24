import type { AgentKind, History, Message, OpenQuestion, Reaction } from '../../shared/protocol'
import { element, keyed, patch } from './dom'
import { dateFormat, t } from './i18n'
import { isMine, isRead, oneLine, readsWhenDone } from './model'
import type { Waiting } from './outbox'
import { faceOf } from './render'
import { richText } from './rich'

const PAUSE_MS = 15 * 60_000
// Classes that mark a movement in progress. A later update must not take them away half way.
const MOVING = ['enter', 'changed', 'flash']

/** What only this page knows: my messages on their way, and how far I had read when the line of new messages was put there. */
export type Extra = { waiting?: Waiting[]; line?: number }
type Item = Message & { waiting?: Waiting }

/** The day and the time above messages that follow a pause, the way Messages writes them. */
export function stamp(ts: number, now = Date.now()): [string, string] {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((midnight(now) - midnight(ts)) / 86_400_000)
  const day = days === 0 ? t('today') : days === 1 ? t('yesterday')
    : days > 1 && days < 7 ? dateFormat({ weekday: 'long' }).format(ts) : dateFormat({ weekday: 'short', day: 'numeric', month: 'numeric' }).format(ts)
  return [day, dateFormat({ hour: '2-digit', minute: '2-digit' }).format(ts)]
}

const glyphs = new Intl.Segmenter()
/** Up to three emoji and nothing else are shown large, without a bubble. */
function onlyEmoji(text: string): boolean {
  const seen = [...glyphs.segment(text.replace(/\s+/g, ''))]
  return seen.length > 0 && seen.length <= 3 && seen.every(g => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g.segment))
}

/** What was reacted with, as a small badge on the corner of the bubble: each emoji once, and how many reacted in all. */
function tapbacks(list: Reaction[]): HTMLElement | null {
  if (!list.length) return null
  const badge = element('span', 'tapbacks', [...new Set(list.map(r => r.emoji))].join(''))
  badge.title = list.map(r => `${r.emoji} ${r.from}`).join('\n')
  if (list.length > 1) badge.append(element('small', '', String(list.length)))
  return badge
}

// A message with a mark stands on its own: the mark is on the line with the sender.
const sameRun = (a: Message, b: Message) => a.from === b.from && a.to === b.to && b.ts - a.ts <= PAUSE_MS && ![a, b].some(m => m.urgent || m.ask)
const address = (m: Message) => m.to ? `${m.from} → ${m.to}` : m.from
const keyOf = (id: string) => `w-${id}`

/** A line in place of the conversation. What is drawn after it appears at once, without movement. */
export function showNotice(target: HTMLElement, text: string): void {
  delete target.dataset.live
  target.replaceChildren(element('p', 'empty', text))
}

/** The address, whether it is urgent, and what an open question waits for. */
function senderLine(m: Message, question: OpenQuestion | undefined): HTMLElement {
  const line = element('p', m.kind === 'human' ? 'sender right' : 'sender', address(m))
  if (m.urgent) line.append(' · ', element('b', 'urgent', t('urgent')))
  if (question) line.append(' · ', element('b', 'question', t(question.owner ? 'waitsOwner' : 'waitsAnswer')))
  return line
}

function quoteOf(m: Message, original: Message | undefined): HTMLElement {
  const quote = element('button', m.kind === 'human' ? 'quote right' : 'quote')
  quote.type = 'button'
  quote.dataset.jump = String(m.replyTo)
  quote.append(...original ? [element('b', '', original.from), element('span', '', oneLine(original.text))] : [element('span', '', t('earlier'))])
  return quote
}

function receiptOf(m: Item, { cursors, members }: History): HTMLElement {
  const { waiting } = m
  const receipt = element('p', ['receipt', m.kind === 'human' && 'right', waiting?.failed && 'failed'].filter(Boolean).join(' '))
  if (waiting?.failed) {
    const again = element('button', '', t('tryAgain'))
    again.type = 'button'
    again.dataset.retry = waiting.id
    receipt.append([t('notDelivered'), waiting.reason && t(waiting.reason)].filter(Boolean).join(' '), ' ', again)
  } else {
    receipt.textContent = t(waiting ? 'sending' : isRead(m, cursors) ? 'read' : readsWhenDone(m, members) ? 'readWhenDone' : 'delivered')
  }
  return receipt
}

/** `drawn` are the rows already on screen: what is in their bubbles stays, so it is not worked out again. */
function threadNodes(history: History, me: string, kinds: Map<string, AgentKind>, { waiting = [], line = 0 }: Extra, drawn: Set<string | undefined>): HTMLElement[] {
  const { messages, reactions = [], open = [] } = history
  const end = messages.at(-1)?.ts ?? 0
  const items: Item[] = [...messages, ...waiting.map(w =>
    ({ seq: 0, room: w.room, from: me, kind: 'human' as const, to: w.to ?? null, text: w.text, ts: Math.max(w.at, end), replyTo: w.replyTo, waiting: w }))]
  if (!items.length) {
    return [keyed(element('p', 'empty', t('noMessages')), 'empty')]
  }
  const lastMine = items.findLast(m => isMine(m, me))
  const firstNew = line ? messages.find(m => m.seq > line && m.from !== me) : undefined
  const bySeq = new Map(messages.map(m => [m.seq, m]))
  return items.flatMap((m, i) => {
    const before = items[i - 1]
    const after = items[i + 1]
    const id = m.waiting ? keyOf(m.waiting.id) : String(m.seq)
    // People write on the right, agents on the left, whoever they belong to.
    const person = m.kind === 'human'
    const mine = person && isMine(m, me)
    const startsRun = !before || !sameRun(before, m) || m === firstNew
    const endsRun = !after || !sameRun(m, after) || after === firstNew
    const nodes: HTMLElement[] = []
    if (m === firstNew) nodes.push(keyed(element('p', 'new', t('newMessages')), 'new:line'))
    if (!before || m.ts - before.ts > PAUSE_MS) {
      const [day, hour] = stamp(m.ts)
      const time = keyed(element('time'), `time:${id}`)
      time.append(element('b', '', day), ` ${hour}`)
      time.dateTime = new Date(m.ts).toISOString()
      nodes.push(time)
    }
    if (startsRun && (!mine || m.urgent || m.ask)) nodes.push(keyed(senderLine(m, open.find(q => q.seq === m.seq)), `sender:${id}`))
    if (m.replyTo) nodes.push(keyed(quoteOf(m, bySeq.get(m.replyTo)), `quote:${id}`))
    const reacted = tapbacks(m.waiting ? [] : reactions.filter(r => r.seq === m.seq))
    const classes = ['row', person && 'right', mine && 'mine', endsRun && 'last', onlyEmoji(m.text) && 'jumbo', reacted && 'tapped', m.waiting && !m.waiting.failed && 'waiting']
    const row = keyed(element('div', classes.filter(Boolean).join(' ')), `row:${id}`)
    const bubble = element('div', 'bubble')
    if (!drawn.has(row.dataset.key)) bubble.append(...richText(m.text))
    bubble.title = address(m)
    // The keyboard comes in at the last message; arrows go on from there.
    bubble.tabIndex = after ? -1 : 0
    if (reacted) bubble.append(reacted)
    // Once per run, beside its last message; the others keep its place so the bubbles line up.
    if (!person) row.append(endsRun ? faceOf(m.from, kinds) : element('span', 'face spacer'))
    row.append(bubble)
    nodes.push(row)
    if (m === lastMine || m.waiting?.failed) nodes.push(keyed(receiptOf(m, history), `receipt:${id}`))
    return nodes
  })
}

/** Three dots where an agent's answer will land. */
function typingNodes(agent: string, kinds: Map<string, AgentKind>): HTMLElement[] {
  const row = keyed(element('div', 'row last typing'), `typing:${agent}`)
  row.setAttribute('aria-label', t('typing', { agent }))
  const bubble = element('div', 'bubble')
  bubble.title = t('typing', { agent })
  bubble.append(element('i'), element('i'), element('i'))
  const face = faceOf(agent, kinds)
  face.classList.add('writing')
  row.append(face, bubble)
  return [keyed(element('p', 'sender', agent), `typist:${agent}`), row]
}

/** A message the server has taken keeps the bubble it was sent from: its elements only get the names of a stored one. */
export function settle(target: HTMLElement, id: string, seq: number): void {
  for (const node of [...target.children] as HTMLElement[]) {
    const [part, whose] = node.dataset.key?.split(':') ?? []
    if (whose === keyOf(id)) node.dataset.key = `${part}:${seq}`
  }
}

/** A kept row's bubble is never drawn anew, so everything that can change on it is brought over here. */
function updateRow(kept: HTMLElement, fresh: HTMLElement): void {
  const bubble = kept.querySelector<HTMLElement>(':scope > .bubble')!
  bubble.tabIndex = fresh.querySelector<HTMLElement>(':scope > .bubble')!.tabIndex
  // The face moves to whichever message is last in the run.
  const [had, has] = [kept.querySelector(':scope > .face'), fresh.querySelector(':scope > .face')]
  if (had && has && had.outerHTML !== has.outerHTML) had.replaceWith(has)
  // A reaction changes the badge on the bubble; a new one pops up, one that was only changed does not.
  const badge = (row: Element) => row.querySelector<HTMLElement>(':scope > .bubble > .tapbacks')
  const [oldBadge, newBadge] = [badge(kept), badge(fresh)]
  if (oldBadge && newBadge ? oldBadge.title + oldBadge.textContent !== newBadge.title + newBadge.textContent : oldBadge !== newBadge) {
    oldBadge?.remove()
    if (newBadge) {
      if (!oldBadge) newBadge.classList.add('pop')
      bubble.append(newBadge)
    }
  }
}

export function renderThread(target: HTMLElement, history: History, me: string, typing: string[] = [], extra: Extra = {}): void {
  const kinds = new Map(history.members.map(member => [member.agent, member.kind]))
  const drawn = new Set(([...target.children] as HTMLElement[]).map(child => child.dataset.key))
  const wanted = [...threadNodes(history, me, kinds, extra, drawn), ...typing.flatMap(agent => typingNodes(agent, kinds))]
  if (target.dataset.live) {
    const newest = Math.max(0, ...[...drawn].flatMap(key => key?.startsWith('row:') ? [Number(key.slice(4)) || 0] : []))
    // Whatever comes in above what is already shown was loaded from the past; it does not arrive.
    for (const node of wanted) if (!drawn.has(node.dataset.key) && !(Number(node.dataset.key?.split(':')[1]) < newest)) node.classList.add('enter')
  }
  patch(target, wanted, (kept, fresh) => {
    const moving = MOVING.filter(name => kept.classList.contains(name))
    kept.className = fresh.className
    kept.classList.add(...moving)
    if (kept.classList.contains('row')) return updateRow(kept, fresh)
    // Around the bubbles only words change: "delivered" into "read", "today" into "yesterday", an answered question.
    if (kept.innerHTML === fresh.innerHTML) return
    kept.replaceChildren(...fresh.childNodes)
    if (fresh.classList.contains('receipt')) kept.classList.add('changed')
  })
  target.dataset.live = 'yes'
}
