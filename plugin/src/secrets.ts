// A net for obvious leaks, not full protection: a secret reworded in plain words gets through.
const PATTERNS: [string, RegExp][] = [
  ['privátní klíč', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['API klíč', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['AWS klíč', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API klíč', /\bAIza[0-9A-Za-z_-]{35}/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['přihlašovací token (JWT)', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['hodnota z .env', /\b[A-Z0-9_]*(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*['"]?[^\s'"]{8,}/],
  // Any casing, but the value needs a digit and must not look like code such as `await getToken()`.
  ['přihlašovací údaj', /\b[a-z0-9_]*(password|passwd|secret|token|api_?key|private_?key|access_?key)[a-z0-9_]*\s*=\s*['"]?(?=[^\s'"]*\d)[a-z0-9+/_=!@#$%^&*-]{8,}(?![.(a-z0-9])/i],
]

/** Name of what was found, or null when the text looks safe to send. */
export function findSecret(text: string, ownToken: string): string | null {
  if (ownToken && text.includes(ownToken)) return 'token pro agentmessage'
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null
}
