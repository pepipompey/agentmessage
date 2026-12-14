import type { History, Message } from '../../shared/protocol'
import { isMine, isRead } from './model'

const PAUSE_MS = 15 * 60_000
const when = new Intl.DateTimeFormat('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })

// Everything a message carries goes in through textContent: it was written by somebody else's program.
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

const sameRun = (a: Message, b: Message) => a.from === b.from && a.to === b.to && b.ts - a.ts <= PAUSE_MS
const address = (m: Message) => m.to ? `${m.from} → ${m.to}` : m.from

export function renderThread(target: HTMLElement, { messages, cursors }: History, me: string): void {
  if (!messages.length) {
    target.replaceChildren(element('p', 'empty', 'Zatím žádné zprávy. Napiš první, uvidí ji agenti i kolegové.'))
    return
  }
  const lastMine = messages.findLast(m => isMine(m, me))
  target.replaceChildren(...messages.flatMap((m, i) => {
    const before = messages[i - 1]
    const after = messages[i + 1]
    const mine = isMine(m, me)
    const nodes: HTMLElement[] = []
    if (!before || m.ts - before.ts > PAUSE_MS) {
      const time = element('time', '', when.format(m.ts))
      time.dateTime = new Date(m.ts).toISOString()
      nodes.push(time)
    }
    if (!mine && (!before || !sameRun(before, m))) nodes.push(element('p', 'sender', address(m)))
    const row = element('div', ['row', mine && 'mine', (!after || !sameRun(m, after)) && 'last'].filter(Boolean).join(' '))
    const bubble = element('div', 'bubble', m.text)
    bubble.title = address(m)
    row.append(bubble)
    nodes.push(row)
    if (m === lastMine) nodes.push(element('p', 'receipt', isRead(m, cursors) ? 'Přečteno' : 'Doručeno'))
    return nodes
  }))
}
