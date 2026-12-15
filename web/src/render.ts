import type { AgentKind, History, Member, Message, Reaction, Status } from '../../shared/protocol'
import { ART, DEFS, customPicture } from './art'
import { dateFormat, t } from './i18n'
import { isMine, isRead } from './model'

const PAUSE_MS = 15 * 60_000
// Classes that mark a movement in progress. A later update must not take them away half way.
const MOVING = ['enter', 'changed']

export type RoomView = { room: string; preview: string; time: string; current: boolean; unread: boolean; faces: Member[] }

// Everything a message carries goes in through textContent: it was written by somebody else's program.
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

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

/** One hidden drawing holds the shading all characters share. */
function shading(): void {
  if (!document.getElementById('art-defs')) document.body.insertAdjacentHTML('beforeend', DEFS)
}

function avatar(kind: AgentKind): HTMLElement {
  const face = element('span', `avatar kind-${kind}`)
  const custom = customPicture(kind)
  if (custom) {
    const picture = element('img')
    picture.src = `/avatars/${custom}`
    picture.alt = ''
    face.append(picture)
  } else {
    shading()
    face.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true">${ART[kind] ?? ART.claude}</svg>`
  }
  return face
}

const initial = (name: string) => [...name][0]?.toUpperCase() ?? ''

/** The face beside a message: an agent's character, or a person's first letter. */
function faceOf(from: string, kinds: Map<string, AgentKind>): HTMLElement {
  const face = from.includes('/') ? avatar(kinds.get(from) ?? 'claude') : element('span', 'avatar', initial(from))
  face.className = `face ${face.className}`
  return face
}

function keyed<T extends HTMLElement>(node: T, key: string): T {
  node.dataset.key = key
  return node
}

/** Brings the children of `target` to `wanted`, keeping those that stay, so nothing already on screen starts over. */
function patch(target: HTMLElement, wanted: HTMLElement[], update: (kept: HTMLElement, fresh: HTMLElement) => void): void {
  const keys = new Set(wanted.map(node => node.dataset.key))
  for (const child of [...target.children] as HTMLElement[]) if (!keys.has(child.dataset.key)) child.remove()
  const drawn = new Map(([...target.children] as HTMLElement[]).map(child => [child.dataset.key, child]))
  wanted.forEach((fresh, i) => {
    const node = drawn.get(fresh.dataset.key) ?? fresh
    if (node !== fresh) update(node, fresh)
    if (target.children[i] !== node) target.insertBefore(node, target.children[i] ?? null)
  })
}

/** What was reacted with, as a small badge on the corner of the bubble: each emoji once, and how many reacted in all. */
function tapbacks(list: Reaction[]): HTMLElement | null {
  if (!list.length) return null
  const badge = element('span', 'tapbacks', [...new Set(list.map(r => r.emoji))].join(''))
  badge.title = list.map(r => `${r.emoji} ${r.from}`).join('\n')
  if (list.length > 1) badge.append(element('small', '', String(list.length)))
  return badge
}

const sameRun = (a: Message, b: Message) => a.from === b.from && a.to === b.to && b.ts - a.ts <= PAUSE_MS
const address = (m: Message) => m.to ? `${m.from} → ${m.to}` : m.from

/** A line in place of the conversation. What is drawn after it appears at once, without movement. */
export function showNotice(target: HTMLElement, text: string): void {
  delete target.dataset.live
  target.replaceChildren(element('p', 'empty', text))
}

