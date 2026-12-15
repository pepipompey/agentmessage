const NAME = /^[a-z0-9._-]{1,64}$/

export const isName = (v: unknown): v is string => typeof v === 'string' && NAME.test(v)

/** Full agent name, `person/folder`. */
export const isAgentName = (v: unknown): v is string => {
  if (typeof v !== 'string') return false
  const parts = v.split('/')
  return parts.length === 2 && parts.every(isName)
}

// Comparison time does not depend on how many leading characters match.
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length)
  return diff === 0
}

/** `tokens` is the TOKENS secret: JSON `{ person: token }`. */
export function personFor(token: string, tokens: string): string | null {
  let entries: [string, unknown][]
  try { entries = Object.entries(JSON.parse(tokens)) } catch { return null }
  let person: string | null = null
  for (const [name, expected] of entries)
    if (typeof expected === 'string' && expected && same(token, expected) && isName(name)) person = name
  return person
}

const graphemes = new Intl.Segmenter()
/** A single emoji: one character as a person sees it, however many code points it takes (flags, skin tones, families, keycaps). */
export function isEmoji(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 32) return false
  return [...graphemes.segment(value)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|^[0-9#*]\uFE0F?\u20E3$/u.test(value)
}
