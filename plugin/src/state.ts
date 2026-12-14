import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { home } from './config'

export type StateName = 'started' | 'waiter.pid' | 'notified' | 'guard' | 'authfail' | 'probe' | 'status'

/** One small file per session and fact, so hooks running as separate processes can share it. */
export function stateFile(sessionId: string, name: StateName): string {
  return join(home(), 'state', `${sessionId.replace(/[^A-Za-z0-9-]/g, '_')}.${name}`)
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
