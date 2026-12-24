import type { Message, PostResult, RoomSummary, SearchResult, ServerFrame, WorkFile } from '../../shared/protocol'
import { act, messageActions, waitingActions } from './actions'
import { api, forgetToken, onRefused, setToken, token } from './api'
import { createCard } from './card'
import { createComposer } from './composer'
import { createConversation } from './conversation'
import { clearDrafts } from './drafts'
import { language, setLanguage, t } from './i18n'
import { messageMenu } from './menu'
import { createNewRoom } from './newroom'
import { createOutbox } from './outbox'
import { createPopover } from './popover'
import { createQuiet } from './quiet'
import { createSidebar } from './sidebar'
import { createSocket } from './socket'
import { createTrash } from './trash'
import { createUpdater } from './update'

const SEND_LIMIT_MS = 20_000
// Waiting gets longer and quiet ends without the server saying so.
const REDRAW_MS = 30_000

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const app = $('app'), login = $<HTMLFormElement>('login'), thread = $('thread')

let me = ''
let rooms: RoomSummary[] = []
type Aim = { room: string; seq: number; reply: boolean }
let aim: Aim | null = null // a message to go to once its conversation is loaded

const roomInAddress = () => decodeURIComponent(location.hash.slice(1))
const complain = (text: string) => { $('send-error').textContent = text }
const note = (text: string) => { $('status').textContent = text }

const conversation = createConversation({
  me: () => me,
  waiting: room => outbox.list(room),
  loaded(messages) {
    for (const message of messages) settle(message, outbox.claimLoaded(message))
  },
  drawn: () => composer.refresh(),
  read: () => sidebar.draw(),
  complain,
})
const outbox = createOutbox({
  me: () => me,
  newest: () => Math.max(0, ...rooms.map(r => r.lastSeq)),
  post: body => api<PostResult>('/api/messages', body, SEND_LIMIT_MS),
  changed: room => { if (room === conversation.room) conversation.render() },
  delivered({ id, room, text, to, replyTo }, seq) {
    const message: Message = { seq, room, from: me, kind: 'human', to: to ?? null, text, ts: Date.now(), ...(replyTo && { replyTo }) }
    settle(message, id)
    receive(message)
  },
})
const composer = createComposer($<HTMLFormElement>('composer'), {
  send(draft) {
    conversation.writing()
    outbox.send({ room: conversation.room, ...draft })
  },
  complain,
  quote: seq => conversation.open?.messages.find(m => m.seq === seq),
  jump: seq => void conversation.jump(seq),
})
const menu = messageMenu(thread, key => {
  const waiting = outbox.list(conversation.room).find(w => key === `row:w-${w.id}`)
  if (waiting) return waitingActions(waiting, complain, outbox.retry, outbox.discard)
  const { open } = conversation
  const message = open?.messages.find(m => key === `row:${m.seq}`)
  return open && message && messageActions(message, open, me, complain, composer.reply)
})
const socket = createSocket({
  received: apply,
  lost: () => note(t('connectionLost')),
  refused: () => showLogin(t('tokenInvalid')),
})
const popover = createPopover()
const card = createCard(popover, {
  me: () => me,
  member: agent => conversation.open?.members.find(m => m.agent === agent),
  work: async () => (await api<{ files: WorkFile[] }>(`/api/work?room=${encodeURIComponent(conversation.room)}`)).files,
  write: composer.writeTo,
})
const quiet = createQuiet($('quiet'), popover, until => api('/api/quiet', { until }), note)
const trash = createTrash({ me: () => me, room: () => conversation.room, gone: forget, open: goTo, complain, note })
const sidebar = createSidebar({
  me: () => me,
  rooms: () => rooms,
  current: () => conversation.room,
  ask: q => api<SearchResult>('/api/search', { q }),
  goTo,
})
const newRoom = createNewRoom(room => {
  if (room === conversation.room) return composer.focus()
  // The message field is shown only once the page has turned to the conversation, which the listener below does first.
  window.addEventListener('hashchange', composer.focus, { once: true })
  location.hash = encodeURIComponent(room)
})
const updater = createUpdater(() => composer.writing || outbox.sending || newRoom.shown)

function showLogin(error = '') {
  forgetToken()
  socket.stop()
  menu.close()
  popover.close()
  // Whoever signs in next starts with a page that knows nothing.
  rooms = []
  aim = null
  trash.clear()
  quiet.set(null)
  $('quiet').hidden = true
  sidebar.clear()
  app.hidden = true
  login.hidden = false
  $('login-error').textContent = error
}
onRefused(() => showLogin(t('tokenInvalid')))

async function openRoom() {
  $('confirm').hidden = true
  complain('')
  await conversation.show(roomInAddress())
  if (!aim || !conversation.open || aim.room !== conversation.room) return
  land(aim)
}

function land({ seq, reply }: Aim) {
  aim = null
  if (reply) composer.reply(seq)
  void conversation.jump(seq)
}

