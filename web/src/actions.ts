// What the menu of a message offers.
import { MAX_PINS, type GitStamp, type History, type Message } from '../../shared/protocol'
import { api, type ApiError } from './api'
import { t } from './i18n'
import type { MenuOf } from './menu'
import type { Waiting } from './outbox'

type Complain = (text: string) => void

/** Asks the server for a change. What it does to the page comes back as a frame. */
export const act = (complain: Complain, path: string, body: object): Promise<void> => api<void>(path, body).then(() => complain(''), ({ code }: ApiError) =>
  complain(code === 'too_many_pins' ? t('tooManyPins', { count: MAX_PINS }) : t('actionFailed')))

const copy = (complain: Complain, text: string) =>
  ({ label: t('copy'), run: () => { navigator.clipboard.writeText(text).catch(() => complain(t('actionFailed'))) } })

/** Where the sender's repository stood. */
function gitLine({ branch, sha, pushed, unpushed }: GitStamp): string {
  return [branch, sha?.slice(0, 7), pushed === undefined ? '' : t(pushed ? 'gitPushed' : 'gitLocal'), unpushed && t('gitFiles', { count: unpushed })].filter(Boolean).join(' · ')
}

export function messageActions(message: Message, { reactions, pins, open }: History, me: string, complain: Complain, reply: (seq: number) => void): MenuOf {
  const { seq, room, text, git } = message
  const pinned = pins?.some(p => p.seq === seq)
  const send = (path: string, more: object = {}) => () => void act(complain, path, { room, seq, ...more })
  return {
    chosen: reactions.find(r => r.seq === seq && r.from === me)?.emoji,
    react: emoji => send('/api/react', emoji ? { emoji } : { remove: true })(),
    actions: [
      // A server from before protocol 2 sends no pins. It would also forget what a reply belongs to.
      ...pins ? [{ label: t('reply'), run: () => reply(seq) }] : [],
      copy(complain, text),
      ...pins ? [{ label: t(pinned ? 'unpin' : 'pin'), run: send('/api/pin', pinned ? { remove: true } : {}) }] : [],
      ...open?.some(q => q.seq === seq) ? [{ label: t('markAnswered'), run: send('/api/close') }] : [],
    ],
    footer: git && gitLine(git),
  }
}

/** A message the server does not have yet cannot be reacted to; one that failed can be sent again or given up. */
export function waitingActions({ id, text, failed }: Waiting, complain: Complain, retry: (id: string) => void, discard: (id: string) => void): MenuOf {
  return {
    actions: [copy(complain, text), ...failed ? [
      { label: t('tryAgain'), run: () => retry(id) },
      { label: t('discard'), danger: true, run: () => discard(id) },
    ] : []],
  }
}
