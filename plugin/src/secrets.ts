import { say, type Key } from './i18n'

// A net for obvious leaks, not full protection: a secret reworded in plain words gets through.
const PATTERNS: [Key, RegExp][] = [
  ['secretKey', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['secretApi', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['secretGithub', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['secretAws', /\bAKIA[0-9A-Z]{16}\b/],
  ['secretGoogle', /\bAIza[0-9A-Za-z_-]{35}/],
  ['secretSlack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['secretJwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['secretEnv', /\b[A-Z0-9_]*(PASSWORD|PASSWD|_PASS(?![A-Z])|_PWD(?![A-Z])|SECRET|TOKEN|API_?KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*['"]?[^\s'"]{8,}/],
  // Any casing, but the value needs a digit and must not look like code such as `await getToken()`.
  ['secretLogin', /\b[a-z0-9_]*(password|passwd|secret|token|api_?key|private_?key|access_?key)[a-z0-9_]*\s*=\s*['"]?(?=[^\s'"]*\d)[a-z0-9+/_=!@#$%^&*-]{8,}(?![.(a-z0-9])/i],
  // Short names are parts of other words and of paths, so they have to stand alone.
  ['secretLogin', /\b([a-z0-9]+_)*(pass|pwd)\s*=\s*['"]?(?=[^\s'"]*\d)(?!\/)[a-z0-9+/_=!@#$%^&*-]{8,}(?![.(a-z0-9])/i],
]

/** Name of what was found, or null when the text looks safe to send. */
export function findSecret(text: string, ownToken: string): string | null {
  if (ownToken && text.includes(ownToken)) return say('secretOwn')
  const found = PATTERNS.find(([, pattern]) => pattern.test(text))
  return found ? say(found[0]) : null
}
