import { expect, it } from 'vitest'
import { slug } from '../../shared/name'

it('turns what a person types into a name the server and the plugin accept', () => {
  expect(slug('Můj E-shop 2')).toBe('muj-e-shop-2')
  expect(slug('  web_api.v2 ')).toBe('web_api.v2')
  expect(slug('--a//b--')).toBe('a-b')
  expect(slug('a'.repeat(80))).toHaveLength(64)
  expect(slug('a'.repeat(63) + ' b')).toBe('a'.repeat(63))
  for (const nothing of ['', '   ', '🎉', '日本', '---']) expect(slug(nothing)).toBe('')
  // Whatever comes out is accepted by the server's own rule.
  for (const typed of ['Čau, lidi!', 'x'.repeat(200), 'A/B\\C', '<b>']) expect(slug(typed)).toMatch(/^[a-z0-9._-]{1,64}$/)
})
