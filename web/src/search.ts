// Search over the text of messages. The server looks; the names of conversations are matched by the page itself.
import type { SearchResult } from '../../shared/protocol'
import { plain } from '../../shared/text'
import type { ApiError } from './api'
import { element, keyed, patch, refill } from './dom'
import { t } from './i18n'
import { listTime } from './time'

const PAUSE_MS = 250, SHORTEST = 2, LONGEST = 200
const BEFORE = 30, AFTER = 160

export type Found = SearchResult & { query: string; failed?: 'searchFailed' | 'searchBusy' }

/** The text around the first place that matches, cut into what is before it, itself and what is after. */
export function snippet(text: string, query: string): [string, string, string] {
  const line = text.replace(/`+/g, '').replace(/\s+/g, ' ').trim()
  // Without accents a text has other positions, so each character remembers where it came from.
  const from: number[] = []
  let flat = '', at = 0
  for (const char of line) {
    for (const part of plain(char)) { flat += part; for (let i = 0; i < part.length; i++) from.push(at) }
    at += char.length
  }
  const wanted = plain(query.trim())
  const start = wanted ? flat.indexOf(wanted) : -1
  if (start < 0) return [line.slice(0, BEFORE + AFTER), '', '']
  const first = from[start], end = from[start + wanted.length] ?? line.length
  const cut = first > BEFORE + 10 ? line.lastIndexOf(' ', first - BEFORE) + 1 || first - BEFORE : 0
  const near = Math.max(cut, first - BEFORE - 10)
  return [(near ? '…' : '') + line.slice(near, first), line.slice(first, end), line.slice(end, end + AFTER)]
}

/** `changed` is called whenever there is something else to show than before, not for what `find` changes at once. */
export function createSearch(ask: (query: string) => Promise<SearchResult>, changed: () => void) {
  let wanted = ''
  let found: Found | null = null
  let pending = false
  let able = true // an older server does not search
  let timer: ReturnType<typeof setTimeout> | undefined

  async function look(query: string) {
    let result: Found | null
    try {
      result = { ...await ask(query), query }
    } catch (error) {
      const { status } = error as ApiError
      able = status !== 404
      result = able ? { query, messages: [], more: false, failed: status === 429 ? 'searchBusy' : 'searchFailed' } : null
    }
    if (query !== wanted) return
    found = result
    pending = false
    changed()
  }

  return {
    get found() { return found },
    /** Whether an answer is still to come. What was found before stays until then. */
    get pending() { return pending },
    find(text: string): void {
      const query = text.trim()
      if (query === wanted) return
      wanted = query
      clearTimeout(timer)
      pending = able && query.length >= SHORTEST && query.length <= LONGEST
      if (pending) timer = setTimeout(() => void look(query), PAUSE_MS)
      else found = null
    },
    /** The next search may go to another server than the last one. */
    again(): void { able = true },
  }
}

export function renderFound(box: HTMLElement, found: Found | null): void {
  const { query = '', messages = [], more, failed } = found ?? {}
  box.hidden = !messages.length && !failed
  box.querySelector('p')!.textContent = failed ? t(failed) : more ? t('searchMore') : ''
  patch(box.querySelector('ul')!, messages.map(m => {
    const link = element('a', 'entry')
    link.href = `#${encodeURIComponent(m.room)}`
    link.dataset.seq = String(m.seq)
    const [before, hit, after] = snippet(m.text, query)
    const preview = element('span', 'preview', `${m.from}: ${before}`)
    preview.append(element('mark', '', hit), after)
    link.append(element('strong', '', m.room), element('time', '', listTime(m.ts)), preview)
    const item = keyed(element('li'), String(m.seq))
    item.append(link)
    return item
  }), refill)
}
