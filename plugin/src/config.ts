import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

export type User = { url: string; token: string }
export type Project = { room: string; agent: string }

export function home(): string {
  return process.env.AGENTMESSAGE_HOME || join(homedir(), '.agentmessage')
}

/** Lower-case ASCII, at most 64 characters: what the server accepts as a room or agent name. */
function slug(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-').replace(/^-+/, '').slice(0, 64).replace(/-+$/, '')
}

export function agentSlug(dir: string): string {
  return slug(basename(dir)) || 'agent'
}

function readJson(path: string): Record<string, unknown> | null {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

export function loadUser(): User | null {
  const { url, token } = readJson(join(home(), 'config.json')) ?? {}
  if (typeof url !== 'string' || typeof token !== 'string' || !url || !token) return null
  const address = serverUrl(url)
  return address ? { url: address, token } : null
}

/** A missing https:// is added: a waiter that cannot open its socket has nobody to tell. */
function serverUrl(value: string): string | null {
  const text = value.trim()
  try {
    const url = new URL(text.includes('://') ? text : `https://${text}`)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    return url.href.replace(/\/+$/, '')
  } catch {
    return null
  }
}

/** A folder takes part only when it holds `.agentmessage.json`. */
export function loadProject(dir: string): Project | null {
  const { room } = readJson(join(dir, '.agentmessage.json')) ?? {}
  if (typeof room !== 'string' || !slug(room)) return null
  return { room: slug(room), agent: agentSlug(dir) }
}
