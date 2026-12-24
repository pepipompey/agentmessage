// The sidebar between its heading and its foot: what waits, the conversations, and what a search found in messages.
import type { Member, RoomSummary, SearchResult } from '../../shared/protocol'
import { t } from './i18n'
import { matches, oneLine, personOf } from './model'
import { renderRooms } from './render'
import { createSearch, renderFound } from './search'
import { listTime } from './time'
import { seen } from './unread'
import { renderWaiting, waitingFor } from './waiting'

type Options = {
  me: () => string
  rooms: () => RoomSummary[]
  /** The open conversation. */
  current: () => string
  ask: (query: string) => Promise<SearchResult>
  /** Opens a conversation at a message, ready to answer it when `reply` is set. */
  goTo: (room: string, seq: number, reply: boolean) => void
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export function createSidebar({ me, rooms, current, ask, goTo }: Options) {
  const field = $<HTMLInputElement>('search'), list = $('rooms')
  const search = createSearch(ask, draw)

  /** Three or more agents make a group; a pair is shown by the other one. */
  function facesOf(members: Member[]): Member[] {
    if (members.length >= 3) return members.slice(0, 3)
    const other = members.find(m => personOf(m.agent) !== me()) ?? members[0]
    return other ? [other] : []
  }

  function draw() {
    const read = seen()
    const all = rooms().sort((a, b) => b.lastSeq - a.lastSeq)
    const waits = waitingFor(all, me(), Date.now())
    // While somebody searches, only what they look for is shown.
    renderWaiting($('waiting'), field.value.trim() ? [] : waits)
    document.title = waits.length ? `(${waits.length}) agentmessage` : 'agentmessage'
    const { found, pending } = search
    renderFound($('found'), found)
    renderRooms(list, all.filter(r => matches(field.value, r.room, r.lastText)).map(r => ({
      room: r.room,
      preview: r.paused ? t('waitingForYou') : oneLine(r.lastText),
      time: listTime(r.lastTs),
      current: r.room === current(),
      unread: r.lastSeq > (read[r.room] ?? 0),
      faces: facesOf(r.members),
    })), !all.length ? undefined : found?.messages.length || pending ? '' : t('noMatch'))
  }

  field.addEventListener('input', () => {
    search.find(field.value)
    draw()
  })
  for (const id of ['waiting', 'found']) $(id).addEventListener('click', event => {
    const link = (event.target as HTMLElement).closest('a')
    // A new tab or window opens just the conversation.
    if (!link?.dataset.seq || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    goTo(decodeURIComponent(link.hash.slice(1)), Number(link.dataset.seq), !!link.dataset.reply)
  })

  return {
    draw,
    /** After a new connection: it may lead to a newer server, which can search. */
    connected: (): void => search.again(),
    clear(): void {
      field.value = ''
      search.find('')
      draw()
      // Nobody is signed in, so there is nothing to say about conversations either.
      list.replaceChildren()
    },
  }
}
