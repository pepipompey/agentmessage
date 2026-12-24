// Checks of what a request may carry, apart from names.
import type { GitStamp } from '../../shared/protocol'
import type { Report } from './work'

const BRANCH = /^[\w./+@#-]{1,100}$/, SHA = /^[0-9a-f]{7,64}$/, REPO = /^[0-9a-f]{16}$/
const MAX_OPEN = 200, MAX_PUSHED = 100, MAX_PATH_BYTES = 200
// Control characters can drive the reader's terminal, and bidi overrides show text other than what it says.
const UNPRINTABLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g
const UNPRINTABLE_PATH = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/

export const bytes = (text: string): number => new TextEncoder().encode(text).length
export const printable = (text: unknown): string => typeof text === 'string' ? text.replace(UNPRINTABLE, '') : ''

export const isSeq = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1
export const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
export const isFlag = (v: unknown): v is boolean | undefined => v === undefined || typeof v === 'boolean'
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w.:-]{1,64}$/.test(v)
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What to search for: 2 to 200 characters, spaces around aside. */
export function searched(value: unknown): string | null {
  const query = typeof value === 'string' ? value.trim() : ''
  return query.length >= 2 && query.length <= 200 ? query : null
}

/** The stamp without what does not look like one: a message is not worth losing over an odd branch name. Null when it is no stamp at all. */
export function gitStamp(value: unknown): GitStamp | undefined | null {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const stamp: GitStamp = {}
  if (typeof value.branch === 'string' && BRANCH.test(value.branch)) stamp.branch = value.branch
  if (typeof value.sha === 'string' && SHA.test(value.sha)) stamp.sha = value.sha
  if (typeof value.pushed === 'boolean') stamp.pushed = value.pushed
  if (isCount(value.unpushed)) stamp.unpushed = value.unpushed
  return Object.keys(stamp).length ? stamp : undefined
}

/** A path inside a repository. Backslashes count as separators, as they are on Windows. */
const isPath = (v: unknown): v is string => typeof v === 'string' && v !== '' && bytes(v) <= MAX_PATH_BYTES
  && !UNPRINTABLE_PATH.test(v) && !/^([\\/]|[a-z]:)/i.test(v) && !v.split(/[\\/]/).includes('..')
const isPaths = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every(isPath)

/** A report of changed files, or null when any part of it is wrong. */
export function workReport({ repo, branch, open, more = 0, pushed = [] }: Record<string, unknown>): Report | null {
  if (typeof repo !== 'string' || !REPO.test(repo) || !isPaths(open, MAX_OPEN) || !isCount(more)) return null
  if ((branch !== undefined && typeof branch !== 'string') || !Array.isArray(pushed)) return null
  const paths: Report['pushed'] = []
  for (const push of pushed as unknown[]) {
    if (!isRecord(push) || typeof push.sha !== 'string' || !SHA.test(push.sha) || !isPaths(push.paths, MAX_PUSHED)) return null
    for (const path of push.paths) paths.push({ path, sha: push.sha })
    if (paths.length > MAX_PUSHED) return null
  }
  // Git allows more in a branch name than is passed on here; the files matter without it.
  return { repo, branch: branch !== undefined && BRANCH.test(branch) ? branch : null, open, more, pushed: paths }
}