function threadNodes({ messages, cursors, reactions = [] }: History, me: string, kinds: Map<string, AgentKind>): HTMLElement[] {
  if (!messages.length) {
    return [keyed(element('p', 'empty', t('noMessages')), 'empty')]
  }
  const lastMine = messages.findLast(m => isMine(m, me))
  return messages.flatMap((m, i) => {
    const before = messages[i - 1]
    const after = messages[i + 1]
    // People write on the right, agents on the left, whoever they belong to.
    const person = m.kind === 'human'
    const mine = person && isMine(m, me)
    const startsRun = !before || !sameRun(before, m)
    const endsRun = !after || !sameRun(m, after)
    const nodes: HTMLElement[] = []
    if (!before || m.ts - before.ts > PAUSE_MS) {
      const [day, hour] = stamp(m.ts)
      const time = keyed(element('time'), `time:${m.seq}`)
      time.append(element('b', '', day), ` ${hour}`)
      time.dateTime = new Date(m.ts).toISOString()
      nodes.push(time)
    }
    if (!mine && startsRun) nodes.push(keyed(element('p', person ? 'sender right' : 'sender', address(m)), `sender:${m.seq}`))
    const reacted = tapbacks(reactions.filter(r => r.seq === m.seq))
    const row = keyed(element('div', ['row', person && 'right', mine && 'mine', endsRun && 'last', onlyEmoji(m.text) && 'jumbo', reacted && 'tapped'].filter(Boolean).join(' ')), `row:${m.seq}`)
    const bubble = element('div', 'bubble', m.text)
    bubble.title = address(m)
    if (reacted) bubble.append(reacted)
    // Once per run, beside its last message; the others keep its place so the bubbles line up.
    if (!person) row.append(endsRun ? faceOf(m.from, kinds) : element('span', 'face spacer'))
    row.append(bubble)
    nodes.push(row)
    if (m === lastMine) nodes.push(keyed(element('p', person ? 'receipt right' : 'receipt', t(isRead(m, cursors) ? 'read' : 'delivered')), `receipt:${m.seq}`))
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

export function renderThread(target: HTMLElement, history: History, me: string, typing: string[] = []): void {
  const kinds = new Map(history.members.map(member => [member.agent, member.kind]))
  const wanted = [...threadNodes(history, me, kinds), ...typing.flatMap(agent => typingNodes(agent, kinds))]
  if (target.dataset.live) {
    const drawn = new Set(([...target.children] as HTMLElement[]).map(child => child.dataset.key))
    const newest = Math.max(0, ...[...drawn].flatMap(key => key?.startsWith('row:') ? [Number(key.slice(4))] : []))
    // Whatever comes in above what is already shown was loaded from the past; it does not arrive.
    for (const node of wanted) if (!drawn.has(node.dataset.key) && !(Number(node.dataset.key?.split(':')[1]) < newest)) node.classList.add('enter')
  }
  patch(target, wanted, (kept, fresh) => {
    const moving = MOVING.filter(name => kept.classList.contains(name))
    // A message never changes; only "delivered" turning into "read" does.
    const reworded = fresh.classList.contains('receipt') && kept.textContent !== fresh.textContent
    kept.className = fresh.className
    kept.classList.add(...moving)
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
        kept.querySelector(':scope > .bubble')!.append(newBadge)
      }
    }
    // "Today" turns into "yesterday" while the page stays open.
    if (kept.tagName === 'TIME' && kept.textContent !== fresh.textContent) kept.replaceChildren(...fresh.childNodes)
    if (reworded) {
      kept.textContent = fresh.textContent
      kept.classList.add('changed')
    }
  })
  target.dataset.live = 'yes'
}

/** Who stands for a conversation in the list: up to three faces of a group, one for a pair, a letter otherwise. */
function faceSlot(room: string, faces: Member[]): HTMLElement {
  if (faces.length === 1) return avatar(faces[0].kind)
  if (!faces.length) return element('span', 'avatar', initial(room))
  const stack = element('span', 'faces')
  stack.append(...faces.slice(0, 3).map(member => avatar(member.kind)))
  return stack
}

function roomItem({ room, preview, time, current, unread, faces }: RoomView): HTMLElement {
  const link = element('a', current ? 'room current' : 'room')
  link.href = `#${encodeURIComponent(room)}`
  if (unread) link.setAttribute('aria-label', t('unread', { room }))
  link.append(
    element('span', unread ? 'dot' : 'dot off'),
    faceSlot(room, faces),
    element('strong', '', room),
    element('time', '', time),
    element('span', 'preview', preview),
  )
  const item = keyed(element('li'), room)
  item.append(link)
  return item
}

function updateRoom(kept: HTMLElement, fresh: HTMLElement): void {
  const [link, next] = [kept.firstElementChild!, fresh.firstElementChild!]
  link.className = next.className
  const label = next.getAttribute('aria-label')
  if (label) link.setAttribute('aria-label', label)
  else link.removeAttribute('aria-label')
  // Field by field, so the unread dot can grow and shrink instead of being swapped.
  Array.from(link.children).forEach((part, i) => {
    const wanted = next.children[i]
    if (i === 1) {
      if (part.outerHTML !== wanted.outerHTML) part.replaceWith(wanted.cloneNode(true))
      return
    }
    part.className = wanted.className
    part.textContent = wanted.textContent
  })
}

export function renderRooms(list: HTMLElement, rooms: RoomView[], nothing = t('noRooms')): void {
  const items = () => Array.from(list.children) as HTMLElement[]
  const before = new Map(items().map(item => [item, item.getBoundingClientRect().top]))
  patch(list, rooms.length ? rooms.map(roomItem)
    : [keyed(element('li', 'empty', nothing), '')], (kept, fresh) => {
    if (fresh.classList.contains('empty')) kept.textContent = fresh.textContent
    else updateRoom(kept, fresh)
  })
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  // A conversation with news slides to its new place.
  for (const item of items()) {
    const was = before.get(item)
    const moved = was === undefined ? 0 : was - item.getBoundingClientRect().top
    if (moved) item.animate?.([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.32, .72, 0, 1)' })
  }
}

function memberItem({ agent, kind, status }: Member): HTMLElement {
  const item = keyed(element('li', 'member'), agent)
  item.title = agent
  const picture = element('span', 'pic')
  picture.append(avatar(kind), element('i', `status ${status}`))
  item.append(picture, element('span', 'who', agent), element('span', 'state', t(status)))
  return item
}

/** Everyone in the conversation and what each is doing. */
export function renderMembers(list: HTMLElement, members: Member[]): void {
  patch(list, members.length ? members.map(memberItem) : [keyed(element('li', 'empty', t('noMembers')), '')], (kept, fresh) => {
    // Only what changed, so that a pulsing dot does not start over with every report.
    if (kept.innerHTML !== fresh.innerHTML) kept.replaceChildren(...fresh.childNodes)
  })
}