/** Opens a conversation, at one of its messages if `seq` is given, and ready to answer it if `reply` is set. */
function goTo(room: string, seq?: number, reply = false) {
  aim = seq ? { room, seq, reply } : null
  if (room !== conversation.room) location.hash = encodeURIComponent(room)
  else if (aim && conversation.open) land(aim)
}

/** A conversation that is gone: from the list, and from the screen if it was the open one. */
function forget(room: string) {
  rooms = rooms.filter(r => r.room !== room)
  sidebar.draw()
  if (room === conversation.room) location.hash = ''
}

async function loadRooms() {
  rooms = await api<RoomSummary[]>('/api/rooms')
  sidebar.draw()
}

async function refresh() {
  await loadRooms()
  await (conversation.open ? conversation.catchUp() : openRoom())
}

/** What can be restored. A server that knows about that also knows about quiet. */
async function loadTrash() {
  await trash.load()
  $('quiet').hidden = !trash.known
}
const loadFailed = () => note(t('loadFailed'))

/** The bubble of my message on its way, if it has one, becomes that of the stored one. */
function settle({ room, seq }: Message, id: string | undefined) {
  if (id && room === conversation.room) conversation.settle(id, seq)
}

/** A message the server has: one it announced, or mine that it has just taken. */
function receive(message: Message) {
  const here = message.room === conversation.room
  const summary = rooms.find(r => r.room === message.room)
  const latest = { lastSeq: message.seq, lastTs: message.ts, lastText: message.text }
  // The open conversation may know its agents already, from before anybody wrote.
  if (!summary) rooms.push({ room: message.room, paused: false, members: here && conversation.open ? conversation.open.members : [], ...latest })
  else if (message.seq >= summary.lastSeq) Object.assign(summary, latest)
  if (here) conversation.add(message)
  sidebar.draw()
}

function apply(frame: ServerFrame) {
  if (frame.type === 'ready') {
    me = frame.person
    note('')
    quiet.set(frame.quiet)
    sidebar.connected()
    refresh().catch(loadFailed)
    void loadTrash()
    void updater.check()
    return
  }
  // The only one that is not about a conversation.
  if (frame.type === 'quiet') {
    if (frame.person === me) quiet.set(frame.until)
    return
  }
  const room = frame.type === 'message' ? frame.message.room : frame.room
  if (room === conversation.room) {
    conversation.apply(frame)
    card.update()
  }
  if (frame.type === 'message') {
    settle(frame.message, outbox.claim(frame.message, frame.id))
    return receive(frame.message)
  }
  if (frame.type === 'deleted') {
    void trash.load()
    return forget(room)
  }
  if (frame.type === 'restored') {
    void trash.load()
    // Loaded anew: what came back may belong between the messages already shown.
    Promise.all([loadRooms(), room === conversation.room && openRoom()]).catch(loadFailed)
    return
  }
  const summary = rooms.find(r => r.room === room)
  if (!summary) return
  if (frame.type === 'members') summary.members = frame.members
  else if (frame.type === 'paused') summary.paused = frame.paused
  else if (frame.type === 'questions') summary.open = frame.open
  else return
  sidebar.draw()
}

function start() {
  if (!token()) return showLogin()
  login.hidden = true
  app.hidden = false
  // Loaded once the server says who this is: what is mine is drawn differently.
  conversation.turnTo(roomInAddress())
  socket.connect()
}

login.addEventListener('submit', event => {
  event.preventDefault()
  const input = $<HTMLInputElement>('token')
  setToken(input.value.trim())
  input.value = ''
  start()
})
thread.addEventListener('click', event => {
  const id = (event.target as HTMLElement).closest('button')?.dataset.retry
  if (id) outbox.retry(id)
})
$('members').addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest('button')
  if (button?.dataset.agent) card.toggle(button, button.dataset.agent)
})
$('pins').addEventListener('click', event => {
  const { pin, room } = conversation
  if (pin && (event.target as HTMLElement).closest('.unpin')) void act(complain, '/api/pin', { room, seq: pin.seq, remove: true })
})

$('resume').addEventListener('click', () => api('/api/continue', { room: conversation.room }))
$('logout').addEventListener('click', () => {
  // Whoever signs in here next has no business with what this person was writing.
  clearDrafts()
  outbox.clear()
  composer.open(roomInAddress())
  showLogin()
})
$('back').addEventListener('click', () => { location.hash = '' })
window.addEventListener('hashchange', () => {
  menu.close()
  popover.close()
  if (aim?.room !== roomInAddress()) aim = null
  composer.open(roomInAddress())
  if (app.hidden) return
  void openRoom().catch(() => complain(t('loadFailed')))
  sidebar.draw()
})
$('language').addEventListener('click', () => {
  setLanguage(language() === 'cs' ? 'en' : 'cs', true)
  // Everything on the page was drawn in the old language.
  location.reload()
})
$('language').textContent = language() === 'cs' ? 'EN' : 'CS'
// Marks the page with its language and fills in the texts that index.html leaves empty.
setLanguage(language())
composer.open(roomInAddress())
setInterval(() => {
  if (app.hidden) return
  sidebar.draw()
  quiet.draw()
  trash.draw()
  conversation.renderMembers()
  card.update()
}, REDRAW_MS)

start()
