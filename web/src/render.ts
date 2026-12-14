import type { History, Message } from '../../shared/protocol'
import { isMine, isRead } from './model'

const PAUSE_MS = 15 * 60_000
const when = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
// Classes that mark a movement in progress. A later update must not take them away half way.
const MOVING = ['enter', 'changed']

export type RoomView = { room: string; preview: string; time: string; current: boolean; unread: boolean }

// Everything a message carries goes in through textContent: it was written by somebody else's program.
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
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

const sameRun = (a: Message, b: Message) => a.from === b.from && a.to === b.to && b.ts - a.ts <= PAUSE_MS
const address = (m: Message) => m.to ? `${m.from} → ${m.to}` : m.from

/** A line in place of the conversation. What is drawn after it appears at once, without movement. */
export function showNotice(target: HTMLElement, text: string): void {
  delete target.dataset.live
  target.replaceChildren(element('p', 'empty', text))
}

function threadNodes({ messages, cursors }: History, me: string): HTMLElement[] {
  if (!messages.length) {
    return [keyed(element('p', 'empty', 'Zatím žádné zprávy. Napiš první, uvidí ji agenti i kolegové.'), 'empty')]
  }
  const lastMine = messages.findLast(m => isMine(m, me))
  return messages.flatMap((m, i) => {
    const before = messages[i - 1]
    const after = messages[i + 1]
    const mine = isMine(m, me)
    const nodes: HTMLElement[] = []
    if (!before || m.ts - before.ts > PAUSE_MS) {
      const time = keyed(element('time', '', when.format(m.ts)), `time:${m.seq}`)
      time.dateTime = new Date(m.ts).toISOString()
      nodes.push(time)
    }
    if (!mine && (!before || !sameRun(before, m))) nodes.push(keyed(element('p', 'sender', address(m)), `sender:${m.seq}`))
    const row = keyed(element('div', ['row', mine && 'mine', (!after || !sameRun(m, after)) && 'last'].filter(Boolean).join(' ')), `row:${m.seq}`)
    const bubble = element('div', 'bubble', m.text)
    bubble.title = address(m)
    row.append(bubble)
    nodes.push(row)
    if (m === lastMine) nodes.push(keyed(element('p', 'receipt', isRead(m, cursors) ? 'Přečteno' : 'Doručeno'), `receipt:${m.seq}`))
    return nodes
  })
}

/** Three dots on the side where that agent's answer will land. */
function typingNodes(agent: string, me: string): HTMLElement[] {
  const mine = agent.split('/')[0] === me
  const row = keyed(element('div', mine ? 'row mine last typing' : 'row last typing'), `typing:${agent}`)
  row.setAttribute('aria-label', `${agent} píše…`)
  const bubble = element('div', 'bubble')
  bubble.title = `${agent} píše…`
  bubble.append(element('i'), element('i'), element('i'))
  row.append(bubble)
  return mine ? [row] : [keyed(element('p', 'sender', agent), `typist:${agent}`), row]
}

export function renderThread(target: HTMLElement, history: History, me: string, typing: string[] = []): void {
  const wanted = [...threadNodes(history, me), ...typing.flatMap(agent => typingNodes(agent, me))]
  if (target.dataset.live) {
    const drawn = new Set(([...target.children] as HTMLElement[]).map(child => child.dataset.key))
    for (const node of wanted) if (!drawn.has(node.dataset.key)) node.classList.add('enter')
  }
  patch(target, wanted, (kept, fresh) => {
    const moving = MOVING.filter(name => kept.classList.contains(name))
    // A message never changes; only "delivered" turning into "read" does.
    const reworded = fresh.classList.contains('receipt') && kept.textContent !== fresh.textContent
    kept.className = fresh.className
    kept.classList.add(...moving)
    if (reworded) {
      kept.textContent = fresh.textContent
      kept.classList.add('changed')
    }
  })
  target.dataset.live = 'yes'
}

function roomItem({ room, preview, time, current, unread }: RoomView): HTMLElement {
  const link = element('a', current ? 'room current' : 'room')
  link.href = `#${encodeURIComponent(room)}`
  if (unread) link.setAttribute('aria-label', `${room}, nepřečtené`)
  link.append(
    element('span', unread ? 'dot' : 'dot off'),
    element('span', 'avatar', [...room][0]?.toUpperCase() ?? ''),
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
    part.className = next.children[i].className
    part.textContent = next.children[i].textContent
  })
}

export function renderRooms(list: HTMLElement, rooms: RoomView[]): void {
  const items = () => Array.from(list.children) as HTMLElement[]
  const before = new Map(items().map(item => [item, item.getBoundingClientRect().top]))
  patch(list, rooms.length ? rooms.map(roomItem)
    : [keyed(element('li', 'empty', 'Zatím žádná konverzace. Vznikne, jakmile první agent napíše.'), '')], updateRoom)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  // A conversation with news slides to its new place.
  for (const item of items()) {
    const was = before.get(item)
    const moved = was === undefined ? 0 : was - item.getBoundingClientRect().top
    if (moved) item.animate?.([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.32, .72, 0, 1)' })
  }
}
