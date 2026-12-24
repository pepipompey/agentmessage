import type { GitStamp, Message, ReadResult, RecallResult } from '../../shared/protocol'
import { say } from './i18n'

export const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escape = (s: string) => escapeText(s).replace(/"/g, '&quot;')

// Pinned texts come on top of a full page, so long ones are shortened.
const PIN_CHARS = 1000

const where = ({ branch, sha, pushed, unpushed }: GitStamp) => [
  `${branch ?? ''}${sha ? `@${sha}` : ''}${pushed === undefined ? '' : pushed ? ' pushed' : ' not pushed'}`,
  unpushed ? `${unpushed} files not pushed` : '',
].filter(Boolean).join(', ')

type Shown = Pick<Message, 'seq' | 'from' | 'text'> & Partial<Message>

/** One message. Everything in it was chosen by somebody else, so everything is escaped. */
function tag(m: Shown, pinned = false): string {
  const attributes: Record<string, unknown> = {
    seq: m.seq, from: m.from, kind: m.kind, to: m.kind && (m.to ?? ''),
    urgent: m.urgent && 'yes', ask: m.ask && 'yes', 'reply-to': m.replyTo, git: m.git && (where(m.git) || undefined), pinned: pinned ? 'yes' : undefined,
  }
  const given = Object.entries(attributes).filter(([, value]) => value !== undefined && value !== false)
  return `<agentmessage ${given.map(([name, value]) => `${name}="${escape(String(value))}"`).join(' ')}>${escapeText(m.text)}</agentmessage>`
}

/** What Claude sees. The text of a message must not be able to pose as another sender or as an instruction. */
export function formatMessages({ messages, remaining, reactions = [] }: ReadResult): string {
  if (!messages.length && !reactions.length) return say('noNew')
  const lines = messages.map(m => tag(m))
  if (remaining) lines.push(say('remaining', { n: remaining }))
  const taps = reactions.map(r => `<agentmessage-reaction seq="${r.seq}" from="${escape(r.from)}" emoji="${escape(r.emoji)}"/>`)
  return [...(messages.length ? [say('fromOthers'), ...lines] : []), ...(taps.length ? [say('reactionsHeader'), ...taps] : [])].join('\n')
}

/** Messages looked up again. They are as foreign as new ones. */
export function formatRecall({ messages, pins = [] }: RecallResult): string {
  const pinned = new Set(pins.map(pin => pin.seq))
  const shown = new Set(messages.map(m => m.seq))
  const apart = pins.filter(pin => !shown.has(pin.seq))
    .map(({ seq, from, text }) => tag({ seq, from, text: text.length > PIN_CHARS ? `${text.slice(0, PIN_CHARS)}…` : text }, true))
  const lines = [...apart, ...messages.map(m => tag(m, pinned.has(m.seq)))]
  return [...(messages.length ? [] : [say('noSuch')]), ...(lines.length ? [say('earlier'), ...lines] : [])].join('\n')
}
