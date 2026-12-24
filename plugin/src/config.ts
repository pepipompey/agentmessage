import { readFileSync } from 'node:fs'
import { slug } from '../../shared/name'
import { KINDS, type AgentKind } from '../../shared/protocol'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

export type User = { url: string; token: string }
export type Project = { room: string; agent: string }

export function home(): string {
  return process.env.AGENTMESSAGE_HOME || join(homedir(), '.agentmessage')
}

/** The kind of agent this process serves. Claude Code is the default; the others set AGENTMESSAGE_KIND. */
export function agentKind(env: NodeJS.ProcessEnv = process.env): AgentKind {
  return KINDS.find(kind => kind === env.AGENTMESSAGE_KIND) ?? 'claude'
}

/** The name of the folder, plus the kind for agents other than Claude, so that two agents in one folder stay two. */
export function agentSlug(dir: string, kind: AgentKind = 'claude'): string {
  const suffix = kind === 'claude' ? '' : `-${kind}`
  return (slug(basename(dir)).slice(0, 64 - suffix.length).replace(/-+$/, '') || 'agent') + suffix
}

export function readJson(path: string): Record<string, unknown> | null {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

export function loadUser(): User | null {
  const { url, token } = readJson(join(home(), 'config.json')) ?? {}
  if (typeof url !== 'string' || typeof token !== 'string' || !url || !token) return null
  const address = serverUrl(url)
  return address ? { url: address, token } : null
}

/** With `"work": false` the owner keeps to themselves where their repository stands. */
export const sharesWork = (): boolean => readJson(join(home(), 'config.json'))?.work !== false

/** Which messages may interrupt a turn. By default what is urgent or comes from a person; `"interrupt"` in config.json says "all" or "none". */
export function interrupts(): (message: { from: string; urgent?: boolean }) => boolean {
  const wanted = readJson(join(home(), 'config.json'))?.interrupt
  if (wanted === 'all' || wanted === 'none') return () => wanted === 'all'
  return ({ from, urgent }) => !!urgent || !from.includes('/')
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
export function loadProject(dir: string, kind: AgentKind = 'claude'): Project | null {
  const { room } = readJson(join(dir, '.agentmessage.json')) ?? {}
  if (typeof room !== 'string' || !slug(room)) return null
  return { room: slug(room), agent: agentSlug(dir, kind) }
}

/** `"shared"` in `.agentmessage.json`: paths and patterns of files that several people build on. Only places inside the folder count,
 *  and nothing that names no place at all, such as `**`: a colleague can change this file, and it must not make everything shared. */
export function sharedFiles(dir: string): string[] {
  const { shared } = readJson(join(dir, '.agentmessage.json')) ?? {}
  return Array.isArray(shared) ? shared.filter(path => typeof path === 'string' && !/^[\\/]|\0|^[*?./\\]*$/.test(path) && !path.split(/[\\/]/).includes('..')) : []
}
