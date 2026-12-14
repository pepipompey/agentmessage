import { CLOSE_AUTH, type ClientFrame, type History, type Member, type Message, type RoomSummary, type ServerFrame } from '../../shared/protocol'
import { matches } from './model'
import { renderMembers, renderRooms, renderThread, showNotice } from './render'
import { typingAfter } from './typing'

const TOKEN_KEY = 'agentmessage.token'
const SEEN_KEY = 'agentmessage.seen'
const PING_MS = 30_000
const PONG_WAIT_MS = 10_000
const TYPING_LIMIT_MS = 180_000

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const app = $('app'), login = $<HTMLFormElement>('login'), thread = $('thread'), roomList = $('rooms')
const text = $<HTMLTextAreaElement>('text'), sendError = $('send-error'), search = $<HTMLInputElement>('search')

let me = ''
let rooms: RoomSummary[] = []
let current = decodeURIComponent(location.hash.slice(1))
let open: History | null = null
let arrived: Message[] = [] // messages that came in while the history was still loading
let typing = new Set<string>()
const typingEnds = new Map<string, ReturnType<typeof setTimeout>>()
let socket: WebSocket | null = null
let retry = 1000

const token = () => localStorage.getItem(TOKEN_KEY) ?? ''
const seen = (): Record<string, number> => JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}')
const markSeen = (room: string, seq: number) => localStorage.setItem(SEEN_KEY, JSON.stringify({ ...seen(), [room]: seq }))

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token()}` },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (response.status === 401) showLogin('Token neplatí. Zkontroluj ho a zkus to znovu.')
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
  return (response.status === 204 ? undefined : await response.json()) as T
}

function showLogin(error = '') {
  localStorage.removeItem(TOKEN_KEY)
  const old = socket
  socket = null
  old?.close()
  app.hidden = true
  login.hidden = false
  $('login-error').textContent = error
}

const clock = new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric' })
const shortTime = (ts: number) => (new Date(ts).toDateString() === new Date().toDateString() ? clock : day).format(ts)
const calm = matchMedia('(prefers-reduced-motion: reduce)')

/** Three or more agents make a group; a pair is shown by the other one. */
function facesOf(members: Member[]): Member[] {
  if (members.length >= 3) return members.slice(0, 3)
  const other = members.find(m => m.agent.split('/')[0] !== me) ?? members[0]
  return other ? [other] : []
}

function listRooms() {
  const read = seen()
  rooms.sort((a, b) => b.lastSeq - a.lastSeq)
  const found = rooms.filter(r => matches(search.value, r.room, r.lastText))
  renderRooms(roomList, found.map(r => ({
    room: r.room,
    preview: r.paused ? 'Čeká na vás' : r.lastText,
    time: shortTime(r.lastTs),
    current: r.room === current,
    unread: r.room !== current && r.lastSeq > (read[r.room] ?? 0),
    faces: facesOf(r.members),
  })), rooms.length ? 'Nic nenalezeno' : undefined)
}

function renderConversation() {
  app.classList.toggle('in-conversation', !!current)
  $('room-name').textContent = current || 'agentmessage'
  $<HTMLFormElement>('composer').hidden = !current
  if (!current || !open) {
    showNotice(thread, current ? 'Načítám…' : 'Vyber konverzaci.')
    $('members').replaceChildren()
    $('paused').hidden = true
    return
  }
  renderMembers($('members'), open.members)
  $('paused').hidden = !open.paused
  // Wide enough to still count as "at the bottom" while the previous scroll is on its way there.
  const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 160
  const behavior = thread.dataset.live && !calm.matches ? 'smooth' : 'auto'
  renderThread(thread, open, me, [...typing])
  if (atBottom) thread.scrollTo({ top: thread.scrollHeight, behavior })
  const last = open.messages.at(-1)
  if (last) markSeen(current, last.seq)
}

const merge = (messages: Message[], more: Message[]) =>
  [...new Map([...messages, ...more].map(m => [m.seq, m])).values()].sort((a, b) => a.seq - b.seq)

async function loadRoom() {
  const room = current
  open = null
  arrived = []
  setTyping(new Set())
  renderConversation()
  if (!room) return
  const history = await api<History>(`/api/messages?room=${encodeURIComponent(room)}`)
  if (room !== current) return
  open = { ...history, messages: merge(history.messages, arrived) }
  thread.scrollTop = 0
  renderConversation()
  thread.scrollTop = thread.scrollHeight
  listRooms()
}

async function refresh() {
  rooms = await api<RoomSummary[]>('/api/rooms')
  listRooms()
  await loadRoom()
}

/** Dots also go away on their own, in case the session ended in a way nobody reported. */
function setTyping(next: Set<string>) {
  for (const [agent, timer] of typingEnds) if (!next.has(agent)) { clearTimeout(timer); typingEnds.delete(agent) }
  for (const agent of next) {
    if (typingEnds.has(agent)) continue
    typingEnds.set(agent, setTimeout(() => {
      typing.delete(agent)
      typingEnds.delete(agent)
      renderConversation()
    }, TYPING_LIMIT_MS))
  }
  typing = next
}

function apply(frame: ServerFrame) {
  // Worked out before the frame changes the conversation: it needs to know what had been read until now.
  if (open && (frame.type === 'message' ? frame.message.room : frame.type === 'ready' ? '' : frame.room) === current) {
    setTyping(typingAfter(typing, frame, open))
  }
  if (frame.type === 'ready') {
    me = frame.person
    retry = 1000
    $('status').textContent = ''
    refresh().catch(() => { $('status').textContent = 'Nepodařilo se načíst konverzace.' })
  } else if (frame.type === 'message') {
    const { message } = frame
    const summary = rooms.find(r => r.room === message.room)
    const latest = { lastSeq: message.seq, lastTs: message.ts, lastText: message.text }
    if (summary) Object.assign(summary, latest)
    else rooms.push({ room: message.room, paused: false, members: [], ...latest })
    if (message.room === current) {
      if (open) open.messages = merge(open.messages, [message])
      else arrived.push(message)
      renderConversation()
    }
    listRooms()
  } else if (frame.type === 'members') {
    const summary = rooms.find(r => r.room === frame.room)
    if (summary) summary.members = frame.members
    if (frame.room === current && open) { open.members = frame.members; renderConversation() }
    listRooms()
  } else if (frame.type === 'paused') {
    const summary = rooms.find(r => r.room === frame.room)
    if (summary) summary.paused = frame.paused
    if (frame.room === current && open) { open.paused = frame.paused; renderConversation() }
    listRooms()
  } else if (frame.room === current && open) {
    if (frame.type === 'presence') open.listening = frame.listening
    else open.cursors = [...open.cursors.filter(c => c.agent !== frame.cursor.agent), frame.cursor]
    renderConversation()
  }
}

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`)
  socket = ws
  let pong: ReturnType<typeof setTimeout> | undefined
  let ended = false
  const end = (code?: number) => {
    if (ended) return
    ended = true
    clearInterval(ping)
    clearTimeout(pong)
    ws.close()
    if (socket !== ws) return
    if (code === CLOSE_AUTH) return showLogin('Token neplatí. Zkontroluj ho a zkus to znovu.')
    $('status').textContent = 'Spojení vypadlo, připojuji se…'
    setTimeout(() => { if (socket === ws) connect() }, retry)
    retry = Math.min(retry * 2, 30_000)
  }
  // A sleeping laptop leaves a socket that looks open and delivers nothing.
  const ping = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return
    ws.send('ping')
    pong ??= setTimeout(() => end(), PONG_WAIT_MS)
  }, PING_MS)
  ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'hello', token: token(), role: 'web' } satisfies ClientFrame)))
  ws.addEventListener('message', event => {
    if (ended) return
    if (event.data === 'pong') { clearTimeout(pong); pong = undefined; return }
    apply(JSON.parse(event.data))
  })
  ws.addEventListener('close', event => end(event.code))
}

