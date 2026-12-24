// Runs as an asyncRewake hook. Exit code 2 wakes Claude and shows it stderr, so stderr never carries message text.
import { readFileSync } from 'node:fs'
import { CLOSE_AUTH, CLOSE_BAD_FRAME, CLOSE_REPLACED, PROTOCOL, type ClientFrame, type Message, type OpenQuestion, type ServerFrame, type WorkFile } from '../../shared/protocol'
import { interrupts, loadProject, loadUser } from './config'
import { say, type Key } from './i18n'
import { isPrintRun } from './print'
import { agentFile, readState, removeState, replaceFile, stateAge, sweep, touch, touchState, writeState } from './state'
import { beginTurn, endTurn, failTurn, inTurn, isFailing, stopTurn, wasStopped } from './turn'

const PING_MS = Number(process.env.AGENTMESSAGE_PING_MS) || 30_000
const PONG_WAIT_MS = Math.min(10_000, PING_MS)
const FIRST_RETRY_MS = Math.min(1_000, PING_MS)
const MAX_RETRY_MS = 30_000
const REPLACED_MS = Math.min(500, PING_MS)
// How often to ask whether the session that has the name now is gone.
const AWAY_MS = 2 * PING_MS
const BATCH_MS = Math.min(300, PING_MS)
const VOUCH_MS = 3_600_000
const MAX_REMINDED = 5
/** The Claude Code this hook belongs to. The same session can be open in two of them. */
const CLAUDE = Number(process.env.CLAUDE_PID) || process.ppid
const PARENT = process.ppid

type Unread = Pick<Message, 'seq' | 'from' | 'to' | 'urgent'>
type Hook = { hook_event_name?: string; session_id?: string; cwd?: string; source?: string; prompt?: string }

function input(): Hook {
  try { return JSON.parse(readFileSync(0, 'utf8')) } catch { return {} }
}

const personOf = (agent: string) => agent.split('/')[0]

/** Whether Claude Code still runs. When it is killed, its hooks go on, and one that waits would take messages for nobody. */
function attended(): boolean {
  if (process.ppid !== PARENT) return false
  try { return process.kill(CLAUDE, 0) } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH' }
}

/** When this session began. Another hook may have just created the file and not written it yet. */
function startOf(session: string): number {
  try { writeState(session, 'started', String(Date.now()), 'wx') } catch { /* this session already has one */ }
  const started = Number(readState(session, 'started'))
  if (started > 0 && Number.isFinite(started)) return started
  const now = Date.now()
  writeState(session, 'started', String(now))
  return now
}

