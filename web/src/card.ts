// The card of an agent: what it is doing and which files it has not pushed yet.
import type { Member, WorkFile } from '../../shared/protocol'
import type { ApiError } from './api'
import { element } from './dom'
import { t } from './i18n'
import { personOf } from './model'
import type { Popover } from './popover'
import { span, when } from './time'

const UPDATE = 'claude plugin marketplace update agentmessage && claude plugin update agentmessage@agentmessage'
// The server rounds to five minutes and says it again only when something happens.
const LATELY_MS = 10 * 60_000

type OpenFile = { path: string; also: string[] }

/** What an agent has not pushed yet, first what somebody on the other side has open too: my agents for one of others, theirs for mine. */
export function openFiles(files: WorkFile[], agent: string, me: string): OpenFile[] {
  const open = files.filter(f => f.state === 'open')
  const mine = (f: WorkFile) => personOf(f.agent) === me
  return open.filter(f => f.agent === agent)
    .map(f => ({ path: f.path, also: open.filter(o => o.path === f.path && o.repo === f.repo && mine(o) !== mine(f)).map(o => o.agent) }))
    .sort((a, b) => Number(!a.also.length) - Number(!b.also.length) || a.path.localeCompare(b.path))
}

function facts({ status, since, seen, quiet, branch }: Member, now: number): HTMLElement[] {
  const list: [string, string | undefined | false][] = [
    [t('cardStatus'), since ? `${t(status)}, ${span(now - since)}` : t(status)],
    [t('cardSeen'), !!seen && (now - seen < LATELY_MS ? t('lately') : t('ago', { time: span(now - seen) }))],
    [t('quiet'), !!quiet && quiet > now && t('until', { time: when(quiet, now) })],
    [t('cardBranch'), branch],
  ]
  return list.flatMap(([name, value]) => value ? [element('dt', '', name), element('dd', '', value)] : [])
}

function fileList(files: OpenFile[], { unpushed = 0 }: Member): HTMLElement[] {
  // The report of an agent with very many files names only some of them.
  const count = Math.max(files.length, unpushed)
  if (!count) return []
  const list = element('ul')
  list.append(...files.map(({ path, also }) => {
    const item = element('li', also.length ? 'shared' : '', path)
    if (also.length) item.append(element('small', '', t('alsoOpen', { agents: also.join(', ') })))
    return item
  }))
  if (count > files.length) list.append(element('li', 'more', t('moreFiles', { count: count - files.length })))
  return [element('h3', '', t('cardFiles', { count })), list]
}

type Options = {
  me: () => string
  /** An agent of the open conversation as it is now. */
  member: (agent: string) => Member | undefined
  work: () => Promise<WorkFile[]>
  write: (agent: string) => void
}

export function createCard(popover: Popover, { me, member, work, write }: Options) {
  let shown: { agent: string; card: HTMLElement; files?: WorkFile[] | 'failed' } | null = null

  function update() {
    if (!shown?.card.isConnected) return
    const { agent, card, files } = shown
    const now = member(agent)
    if (!now) return popover.close()
    card.querySelector('dl')!.replaceChildren(...facts(now, Date.now()))
    const box = card.querySelector<HTMLElement>('.files')!
    // Somebody may be scrolling through it.
    const { scrollTop } = box
    box.replaceChildren(...files === 'failed' ? [element('p', 'error', t('filesFailed'))] : files ? fileList(openFiles(files, agent, me()), now) : [])
    box.scrollTop = scrollTop
    popover.check()
  }

  function draw(agent: string, now: Member): HTMLElement {
    const card = element('div', 'card')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', agent)
    card.append(element('strong', '', agent), element('dl'))
    if (now.old) {
      const hint = element('p', 'old', t('oldPlugin'))
      // The other agents are updated in other ways.
      if (now.kind === 'claude') hint.append(' ', t('oldPluginHow'), ' ', element('code', '', UPDATE))
      card.append(hint)
    }
    const button = element('button', '', t('writeTo', { agent }))
    button.type = 'button'
    button.addEventListener('click', () => { popover.close(); write(agent) })
    card.append(element('div', 'files'), button)
    return card
  }

  return {
    update,
    toggle(anchor: HTMLElement, agent: string): void {
      const now = member(agent)
      if (!now) return
      popover.toggle(anchor, () => {
        const mine = shown = { agent, card: draw(agent, now) } as NonNullable<typeof shown>
        work().then(files => { mine.files = files }, ({ status }: ApiError) => { if (status !== 404) mine.files = 'failed' })
          .then(update)
        return mine.card
      })
      update()
    },
  }
}
