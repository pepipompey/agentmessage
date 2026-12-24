// The moon at the bottom of the sidebar: until when messages are not to wake my agents.
import { element } from './dom'
import { t, type Key } from './i18n'
import type { Popover } from './popover'
import { when } from './time'

const HOUR = 3_600_000

/** Eight o'clock after the night that is coming, or that is still going on. */
export function morning(now: number): number {
  const day = new Date(now)
  if (day.getHours() >= 5) day.setDate(day.getDate() + 1)
  return day.setHours(8, 0, 0, 0)
}

export function createQuiet(button: HTMLElement, popover: Popover, post: (until: number | null) => Promise<unknown>, complain: (text: string) => void) {
  let until = 0
  const lasts = () => until > Date.now()

  function draw() {
    button.classList.toggle('on', lasts())
    const time = lasts() ? t('until', { time: when(until) }) : ''
    button.querySelector('span')!.textContent = time
    button.setAttribute('aria-label', `${t('quiet')} ${time}`.trim())
  }
  function set(next: number | null | undefined) {
    until = next ?? 0
    draw()
  }

  button.addEventListener('click', () => popover.toggle(button, () => {
    const now = Date.now()
    const choices: [Key, number | null][] = [['quietHour', now + HOUR], ['quietMorning', morning(now)], ...lasts() ? [['quietOff', null] as [Key, null]] : []]
    const panel = element('div', 'quiet-menu')
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-label', t('quiet'))
    panel.append(element('p', '', t('quietNote')), ...choices.map(([label, value]) => {
      const choice = element('button', '', t(label))
      choice.type = 'button'
      choice.addEventListener('click', () => {
        popover.close()
        post(value).then(() => { complain(''); set(value) }, () => complain(t('actionFailed')))
      })
      return choice
    }))
    return panel
  }))

  return { set, draw }
}