function start() {
  if (!token()) return showLogin()
  login.hidden = true
  app.hidden = false
  renderConversation()
  connect()
}

login.addEventListener('submit', event => {
  event.preventDefault()
  const input = $<HTMLInputElement>('token')
  localStorage.setItem(TOKEN_KEY, input.value.trim())
  input.value = ''
  start()
})

$('composer').addEventListener('submit', async event => {
  event.preventDefault()
  const room = current, message = text.value.trim()
  if (!room || !message) return
  sendError.textContent = ''
  text.value = ''
  text.style.height = ''
  $('composer').classList.remove('has-text')
  try {
    await api('/api/messages', { room, text: message })
  } catch (error) {
    text.value = message
    $('composer').classList.add('has-text')
    const { status } = error as { status?: number }
    sendError.textContent = status === 413 ? 'Zpráva je delší než 8 kB.'
      : status === 429 ? 'Moc zpráv za sebou. Počkej minutu.'
      : 'Zprávu se nepodařilo odeslat. Zkus to znovu.'
  }
})

text.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    $<HTMLFormElement>('composer').requestSubmit()
  }
})
text.addEventListener('input', () => {
  text.style.height = ''
  text.style.height = `${text.scrollHeight}px`
  $('composer').classList.toggle('has-text', !!text.value.trim())
})
// Once a movement is over its class goes, so that nothing can play it a second time.
thread.addEventListener('animationend', event => {
  (event.target as HTMLElement).closest('.enter, .changed')?.classList.remove('enter', 'changed')
})

search.addEventListener('input', listRooms)
$('resume').addEventListener('click', () => api('/api/continue', { room: current }))
$('logout').addEventListener('click', () => showLogin())
$('back').addEventListener('click', () => { location.hash = '' })
window.addEventListener('hashchange', () => {
  current = decodeURIComponent(location.hash.slice(1))
  if (app.hidden) return
  listRooms()
  loadRoom()
})

start()
