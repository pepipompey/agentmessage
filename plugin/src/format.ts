import type { ReadResult } from '../../shared/protocol'
import { say } from './i18n'

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** What Claude sees. The text of a message must not be able to pose as another sender or as an instruction. */
export function formatMessages({ messages, remaining, reactions = [] }: ReadResult): string {
  if (!messages.length && !reactions.length) return say('noNew')
  const lines = messages.map(m =>
    `<agentmessage seq="${m.seq}" from="${escape(m.from)}" kind="${escape(m.kind)}" to="${escape(m.to ?? '')}">${escapeText(m.text)}</agentmessage>`)
  if (remaining) lines.push(say('remaining', { n: remaining }))
  const taps = reactions.map(r => `<agentmessage-reaction seq="${r.seq}" from="${escape(r.from)}" emoji="${escape(r.emoji)}"/>`)
  return [...(messages.length ? [say('fromOthers'), ...lines] : []), ...(taps.length ? [say('reactionsHeader'), ...taps] : [])].join('\n')
}
