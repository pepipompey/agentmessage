// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import type { Member, WorkFile } from '../../shared/protocol'
import { createCard, openFiles } from '../src/card'
import { setLanguage } from '../src/i18n'
import { createPopover } from '../src/popover'

setLanguage('cs')
const MINUTE = 60_000
const file = (agent: string, path: string, more: Partial<WorkFile> = {}): WorkFile => ({ agent, path, repo: 'a'.repeat(16), state: 'open', at: 0, ...more })
const settled = () => new Promise(resolve => setTimeout(resolve))

const popover = createPopover()
let member: Member | undefined
let work: () => Promise<WorkFile[]>
const write = vi.fn()
const card = createCard(popover, { me: () => 'anna', member: () => member, work: () => work(), write })
const shown = () => document.querySelector<HTMLElement>('.card')
const facts = () => [...shown()!.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling!.textContent])

beforeEach(() => {
  popover.close()
  document.body.innerHTML = '<button id="who">petr/web</button>'
  write.mockClear()
  work = async () => []
})
const open = () => card.toggle(document.querySelector<HTMLElement>('#who')!, 'petr/web')

it('marks the files that my agent has open too, in the same repository', () => {
  const files = [
    file('petr/web', 'a.ts'), file('petr/web', 'b.ts'), file('petr/web', 'c.ts', { state: 'pushed', sha: 'abc' }), file('petr/web', 'd.ts', { repo: 'b'.repeat(16) }),
    file('anna/web', 'b.ts'), file('anna/web', 'd.ts'), file('anna/web', 'c.ts'), file('dan/x', 'a.ts'), file('annabela/x', 'a.ts'),
  ]
  expect(openFiles(files, 'petr/web', 'anna')).toEqual([{ path: 'b.ts', also: ['anna/web'] }, { path: 'a.ts', also: [] }, { path: 'd.ts', also: [] }])
  // On the card of my own agent it is the other way round.
  expect(openFiles(files, 'anna/web', 'anna')).toEqual([{ path: 'b.ts', also: ['petr/web'] }, { path: 'c.ts', also: [] }, { path: 'd.ts', also: [] }])
})

it('tells what the agent is doing, since when, on which branch and with which files', async () => {
  const now = Date.now()
  member = { agent: 'petr/web', kind: 'claude', status: 'working', since: now - 12 * MINUTE, seen: now - 3 * MINUTE, branch: 'feature/<b>', unpushed: 5, old: true }
  work = async () => [file('petr/web', 'src/<img>.ts'), file('petr/web', 'z.ts'), file('anna/web', 'z.ts')]
  open()
  // At once; the files follow.
  expect(facts()).toEqual([['Stav', 'pracuje, 12 min'], ['Naposledy tu', 'před chvílí'], ['Větev', 'feature/<b>']])
  await settled()
  expect(shown()!.querySelector('img, b')).toBeNull()
  expect(shown()!.querySelector('h3')!.textContent).toBe('Neodeslané soubory: 5')
  expect([...shown()!.querySelectorAll('li')].map(li => [li.textContent, li.classList.contains('shared')])).toEqual([
    ['z.tsrozdělaný má i anna/web', true], ['src/<img>.ts', false], ['a další: 3', false],
  ])
  expect(shown()!.querySelector('.old')!.textContent).toContain('claude plugin update agentmessage@agentmessage')
})

it('says only what it knows about an agent of an older server', async () => {
  member = { agent: 'petr/web', kind: 'codex', status: 'offline' }
  work = async () => { throw Object.assign(new Error(), { status: 404 }) }
  open()
  await settled()
  expect([facts(), shown()!.querySelector('h3, .old, .error')]).toEqual([[['Stav', 'offline']], null])
})

it('says when the files could not be loaded', async () => {
  member = { agent: 'petr/web', kind: 'claude', status: 'online' }
  work = async () => { throw new Error() }
  open()
  await settled()
  expect(shown()!.querySelector('.error')!.textContent).toBe('Soubory se nepodařilo načíst.')
})

it('shows quiet while it lasts, follows the agent, and lets me write to it', async () => {
  const now = Date.now()
  member = { agent: 'petr/web', kind: 'claude', status: 'online', quiet: now + 60 * MINUTE, seen: now - 26 * 60 * MINUTE }
  open()
  expect(facts().map(([name]) => name)).toEqual(['Stav', 'Naposledy tu', 'Nerušit'])
  expect(facts()[1][1]).toBe('před 1 d')
  const button = shown()!.querySelector('button')!
  expect([button.textContent, document.activeElement]).toEqual(['Napsat agentovi petr/web', button])
  member = { ...member, status: 'approval', quiet: now - 1 }
  card.update()
  expect(facts()).toEqual([['Stav', 'čeká na schválení'], ['Naposledy tu', 'před 1 d']])
  expect([shown()!.querySelector('button'), document.activeElement]).toEqual([button, button])
  button.click()
  expect([write.mock.calls, shown()]).toEqual([[['petr/web']], null])
})

it('closes when the agent is no longer there', () => {
  member = { agent: 'petr/web', kind: 'claude', status: 'online' }
  open()
  member = undefined
  card.update()
  expect(shown()).toBeNull()
})
