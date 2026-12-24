// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { setLanguage } from '../src/i18n'
import { richText } from '../src/rich'

setLanguage('cs')
const draw = (text: string) => {
  const el = document.createElement('div')
  el.append(...richText(text))
  return el
}
const links = (text: string) => [...draw(text).querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href')])

it('leaves plain text and markup alone, as text', () => {
  const text = 'a <img src=x onerror=alert(1)>\n**b** & ` c\n'
  const el = draw(text)
  expect([el.children.length, el.textContent]).toEqual([0, text])
  expect(draw('```\n<b>x</b>\n```').querySelector('b')).toBeNull()
  expect(draw('`<b>x</b>`').querySelector('b')).toBeNull()
})

it('sets code in a line and in a block apart, without the marks and the lines they stood on', () => {
  const el = draw('run `pnpm test` now\n```ts\nconst a = `1`\n\n  b()\n```\ndone')
  expect([...el.querySelectorAll('code.inline')].map(c => c.textContent)).toEqual(['pnpm test'])
  expect([...el.querySelectorAll('pre')].map(p => p.textContent)).toEqual(['const a = `1`\n\n  b()'])
  expect([el.firstChild!.textContent, el.lastChild!.textContent]).toEqual(['run ', 'done'])
})

it('takes a block that was never closed to the end', () => {
  const el = draw('look\n```\na\nb')
  expect(el.querySelector('pre')!.textContent).toBe('a\nb')
})

it('does not take three marks inside a line for a block', () => {
  expect(draw('use ``` to start').querySelector('pre')).toBeNull()
})

it('makes web addresses clickable, opening apart from the page and telling it nothing', () => {
  const a = draw('see https://example.com/a?b=1#c, ok').querySelector('a')!
  expect([a.textContent, a.getAttribute('href'), a.target, a.rel]).toEqual(['https://example.com/a?b=1#c', 'https://example.com/a?b=1#c', '_blank', 'noopener noreferrer'])
})

it('leaves the punctuation around an address out of it', () => {
  expect(links('(https://a.cz/x). https://b.cz/y_(z) "http://c.cz"!')).toEqual([
    ['https://a.cz/x', 'https://a.cz/x'], ['https://b.cz/y_(z)', 'https://b.cz/y_(z)'], ['http://c.cz', 'http://c.cz'],
  ])
})

it('links nothing but http and https, and nothing inside code', () => {
  expect(links('javascript:alert(1) file:///etc/passwd ftp://a.cz `https://a.cz`\n```\nhttps://b.cz\n```')).toEqual([])
})

it('shows where a link really goes', () => {
  // A letter from another alphabet that looks like "a" in the name of the server.
  const [[shown, href]] = links('https://\u0430pple.com/x')
  expect(shown).toBe(href)
  expect(shown).toContain('xn--')
  // What stands before @ is a user name, there only to look like an address.
  expect(links('https://google.com@evil.cz/')).toEqual([])
  expect(links('https://')).toEqual([])
})

const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`)

it('folds a block longer than 12 lines and unfolds it', () => {
  expect(draw(`\`\`\`\n${lines(12).join('\n')}\n\`\`\``).querySelector('button')).toBeNull()
  const el = draw(`\`\`\`\n${lines(30).join('\n')}\n\`\`\``)
  const button = el.querySelector('button')!
  const rest = el.querySelector<HTMLElement>('pre .rest')!
  expect([rest.hidden, rest.textContent!.trim().split('\n').length, button.textContent, button.getAttribute('aria-expanded'), button.type])
    .toEqual([true, 18, 'Zobrazit všech 30 řádků', 'false', 'button'])
  button.click()
  expect([rest.hidden, button.textContent, button.getAttribute('aria-expanded')]).toEqual([false, 'Zobrazit méně', 'true'])
  button.click()
  expect(rest.hidden).toBe(true)
  expect(el.querySelector('pre')!.textContent).toBe(lines(30).join('\n'))
})

it('colours the lines of a diff, named or recognised, and of nothing else', () => {
  const diff = '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n same'
  const marks = (text: string) => [...draw(text).querySelectorAll('pre [class]')].map(s => [s.className, s.textContent!.trimEnd()])
  const coloured = [['hunk', '@@ -1 +1 @@'], ['del', '-old'], ['add', '+new']]
  expect(marks(`\`\`\`\n${diff}\n\`\`\``)).toEqual(coloured)
  expect(marks('```diff\n-old\n+new\n```')).toEqual(coloured.slice(1))
  expect(marks('```\n- one\n+ two\n```')).toEqual([])
  expect(draw(`\`\`\`diff\n${diff}\n\`\`\``).querySelector('pre')!.textContent).toBe(diff)
})

it('writes no style into the page, which its policy would refuse', () => {
  expect(draw('```diff\n-a\n+b\n```\n`c` https://a.cz').querySelector('[style]')).toBeNull()
})

it('gets through a long hostile message quickly', () => {
  const started = performance.now()
  for (const text of ['`'.repeat(8192), 'https://'.repeat(1024), '```\n'.repeat(2048), `https://a.cz/${'('.repeat(8000)}`, `https://a.cz/${')'.repeat(8000)}`]) draw(text)
  expect(performance.now() - started).toBeLessThan(1500)
})
