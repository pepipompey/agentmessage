// Deleting a conversation and getting it back: the question before, the offer to undo right after, and the list of what can still be restored.
import { TRASH_DAYS, type Trash } from '../../shared/protocol'
import { api, type ApiError } from './api'
import { element, keyed, patch } from './dom'
import { t } from './i18n'
import { span } from './time'

const TRASH_MS = TRASH_DAYS * 86_400_000, UNDO_MS = 12_000

type Options = {
  me: () => string
  /** The open conversation. */
  room: () => string
  /** It was deleted. */
  gone: (room: string) => void
  open: (room: string) => void
  /** What went wrong, said in the conversation and in the sidebar. */
  complain: (text: string) => void
  note: (text: string) => void
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export function createTrash({ me, room, gone, open, complain, note }: Options) {
  const box = $('trash'), undo = $('undo'), bar = $('confirm')
  let entries: Trash[] | null = null // null: this server deletes for good, or has not said yet
  let asking = '' // the one about to be deleted forever
  let last: Trash | undefined
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function item({ id, room: name, by, at }: Trash): HTMLElement {
    const node = keyed(element('li'), id)
    const button = (label: string, run: string, className = '') => {
      const made = element('button', className, label)
      made.type = 'button'
      made.dataset.run = run
      return made
    }
    if (id === asking) node.append(element('span', '', t('foreverAsk', { room: name })), button(t('deleteNo'), 'keep'), button(t('forever'), 'erase', 'danger'))
    else node.append(element('strong', '', name), element('small', '', t('deletedBy', { by, time: span(at + TRASH_MS - Date.now()) })), button(t('restore'), 'restore'), button(t('forever'), 'ask'))
    return node
  }

  function draw() {
    const list = (entries ?? []).filter(entry => entry.at + TRASH_MS > Date.now())
    box.hidden = !list.length
    box.querySelector('summary')!.textContent = `${t('trash')} (${list.length})`
    patch(box.querySelector('ul')!, list.map(item), (kept, fresh) => { if (kept.innerHTML !== fresh.innerHTML) kept.replaceChildren(...fresh.childNodes) })
  }

  /** Asks the server for the list again and returns what it said. */
  async function load(): Promise<Trash[]> {
    const mine = ++asked
    const next = await api<Trash[]>('/api/trash').catch(({ status }: ApiError) => status === 404 ? null : entries)
    if (mine === asked) {
      entries = next
      draw()
    }
    return next ?? []
  }

  function offerUndo(entry?: Trash) {
    last = entry
    clearTimeout(timer)
    undo.hidden = !entry
    if (!entry) return
    undo.querySelector('span')!.textContent = t('deleted', { room: entry.room })
    timer = setTimeout(offerUndo, UNDO_MS)
  }

  /** The list is loaded again even when it failed: what was offered may be gone already. */
  const run = (path: string, id: string) => api(path, { id }).then(() => note(''), () => note(t('actionFailed'))).then(load)

  $('delete').addEventListener('click', () => {
    $('confirm-text').textContent = t(entries ? 'deleteAsk' : 'deleteAskForever', { days: TRASH_DAYS })
    bar.hidden = !bar.hidden
  })
  $('confirm-no').addEventListener('click', () => { bar.hidden = true })
  $('confirm-yes').addEventListener('click', async () => {
    const name = room()
    bar.hidden = true
    try {
      await api('/api/delete', { room: name })
    } catch {
      return complain(t('deleteFailed'))
    }
    gone(name)
    // The answer does not say under which id it can be restored. The latest comes first.
    offerUndo((await load()).find(entry => entry.room === name && entry.by === me()))
  })
  undo.querySelector('button')!.addEventListener('click', () => {
    if (!last) return
    const { id, room: name } = last
    offerUndo()
    api('/api/restore', { id }).then(() => { note(''); open(name) }, () => note(t('actionFailed'))).then(load)
  })
  box.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest('button')
    const id = button?.closest('li')?.dataset.key
    if (!button || !id) return
    const what = button.dataset.run
    asking = what === 'ask' ? id : ''
    if (what === 'restore') void run('/api/restore', id)
    else if (what === 'erase') void run('/api/delete', id)
    draw()
    // The button that was clicked has just been replaced.
    if (what === 'ask' || what === 'keep') box.querySelector<HTMLElement>(`[data-key="${CSS.escape(id)}"] button`)?.focus()
  })

  return {
    /** Whether the server keeps what is deleted, which it does since protocol 2. */
    get known() { return !!entries },
    load, draw,
    clear(): void {
      asked++
      entries = null
      asking = ''
      bar.hidden = true
      offerUndo()
      draw()
    },
  }
}