function main(): void {
  const hook = input()
  const session = hook.session_id
  const event = hook.hook_event_name
  if (!session) return

  if (event === 'SessionEnd') {
    const owner = readState(session, 'waiter.pid')?.split(' ')[1]
    // The session goes on in another window.
    if (owner && owner !== String(CLAUDE)) return
    // Waiters notice that waiter.pid no longer names them and leave by themselves: no process is ever killed by number.
    return removeState(session, 'waiter.pid', 'started', 'notified', 'authfail', 'busy', 'stopped', 'failed', 'reminded', 'warned', 'shared')
  }
  // The waiter of the turn goes on and sees that it is over. A session that never had one leaves no trace.
  if (event === 'Interrupt' && readState(session, 'waiter.pid') === null) return
  if (event === 'Interrupt') return ['session', 'system'].includes(hook.source ?? '') ? endTurn(session) : stopTurn(session)

  const user = loadUser()
  const project = loadProject(process.env.CLAUDE_PROJECT_DIR ?? hook.cwd ?? process.cwd())
  if (!user || !project || isPrintRun()) return

  if (event === 'SessionStart') {
    removeState(session, 'notified')
    sweep()
    // Compacting starts the "session" again in the middle of a turn. Otherwise the owner has just opened it, so it is the latest one.
    if (hook.source !== 'compact') {
      removeState(session, 'started', 'stopped', 'failed')
      endTurn(session)
    }
  }
  // Prompts that start with a tag are notices, not the owner's words.
  if (event === 'UserPromptSubmit' && !hook.prompt?.startsWith('<')) beginTurn(session)
  // The API answers again. Whether the turn is over is for shared.ts to say, which may send Claude back to work.
  if (event === 'Stop') removeState(session, 'failed')
  if (event === 'StopFailure') failTurn(session)

  const self = `${process.pid} ${CLAUDE}`
  writeState(session, 'waiter.pid', self)
  const since = startOf(session)
  const isCurrent = () => readState(session, 'waiter.pid') === self

  const wakeWith = (text: string) => process.stderr.write(text + '\n', () => process.exit(2))

  const unread = new Map<number, Unread>()
  let questions: OpenQuestion[] = []
  let quiet = 0
  let me = ''
  let waking = false

  const reminded = () => (readState(session, 'reminded') ?? '').split(' ').map(Number)

  /** What to wake Claude with right now, and the note that it was said. */
  const due = (): { text: string; said: () => void } | null => {
    if (quiet > Date.now() || isFailing(session)) return null
    const notified = Number(readState(session, 'notified') ?? 0)
    const fresh = [...unread.values()].filter(m => m.seq > notified).sort((a, b) => a.seq - b.seq)
    const busy = inTurn(session) || wasStopped(session)
    const reason = (busy ? fresh.filter(interrupts()) : fresh).at(-1)
    if (reason) {
      // Reading takes them all, so what was held back counts as said too.
      return { text: say('wake', { from: reason.from, n: unread.size }), said: () => writeState(session, 'notified', String(fresh.at(-1)!.seq)) }
    }
    const open = busy ? [] : questions.filter(q => !reminded().includes(q.seq)).slice(0, MAX_REMINDED)
    if (!open.length) return null
    return {
      text: say('remind', { list: open.map(q => `${q.seq} (${q.from})`).join(', ') }),
      said: () => writeState(session, 'reminded', [...reminded(), ...open.map(q => q.seq)].join(' ')),
    }
  }
  const check = () => {
    if (waking || !due()) return
    waking = true
    // A short pause so that a burst of messages wakes Claude once, with the right count.
    setTimeout(() => {
      // Meanwhile the owner may have started a turn, or a newer waiter may have taken over and will say it itself.
      if (!isCurrent()) process.exit(0)
      const wake = due()
      if (!wake) { waking = false; return }
      wake.said()
      wakeWith(wake.text)
    }, BATCH_MS)
  }
  const consider = (messages: Unread[]) => {
    for (const m of messages) if (m.from !== me && (m.to === null || m.to === me)) unread.set(m.seq, m)
    check()
  }

  setInterval(() => {
    if (!isCurrent() || !attended()) process.exit(0)
    // By the age of the file, not by a timer of its own: that one stands still while the computer sleeps.
    if (stateAge(session, 'waiter.pid') > VOUCH_MS) touchState(session, 'waiter.pid')
    // A turn, a pause or quiet hours may have ended.
    if (unread.size || questions.length) check()
  }, Math.min(1_000, PING_MS))

  // What colleagues have changed, for the guard. It believes the copy only while the connection keeps it fresh.
  const copy = agentFile('work', project)
  let copied = false
  const keep = (files: WorkFile[]) => {
    try {
      replaceFile(copy, JSON.stringify(files.filter(file => personOf(file.agent) !== personOf(me))))
      copied = true
    } catch { copied = false }
  }

  /** The server refuses this session and trying again would not help: said once. */
  const refused = (key: Key) => {
    if (readState(session, 'authfail') !== null) return process.exit(0)
    writeState(session, 'authfail', '1')
    wakeWith(say(key))
  }

  let retry = FIRST_RETRY_MS
  let replaced = 0
  /** Connects again, so that the server says anew what is unread and unanswered. */
  let renew = () => {}
  const connect = () => {
    const socket = new WebSocket(`${user.url.replace(/^http/, 'ws')}/api/ws`)
    let dropped = false
    let pong: NodeJS.Timeout | undefined
    const reconnect = (after: number) => {
      dropped = true
      clearInterval(ping)
      clearTimeout(pong)
      socket.close()
      setTimeout(connect, after)
    }
    renew = () => { if (!dropped) reconnect(0) }
    const drop = () => {
      if (dropped) return
      reconnect(retry)
      retry = Math.min(retry * 2, MAX_RETRY_MS)
    }
    // A laptop that slept or changed network leaves a socket that looks open and delivers nothing.
    const ping = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return drop()
      socket.send('ping')
      pong ??= setTimeout(drop, PONG_WAIT_MS)
    }, PING_MS)

    socket.addEventListener('open', () => {
      const hello: ClientFrame = { type: 'hello', token: user.token, role: 'waiter', room: project.room, agent: project.agent, since, kind: 'claude', v: PROTOCOL }
      socket.send(JSON.stringify(hello))
    })
    socket.addEventListener('message', event => {
      if (dropped) return
      if (event.data === 'pong') {
        clearTimeout(pong)
        pong = undefined
        if (copied) touch(copy)
        return
      }
      let frame: ServerFrame
      try { frame = JSON.parse(String(event.data)) } catch { return }
      hear(frame)
    })
    socket.addEventListener('close', event => {
      if (dropped) return
      if (event.code === CLOSE_REPLACED) {
        if (!isCurrent()) process.exit(0)
        // What came is for the other one to tell.
        unread.clear()
        questions = []
        // It may have been an older waiter of this session, which is just leaving. Usually a session started later has the name now,
        // and when that one ends, this one has to listen again.
        return reconnect(replaced++ < 2 ? REPLACED_MS : AWAY_MS)
      }
      const misunderstood = event.code === CLOSE_BAD_FRAME && event.reason !== 'no hello'
      if (event.code !== CLOSE_AUTH && !misunderstood) return drop()
      clearInterval(ping)
      refused(misunderstood ? 'wakeMisunderstood' : 'wakeBadToken')
    })
    socket.addEventListener('error', drop)
  }

  const hear = (frame: ServerFrame) => {
    if (frame.type === 'ready') {
      retry = FIRST_RETRY_MS
      me = `${frame.person}/${project.agent}`
      quiet = frame.quiet ?? 0
      removeState(session, 'authfail')
      if (frame.work) keep(frame.work)
      // Only the end of a turn shows that a question was left lying.
      questions = event === 'Stop' || event === 'StopFailure' ? frame.open ?? [] : []
      unread.clear()
      consider(frame.unread ?? [])
    } else if (frame.type === 'message') {
      consider([frame.message])
    } else if (frame.type === 'read' && frame.cursor.agent === me) {
      for (const seq of unread.keys()) if (seq <= frame.cursor.seq) unread.delete(seq)
    } else if (frame.type === 'deleted') {
      unread.clear()
    } else if (frame.type === 'restored') {
      renew()
    } else if (frame.type === 'quiet' && frame.person === personOf(me)) {
      quiet = frame.until ?? 0
    } else if (frame.type === 'questions') {
      questions = questions.filter(q => frame.open.some(open => open.seq === q.seq && !open.owner))
    } else if (frame.type === 'work') {
      keep(frame.files)
    }
  }
  connect()
}

main()
