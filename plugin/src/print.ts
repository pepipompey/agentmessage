import { execFileSync } from 'node:child_process'

const ps = (...args: string[]) => execFileSync('ps', args, { encoding: 'utf8', timeout: 2_000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })

/** Whether a process was started by another Claude Code and has no terminal: then nobody can be talking to it. `list` has a line
 *  with number, parent, terminal and program for every process. */
export function startedByClaude(pid: string, list: string): boolean {
  const all = new Map(list.split('\n').flatMap(text => {
    const [, id, parent, terminal, program] = text.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*?)\s*$/) ?? []
    return id ? [[id, { parent, terminal, program }] as const] : []
  }))
  const own = all.get(pid)
  if (!own || !/^\?+$/.test(own.terminal)) return false
  for (let at = all.get(own.parent), left = 50; at && left; at = all.get(at.parent), left--) if (/(^|\/)claude$/.test(at.program)) return true
  return false
}

/** Whether this is `claude -p`. Such a run ends only after all its hooks have, so one that waits for messages would keep it from ever ending. */
export function isPrintRun(env: NodeJS.ProcessEnv = process.env): boolean {
  const entry = env.CLAUDE_CODE_ENTRYPOINT, pid = env.CLAUDE_PID ?? ''
  if (entry === 'sdk-cli') return true
  // Started from inside a session of the desktop app or an editor, it inherits that session's name. Then only its command line tells.
  if (entry === 'cli' || !/^\d+$/.test(pid)) return false
  try {
    const command = ps('-ww', '-o', 'args=', '-p', pid)
    if (/\s--input-format[ =]stream-json/.test(command)) return false
    // Without -p it prints as well when its input is a pipe. The desktop app hides its options and has no terminal either, but it is
    // no Claude Code that starts it.
    return /\s(-p|--print)(\s|$)/.test(command) || startedByClaude(pid, ps('-axo', 'pid=,ppid=,tty=,comm='))
  } catch {
    return false // there is no ps on Windows
  }
}
