// Whether the owner has the agent at work, and how the last turn ended. Kept in files, because the hooks that learn of it are processes of their own.
import { readState, removeState, stateAge, touchState, writeState } from './state'

const MINUTE = 60_000
// Without a sign of life for this long, the turn ended in a way no hook heard of.
const BUSY_MS = Number(process.env.AGENTMESSAGE_BUSY_MS) || 10 * MINUTE
// Who stops the agent wants to say something else. Time enough to write it.
const STOPPED_MS = Number(process.env.AGENTMESSAGE_STOPPED_MS) || 5 * MINUTE
// How long to leave Claude alone after its API refused a turn, longer each time in a row. A usage limit can last for hours.
const FAILED_MS = [1, 3, 12].map(times => times * (Number(process.env.AGENTMESSAGE_FAILED_MS) || 5 * MINUTE))
// The hooks of one turn's end and of the next one's beginning run side by side. A slow one must not undo what a later one said.
const started = performance.timeOrigin

const overtaken = (session: string) => Number(readState(session, 'busy')) > started

export function beginTurn(session: string): void {
  writeState(session, 'busy', String(started))
  removeState(session, 'stopped', 'failed')
}
export const continueTurn = (session: string): void => touchState(session, 'busy')
export const inTurn = (session: string): boolean => stateAge(session, 'busy') < BUSY_MS

export function endTurn(session: string): void {
  if (!overtaken(session)) removeState(session, 'busy')
}

/** The owner stopped the agent. */
export function stopTurn(session: string): void {
  if (!overtaken(session)) writeState(session, 'stopped', '1')
  endTurn(session)
}
export const wasStopped = (session: string): boolean => stateAge(session, 'stopped') < STOPPED_MS

/** The API refused the turn. Whatever Claude was woken for in it was lost, so it counts as not said. */
export function failTurn(session: string): void {
  if (overtaken(session)) return
  writeState(session, 'failed', String((Number(readState(session, 'failed')) || 0) + 1))
  removeState(session, 'notified', 'reminded')
  endTurn(session)
}
export function isFailing(session: string): boolean {
  const times = Number(readState(session, 'failed'))
  return times > 0 && stateAge(session, 'failed') < FAILED_MS[Math.min(times, FAILED_MS.length) - 1]
}
