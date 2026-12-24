// A throwaway repository for the tests, untouched by the settings of whoever runs them.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export const OWNER = 'owner@example.com'

export const run = (dir: string, ...args: string[]) => execFileSync('git', args, {
  cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
})

export const tempDir = (name = 'am-repo-') => realpathSync(mkdtempSync(join(tmpdir(), name)))

export function put(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

export function commit(dir: string, message: string, email = OWNER): void {
  run(dir, 'add', '-A', '-f')
  run(dir, '-c', `user.email=${email}`, '-c', 'user.name=Somebody', 'commit', '-qm', message)
}

export function makeRepo(files: Record<string, string> = {}, dir = tempDir()): string {
  run(dir, 'init', '-q', '-b', 'main')
  run(dir, 'config', 'user.email', OWNER)
  put(dir, files)
  if (Object.keys(files).length) commit(dir, 'first')
  return dir
}

/** Gives the repository a remote that has everything committed so far. */
export function pushed(dir: string): void {
  const remote = tempDir('am-remote-')
  run(remote, 'init', '-q', '--bare', '-b', 'main')
  run(dir, 'remote', 'add', 'origin', remote)
  run(dir, 'push', '-q', '-u', 'origin', 'main')
}
