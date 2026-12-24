import type { AgentKind, Member, Pin } from '../../shared/protocol'
import { ART, DEFS, MOON, customPicture } from './art'
import { element, keyed, patch, refill } from './dom'
import { t } from './i18n'
import { oneLine } from './model'
import { when } from './time'

export type RoomView = { room: string; preview: string; time: string; current: boolean; unread: boolean; faces: Member[] }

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
export function faceOf(from: string, kinds: Map<string, AgentKind>): HTMLElement {
  const face = from.includes('/') ? avatar(kinds.get(from) ?? 'claude') : element('span', 'avatar', initial(from))
  face.className = `face ${face.className}`
  return face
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

function memberItem({ agent, kind, status, quiet }: Member): HTMLElement {
  const item = keyed(element('li', 'member'), agent)
  const button = element('button')
  button.type = 'button'
  button.dataset.agent = agent
  button.title = t('details', { agent })
  button.setAttribute('aria-haspopup', 'dialog')
  const picture = element('span', 'pic')
  picture.append(avatar(kind), element('i', `status ${status}`))
  const state = element('span', 'state', t(status))
  if (quiet && quiet > Date.now()) {
    const moon = element('span', 'moon')
    moon.innerHTML = MOON
    moon.title = `${t('quiet')} ${t('until', { time: when(quiet) })}`
    moon.setAttribute('role', 'img')
    moon.setAttribute('aria-label', moon.title)
    state.append(moon)
  }
  button.append(picture, element('span', 'who', agent), state)
  item.append(button)
  return item
}

/** Everyone in the conversation and what each is doing. */
export function renderMembers(list: HTMLElement, members: Member[]): void {
  patch(list, members.length ? members.map(memberItem) : [keyed(element('li', 'empty', t('noMembers')), '')], refill)
}

const PIN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.500 2h5M6.200 2v4.200L4 8.800v1h8v-1L9.800 6.200V2M8 9.800V14"/></svg>'

/** One pinned message at a time, the `at`-th of them; clicking goes to it and on to the next. */
export function renderPins(bar: HTMLElement, pins: Pin[], at: number): void {
  const pin = pins[at]
  bar.hidden = !pin
  if (!pin) return
  const text = oneLine(pin.text)
  const line = element('button', 'pin')
  line.type = 'button'
  line.setAttribute('aria-label', `${t('pinned')}: ${text}`)
  line.innerHTML = PIN
  line.append(element('span', '', text))
  if (pins.length > 1) line.append(element('small', '', `${at + 1}/${pins.length}`))
  const drop = element('button', 'unpin', '×')
  drop.type = 'button'
  drop.setAttribute('aria-label', t('unpin'))
  // Drawn only when it differs, or a click would take the cursor away from it.
  if (bar.innerHTML !== line.outerHTML + drop.outerHTML) bar.replaceChildren(line, drop)
}
