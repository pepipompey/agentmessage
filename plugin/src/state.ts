import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { home } from './config'

export type StateName = 'started' | 'waiter.pid' | 'notified' | 'guard' | 'authfail' | 'probe' | 'status' | 'checked'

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

/** When this agent last wrote in a conversation. Rooms and agents are plain names, so they are safe in a file name. */
const sentFile = (room: string, agent: string) => join(home(), 'state', `sent.${room}.${agent}`)

export function markSent(room: string, agent: string): void {
  try {
    mkdirSync(dirname(sentFile(room, agent)), { recursive: true })
    writeFileSync(sentFile(room, agent), String(Date.now()))
  } catch { /* the answer window is a courtesy, never a reason to fail a send */ }
}

export function lastSent(room: string, agent: string): number {
  try { return Number(readFileSync(sentFile(room, agent), 'utf8')) || 0 } catch { return 0 }
}
