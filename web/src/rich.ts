// Turns the text of a message into nodes. Everything goes in through textContent: it was written by somebody else's program.
import { element } from './dom'
import { t } from './i18n'

const FOLD_LINES = 12
const FENCE = /^ {0,3}```([^`]*)$/

/** A line of a diff by its first character; the names of the files are no change. */
const diffClass = (line: string) =>
  line.startsWith('@@') ? 'hunk' : /^(\+\+\+|---) /.test(line) ? '' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : ''

function codeBlock(lines: string[], language: string): HTMLElement {
  const diff = /^(diff|patch)$/i.test(language) || lines.some(line => /^@@ .*@@|^diff --git /.test(line))
  const draw = (part: string[], last: boolean) => part.map((line, i) => {
    const text = last && i === part.length - 1 ? line : `${line}\n`
    const name = diff ? diffClass(line) : ''
    return name ? element('span', name, text) : text
  })
  const block = element('div', 'code')
  const pre = element('pre')
  block.append(pre)
  if (lines.length <= FOLD_LINES) {
    pre.append(...draw(lines, true))
    return block
  }
  const rest = element('span', 'rest')
  rest.append(...draw(lines.slice(FOLD_LINES), true))
  pre.append(...draw(lines.slice(0, FOLD_LINES), false), rest)
  const button = element('button', 'unfold')
  button.type = 'button'
  const fold = (hidden: boolean) => {
    rest.hidden = hidden
    button.textContent = hidden ? t('showAll', { count: lines.length }) : t('showLess')
    button.setAttribute('aria-expanded', String(!hidden))
  }
  button.addEventListener('click', () => fold(!rest.hidden))
  fold(true)
  block.append(button)
  return block
}

/** The end of a sentence is not a part of the address, and neither is a bracket that opened before it. */
function trimmed(address: string): string {
  let end = address.length
  let open = 0
  for (const c of address) open += c === '(' ? 1 : c === ')' ? -1 : 0
  for (; end > 0; end--) {
    const c = address[end - 1]
    if (c === ')' && open < 0) open++
    else if (!'.,;:!?\'"*_]}'.includes(c)) break
  }
  return address.slice(0, end)
}

/** A link shows the address it opens. Null for what only looks like one. */
function link(address: string): HTMLElement | null {
  const url = URL.canParse(address) ? new URL(address) : null
  // A name before @ is there to be taken for the server.
  if (!url || url.username || url.password) return null
  // Letters of another alphabet in the server's name are shown the way the browser sends them.
  const honest = address.toLowerCase().startsWith(`${url.protocol}//${url.host}`)
  const a = element('a', '', honest ? address : url.href)
  a.href = honest ? address : url.href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

/** Code in a line and links; code first, so that an address inside it stays as it is. */
function inline(text: string): (Node | string)[] {
  const nodes: (Node | string)[] = []
  let from = 0
  for (const match of text.matchAll(/`([^`\n]+)`|https?:\/\/[^\s<>"`]+/gi)) {
    const raw = match[1] === undefined ? trimmed(match[0]) : match[0]
    const node = match[1] === undefined ? link(raw) : element('code', 'inline', match[1])
    if (!node) continue
    nodes.push(text.slice(from, match.index), node)
    from = match.index + raw.length
  }
  nodes.push(text.slice(from))
  return nodes.filter(node => node !== '')
}

export function richText(text: string): (Node | string)[] {
  if (!text.includes('```')) return inline(text)
  const nodes: (Node | string)[] = []
  const lines = text.split('\n')
  let plain: string[] = []
  const flush = () => { if (plain.length) nodes.push(...inline(plain.join('\n'))); plain = [] }
  for (let i = 0; i < lines.length; i++) {
    const fence = lines[i].match(FENCE)
    if (!fence) { plain.push(lines[i]); continue }
    flush()
    // A block nobody closed goes on to the end.
    let end = i + 1
    while (end < lines.length && !/^ {0,3}```\s*$/.test(lines[end])) end++
    if (end > i + 1) nodes.push(codeBlock(lines.slice(i + 1, end), fence[1].trim()))
    i = end
  }
  flush()
  return nodes
}
