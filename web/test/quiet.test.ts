// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setLanguage } from '../src/i18n'
import { createPopover } from '../src/popover'
import { createQuiet, morning } from '../src/quiet'

setLanguage('cs')
const NOW = new Date(2026, 11, 24, 22, 10).getTime(), HOUR = 3_600_000
const popover = createPopover()
const post = vi.fn(async (_until: number | null) => {}), complain = vi.fn()
let button: HTMLElement
const choices = () => [...document.querySelectorAll<HTMLButtonElement>('.quiet-menu button')]

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.clearAllMocks()
  popover.close()
  document.body.innerHTML = '<button id="quiet" hidden><svg></svg><span></span></button>'
  button = document.querySelector('#quiet')!
})
afterEach(() => { vi.useRealTimers() })
const make = () => createQuiet(button, popover, post, complain)

it('lasts until the coming morning', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime()
  expect([morning(at(24, 22)), morning(at(24, 9)), morning(at(25, 2)), morning(at(25, 6))]).toEqual([at(25, 8), at(25, 8), at(25, 8), at(26, 8)])
})

it('offers an hour or until morning, and to end it only while it lasts', async () => {
  const quiet = make()
  quiet.set(null)
  button.click()
  expect(choices().map(b => b.textContent)).toEqual(['Na hodinu', 'Do rána do 8:00'])
  expect(document.querySelector('.quiet-menu p')!.textContent).toBe('Zprávy zatím nebudou budit tvoje agenty v Claude Code a aplikace nebude posílat oznámení.')
  choices()[0].click()
  await vi.advanceTimersByTimeAsync(0)
  expect(post.mock.calls).toEqual([[NOW + HOUR]])
  expect([button.textContent, button.classList.contains('on'), document.querySelector('.quiet-menu')]).toEqual(['do 23:10', true, null])
  expect(button.getAttribute('aria-label')).toBe('Nerušit do 23:10')
  button.click()
  expect(choices().map(b => b.textContent)).toEqual(['Na hodinu', 'Do rána do 8:00', 'Vypnout Nerušit'])
  choices()[2].click()
  await vi.advanceTimersByTimeAsync(0)
  expect(post).toHaveBeenLastCalledWith(null)
  expect([button.textContent, button.classList.contains('on'), button.getAttribute('aria-label')]).toEqual(['', false, 'Nerušit'])
})

it('goes back to nothing by itself once the time is over', () => {
  const quiet = make()
  quiet.set(NOW + HOUR)
  expect(button.textContent).toBe('do 23:10')
  vi.setSystemTime(NOW + HOUR)
  quiet.draw()
  expect(button.textContent).toBe('')
})

it('says when it did not work, and shows what is still true', async () => {
  make().set(null)
  post.mockRejectedValueOnce(new Error())
  button.click()
  choices()[1].click()
  await vi.advanceTimersByTimeAsync(0)
  expect([button.textContent, complain.mock.calls.at(-1)]).toEqual(['', ['Nepovedlo se to. Zkus to znovu.']])
})
