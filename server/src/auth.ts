const NAME = /^[a-z0-9._-]{1,64}$/

export const isName = (v: unknown): v is string => typeof v === 'string' && NAME.test(v)

/** Full agent name, `person/folder`. */
export const isAgentName = (v: unknown): v is string => {
  if (typeof v !== 'string') return false
  const parts = v.split('/')
  return parts.length === 2 && parts.every(isName)
}

/** A protocol version as a client gives it. */
export const isVersion = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0

/** Whose agent it is; a person stands for themselves. */
export const personOf = (name: string): string => name.split('/')[0]

// Comparison time does not depend on how many leading characters match.
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length)
  return diff === 0
}

/** `tokens` is the TOKENS secret: JSON `{ person: token }`. */
function people(tokens: string): [string, string][] {
  try {
    return Object.entries(JSON.parse(tokens)).filter((entry): entry is [string, string] => isName(entry[0]) && typeof entry[1] === 'string' && !!entry[1])
  } catch { return [] }
}

export function personFor(token: string, tokens: string): string | null {
  let person: string | null = null
  for (const [name, expected] of people(tokens)) if (same(token, expected)) person = name
  return person
}

export const isPerson = (name: string, tokens: string): boolean => people(tokens).some(([person]) => person === name)

const graphemes = new Intl.Segmenter()
/** A single emoji: one character as a person sees it, however many code points it takes (flags, skin tones, families, keycaps). */
export function isEmoji(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 32) return false
  return [...graphemes.segment(value)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|^[0-9#*]\uFE0F?\u20E3$/u.test(value)
}
