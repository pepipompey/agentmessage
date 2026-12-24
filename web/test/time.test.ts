// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { setLanguage } from '../src/i18n'
import { listTime, span, when } from '../src/time'

afterEach(() => setLanguage('cs'))
const MINUTE = 60_000, HOUR = 60 * MINUTE

it('says how long in the largest unit', () => {
  expect([0, 59_000, 5 * MINUTE, 119 * MINUTE, 25 * HOUR, 7 * 24 * HOUR].map(span)).toEqual(['1 min', '1 min', '5 min', '1 h', '1 d', '7 d'])
})

it('names the day only when it is not today', () => {
  setLanguage('cs')
  const now = new Date(2026, 11, 24, 23, 30).getTime()
  expect(when(new Date(2026, 11, 24, 9, 5).getTime(), now)).toBe('09:05')
  expect(when(new Date(2026, 11, 25, 8, 0).getTime(), now)).toBe('25. 12. 08:00')
  expect([listTime(now, now), listTime(now - 24 * HOUR, now)]).toEqual(['23:30', '23. 12.'])
  setLanguage('en')
  expect(when(new Date(2026, 11, 25, 8, 0).getTime(), now)).toBe('25/12, 08:00')
})
