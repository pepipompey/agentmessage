// The open conversation: what is loaded of it, where it is scrolled to, and how far it has been read.
import type { History, Message, Older, ServerFrame } from '../../shared/protocol'
import { api } from './api'
import { t } from './i18n'
import type { Waiting } from './outbox'
import { renderMembers, renderPins } from './render'
import { scroller } from './scroll'
import { renderThread, settle, showNotice } from './thread'
import { typists } from './typing'
import { markSeen, news, seenIn } from './unread'

const FLASH_MS = 1600

type Options = {
  me: () => string
  /** My messages that the server does not have yet. */
  waiting: (room: string) => Waiting[]
  /** The server sent these messages of the conversation, which are about to be drawn. */
  loaded: (messages: Message[]) => void
  /** After every drawing. */
  drawn: () => void
  /** It was read further than before. */
  read: () => void
  complain: (text: string) => void
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const visible = () => document.visibilityState === 'visible'
const pathOf = (room: string) => `/api/messages?room=${encodeURIComponent(room)}`
const merge = (messages: Message[], more: Message[]) =>
  [...new Map([...messages, ...more].map(m => [m.seq, m])).values()].sort((a, b) => a.seq - b.seq)

export function createConversation({ me, waiting, loaded, drawn, read, complain }: Options) {
  const thread = $('thread')
  let room = ''
  let turns = 0 // counts the turns to a conversation, so that an answer that comes late is known even in the same one
  let open: History | null = null
  let arrived: Message[] = [] // messages that came in while the history was still loading
  let line = 0 // the last message that was read when the line of new ones was drawn after it
  let pinAt = 0
  let older: Promise<boolean> | null = null
  const typing = typists(() => render())
  const scroll = scroller(thread, () => {
    markRead()
    if (thread.scrollTop < 160) void loadOlder()
  })

  /** Only what somebody has in front of them is being read: the page in view and in use, and the conversation at its end. */
  const reading = () => visible() && document.hasFocus() && scroll.atEnd

  function markRead() {
    const last = open?.messages.at(-1)
    if (last && reading() && markSeen(room, last.seq)) read()
    const count = open ? news(open.messages, seenIn(room), me()).length : 0
    const down = $('down')
    down.hidden = !open || scroll.atEnd
    down.querySelector('b')!.textContent = count ? String(count) : ''
    down.setAttribute('aria-label', count ? t('toEndNew', { count }) : t('toEnd'))
  }

  /** Before messages of others are added: if everything was read until now and nobody is reading, the line goes after the last one. */
  function drawLine() {
    const last = open?.messages.at(-1)?.seq
    if (last && !reading() && !news(open!.messages, seenIn(room), me()).length) line = last
  }

  function showPins() {
    // The latest first.
    const pins = [...open?.pins ?? []].sort((a, b) => b.at - a.at)
    if (pinAt >= pins.length) pinAt = 0
    renderPins($('pins'), pins, pinAt)
    $('pins').parentElement!.classList.toggle('has-pins', pins.length > 0)
    return pins
  }

  /** `opening` puts it where reading starts; otherwise it stays, or goes along with its end. */
  function render(opening = false) {
    $('app').classList.toggle('in-conversation', !!room)
    $('room-name').textContent = room || 'agentmessage'
    $('composer').hidden = !room
    // A conversation just named does not exist until its first message.
    $('delete').hidden = !open?.messages.length
    $('paused').hidden = !open?.paused
    showPins()
    if (!open) {
      showNotice(thread, t(room ? 'loading' : 'pick'))
      $('members').replaceChildren()
      return markRead()
    }
    renderMembers($('members'), open.members)
    const smooth = !opening && !!thread.dataset.live && visible() && !calm.matches
    const following = opening || scroll.atEnd
    renderThread(thread, open, me(), [...typing.now], { waiting: waiting(room), line })
    drawn()
    // A page nobody sees stops at the line, so that nothing scrolls away unread. Past a line it was read beyond, it goes on.
    const start = opening || (!visible() && line >= seenIn(room)) ? thread.querySelector<HTMLElement>(':scope > .new') : null
    if (following && start) scroll.toNode(start, 'start')
    else if (following) scroll.toEnd(smooth)
    markRead()
  }

  /** Turns to a conversation that is still to be loaded. */
  function turnTo(next: string) {
    turns++
    room = next
    open = null
    arrived = []
    line = pinAt = 0
    typing.set(new Set())
    render()
  }

  async function show(next: string) {
    turnTo(next)
    if (!room) return
    const mine = turns
    const history = await api<History>(pathOf(room))
    if (mine !== turns) return
    loaded(history.messages)
    open = { ...history, reactions: history.reactions ?? [], messages: merge(history.messages, arrived) }
    line = seenIn(room)
    render(true)
  }

  /** After a lost connection: brings in what was missed and drops what is gone, without taking the conversation away from whoever is reading it. */
  async function catchUp() {
    if (!open) return show(room)
    const mine = turns
    const last = open.messages.at(-1)?.seq ?? 0
    const history = await api<History>(pathOf(room))
    if (mine !== turns || !open) return
    const first = history.messages[0]?.seq ?? 0
    // So much was missed that there would be a hole in the middle.
    if (history.more && first > last) return show(room)
    loaded(history.messages)
    if (news(history.messages, last, me()).length) drawLine()
    // The server's word holds from its first message on, or for everything when there is nothing before it. What came meanwhile it may not have counted in.
    const before = history.more ? open.messages.filter(m => m.seq < first) : []
    open = {
      ...history,
      messages: merge([...before, ...open.messages.filter(m => m.seq > last)], history.messages),
      more: before.length ? open.more : history.more,
      reactions: [...before.length ? open.reactions.filter(r => r.seq < first) : [], ...history.reactions ?? []],
    }
    render()
  }

  /** Scrolling to the top brings in the page before the first message, without moving what is being read. False when nothing came. */
  const loadOlder = (): Promise<boolean> => older ??= fetchOlder().finally(() => { older = null })

  async function fetchOlder(): Promise<boolean> {
    const first = open?.messages[0]
    const mine = turns
    if (!open?.more || !first) return false
    try {
      const page = await api<Older>(`${pathOf(room)}&before=${first.seq}`)
      if (mine !== turns || !open) return false
      open = { ...open, messages: merge(page.messages, open.messages), reactions: [...(page.reactions ?? []), ...open.reactions], more: page.more }
      scroll.keep(() => render())
      return true
    } catch {
      // The next scroll tries again.
      return false
    }
  }

  /** Shows a message of this conversation, however old it is. */
  async function jump(seq: number) {
    const mine = turns
    const row = () => thread.querySelector<HTMLElement>(`:scope > [data-key="row:${seq}"]`)
    const isOlder = () => !!open?.more && (open.messages[0]?.seq ?? 0) > seq
    while (mine === turns && !row() && isOlder() && await loadOlder());
    if (mine !== turns) return
    const found = row()
    if (!found) return complain(t(isOlder() ? 'actionFailed' : 'gone'))
    complain('')
    // Sliding past hundreds of messages would take longer than the flash.
    const far = Math.abs(found.getBoundingClientRect().top) > 2 * thread.clientHeight
    scroll.toNode(found, 'middle', !far && !calm.matches)
    found.classList.add('flash')
    setTimeout(() => found.classList.remove('flash'), FLASH_MS)
  }

  $('down').addEventListener('click', () => { scroll.toEnd(!calm.matches); markRead() })
  window.addEventListener('focus', markRead)
  document.addEventListener('visibilitychange', markRead)
  thread.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest('button')
    if (button?.dataset.jump) void jump(Number(button.dataset.jump))
    // A block was folded or unfolded, so the end may have moved out of view.
    else if (button?.classList.contains('unfold')) { scroll.check(); markRead() }
  })
  // Once a movement is over its class goes, so that nothing can play it a second time.
  thread.addEventListener('animationend', event => {
    const target = event.target as HTMLElement
    target.closest('.enter, .changed')?.classList.remove('enter', 'changed')
    target.closest('.pop')?.classList.remove('pop')
  })
  $('pins').addEventListener('click', event => {
    const pin = showPins()[pinAt]
    if (!pin || !(event.target as HTMLElement).closest('.pin')) return
    pinAt++
    showPins()
    void jump(pin.seq)
  })

  return {
    get room() { return room },
    /** Null until it is loaded. */
    get open() { return open },
    /** The pinned message now shown under the header. */
    get pin() { return showPins()[pinAt] },
    turnTo, show, catchUp, jump,
    render: () => render(),
    /** Quiet ends without anybody saying so. */
    renderMembers(): void { if (open) renderMembers($('members'), open.members) },
    add(message: Message): void {
      if (!open) arrived.push(message)
      else {
        if (message.from !== me()) drawLine()
        open.messages = merge(open.messages, [message])
      }
      render()
    },
    /** The bubble of a message on its way becomes that of the stored one. */
    settle: (id: string, seq: number): void => settle(thread, id, seq),
    /** Whoever writes has read what there was, and wants to see what they wrote. */
    writing(): void {
      line = 0
      scroll.toEnd()
    },
    /** Brings a frame about this conversation into it. A message is added by `add`. */
    apply(frame: ServerFrame): void {
      if (!open) return
      // Worked out before the frame changes the conversation: it needs to know what had been read until now.
      typing.follow(frame, open)
      switch (frame.type) {
        case 'members': open.members = frame.members; break
        case 'paused': open.paused = frame.paused; break
        case 'questions': open.open = frame.open; break
        case 'pins': open.pins = frame.pins; break
        case 'presence': open.listening = frame.listening; break
        case 'read': open.cursors = [...open.cursors.filter(c => c.agent !== frame.cursor.agent), frame.cursor]; break
        case 'reaction':
          // One reaction for each sender on each message: the new one replaces the old, `null` takes it back.
          open.reactions = open.reactions.filter(r => !(r.seq === frame.seq && r.from === frame.from))
          if (frame.emoji) open.reactions.push({ id: 0, room, seq: frame.seq, from: frame.from, emoji: frame.emoji, ts: Date.now() })
          break
        // A newer server may tell more than this page knows.
        default: return
      }
      render()
    },
  }
}
