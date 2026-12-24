import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { home } from './config'

export type StateName = 'started' | 'waiter.pid' | 'notified' | 'guard' | 'authfail' | 'probe' | 'status' | 'checked'
  | 'busy' | 'stopped' | 'failed' | 'reminded' | 'warned' | 'shared'

const folder = () => join(home(), 'state')

/** One small file per session and fact, so hooks running as separate processes can share it. */
export function stateFile(sessionId: string, name: StateName): string {
  return join(folder(), `${sessionId.replace(/[^A-Za-z0-9-]/g, '_')}.${name}`)
}

export function readState(sessionId: string, name: StateName): string | null {
  try { return readFileSync(stateFile(sessionId, name), 'utf8') } catch { return null }
}

export function writeState(sessionId: string, name: StateName, value: string, flag = 'w'): void {
  const path = stateFile(sessionId, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value, { flag })
}

export function removeState(sessionId: string, ...names: StateName[]): void {
  for (const name of names) rmSync(stateFile(sessionId, name), { force: true })
}

/** How long ago a file was written or touched. Infinity when it is not there. */
export function age(path: string): number {
  try { return Date.now() - statSync(path).mtimeMs } catch { return Infinity }
}
export function touch(path: string): void {
  try { utimesSync(path, new Date(), new Date()) } catch { /* not there any more */ }
}
export const stateAge = (sessionId: string, name: StateName): number => age(stateFile(sessionId, name))
export const touchState = (sessionId: string, name: StateName): void => touch(stateFile(sessionId, name))

/** Files of an agent, not of one session: `sent` when it last wrote, `work` what its colleagues have changed, `report` what it
 *  said about its own files, `told` which contents of shared files it was told about. Rooms and agents are plain names, so they are safe in a file name. */
type AgentFile = 'sent' | 'work' | 'report' | 'told'
export const agentFile = (what: AgentFile, { room, agent }: { room: string; agent: string }): string =>
  join(folder(), `${what}.${room}.${agent}${what === 'sent' ? '' : '.json'}`)

/** For a file that others may be reading: they find the old one or the new one, never half of it. */
export function replaceFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const draft = `${path}.${process.pid}.tmp`
  writeFileSync(draft, text)
  renameSync(draft, path)
}

export function markSent(room: string, agent: string): void {
  try {
    const path = agentFile('sent', { room, agent })
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, String(Date.now()))
  } catch { /* the answer window is a courtesy, never a reason to fail a send */ }
}

export function lastSent(room: string, agent: string): number {
  try { return Number(readFileSync(agentFile('sent', { room, agent }), 'utf8')) || 0 } catch { return 0 }
}

const LEFT_OVER_MS = 7 * 86_400_000

/** Clears away what crashed sessions left behind. A waiter touches its waiter.pid, which vouches for all files of its session.
 *  `guard` stays for good: a session picked up again after months still has the messages of others in it. */
export function sweep(): void {
  try {
    const owner = (name: string) => /^(sent|work|report|told)\./.test(name) ? name : name.split('.')[0]
    const files = readdirSync(folder()).map(name => ({ name, age: age(join(folder(), name)) }))
    const alive = new Set(files.filter(file => file.age < LEFT_OVER_MS).map(file => owner(file.name)))
    for (const { name } of files) if (!alive.has(owner(name)) && !name.endsWith('.guard')) rmSync(join(folder(), name), { force: true })
  } catch { /* there is nothing to clear, or it can wait */ }
}
