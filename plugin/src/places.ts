import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** The path with its links followed, as far as it exists. */
export function real(path: string): string {
  try { return realpathSync(path) } catch { /* not there: its folder may be */ }
  const full = resolve(path)
  return dirname(full) === full ? full : join(real(dirname(full)), basename(full))
}

/** Whether a path lies in a folder or is that folder. Both have to be real paths. */
export function within(folder: string, path: string): boolean {
  const from = relative(folder, path)
  return from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from)
}

/** Places where credentials usually sit. Matched against a path or a search glob. */
export const SENSITIVE = /(^|[\\/])(\.env(rc)?(?![a-z])[^\\/]*|[^\\/]*\.env|[^\\/]*\.tfvars(\.json)?|[^\\/]*\.tfstate(\.[^\\/]*)?|\.dev\.vars[^\\/]*|\.tokens\.json|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|\.?credentials(\.[a-z]+)?|secrets?\.(json|ya?ml|toml|env|txt|ini)|[^\\/]*service[-_]?account[^\\/]*\.json|sa[-_]key[^\\/]*\.json|[^\\/]*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|ed25519|ecdsa)[^\\/]*)$|(^|[\\/])\.(ssh|agentmessage|aws|kube|gnupg)([\\/]|$)/i

// The same places as patterns.
const SECRETS = [
  '.env', '.env[!a-z]*', '.envrc', '.envrc[!a-z]*', '*.env', '*.tfvars', '*.tfvars.json', '*.tfstate', '*.tfstate.*',
  '.dev.vars*', '.tokens.json', '.netrc', '.npmrc', '.pypirc', '.pgpass', '.htpasswd', '.git-credentials',
  ...['credentials', '.credentials'].flatMap(name => [name, `${name}.*`]),
  ...['json', 'yaml', 'yml', 'toml', 'env', 'txt', 'ini'].flatMap(type => [`secret.${type}`, `secrets.${type}`]),
  '*serviceaccount*.json', '*service[-_]account*.json', 'sa[-_]key*.json',
  '*.pem', '*.key', '*.p12', '*.pfx', '*.jks', '*.keystore', 'id_rsa*', 'id_ed25519*', 'id_ecdsa*',
  '.ssh/**', '.agentmessage/**', '.aws/**', '.kube/**', '.gnupg/**',
]

/** For ripgrep, so that an ordinary search stays free and still skips them. */
export const NOT_SECRETS = SECRETS.map(name => `!${name.includes('/') ? '**/' : ''}${name}`).join(' ')

/** And for git, so that it does not even open them. A path that gets past these still has to pass SENSITIVE. */
export const GIT_EXCLUDES = SECRETS.map(name => `:(exclude,glob,icase)**/${name}`)

/** Files that tools write. Two people changing them at once is no reason to talk. */
export const LOCKFILES = /(^|\/)([^/]+\.(lock|lockb)|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|packages\.lock\.json|go\.sum|Package\.resolved)$/i
