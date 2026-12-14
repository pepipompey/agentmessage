// Runs as an asyncRewake hook. Exit code 2 wakes Claude and shows it stderr, so stderr never carries message text.
import { readFileSync } from 'node:fs'
import { CLOSE_AUTH, CLOSE_REPLACED, type ClientFrame, type ServerFrame } from '../../shared/protocol'
import { loadProject, loadUser } from './config'
import { readState, removeState, writeState } from './state'

const PING_MS = Number(process.env.AGENTMESSAGE_PING_MS) || 30_000
const PONG_WAIT_MS = Math.min(10_000, PING_MS)
const FIRST_RETRY_MS = Math.min(1_000, PING_MS)
const MAX_RETRY_MS = 30_000
const BATCH_MS = Math.min(300, PING_MS)

type Unread = { seq: number; from: string; to: string | null }

function input(): { hook_event_name?: string; session_id?: string; cwd?: string } {
  try { return JSON.parse(readFileSync(0, 'utf8')) } catch { return {} }
}

function main(): void {
  const hook = input()
  const session = hook.session_id
  if (!session) return

  // Waiters notice that waiter.pid no longer names them and leave by themselves: no process is ever killed by number.
  if (hook.hook_event_name === 'SessionEnd') return removeState(session, 'waiter.pid', 'started', 'notified', 'authfail')

  const user = loadUser()
  const project = loadProject(process.env.CLAUDE_PROJECT_DIR ?? hook.cwd ?? process.cwd())
  if (!user || !project) return

  if (hook.hook_event_name === 'SessionStart') removeState(session, 'notified')
  writeState(session, 'waiter.pid', String(process.pid))
  try { writeState(session, 'started', String(Date.now()), 'wx') } catch { /* this session already has one */ }
  const since = Number(readState(session, 'started'))

  setInterval(() => {
    if (readState(session, 'waiter.pid') !== String(process.pid)) process.exit(0)
  }, Math.min(1_000, PING_MS))

  const wakeWith = (text: string) => process.stderr.write(text + '\n', () => process.exit(2))

  const unread = new Map<number, string>()
  let me = ''
  let waking = false

  const consider = (messages: Unread[]) => {
    for (const m of messages) if (m.from !== me && (m.to === null || m.to === me)) unread.set(m.seq, m.from)
    const newest = () => Math.max(0, ...unread.keys())
    if (waking || newest() <= Number(readState(session, 'notified') ?? 0)) return
    waking = true
    // A short pause so that a burst of messages wakes Claude once, with the right count.
    setTimeout(() => {
      writeState(session, 'notified', String(newest()))
      wakeWith(`agentmessage: nová zpráva od ${unread.get(newest())} (nepřečtených: ${unread.size}). Zavolej nástroj read_messages.`)
    }, BATCH_MS)
  }

  const badToken = () => {
    if (readState(session, 'authfail') !== null) return process.exit(0)
    writeState(session, 'authfail', '1')
    wakeWith('agentmessage: server odmítl token. Zprávy nepřijdou, dokud ho majitel neopraví v ~/.agentmessage/config.json. Řekni mu to.')
  }

  let retry = FIRST_RETRY_MS
  const connect = () => {
    const socket = new WebSocket(`${user.url.replace(/^http/, 'ws')}/api/ws`)
    let dropped = false
    let pong: NodeJS.Timeout | undefined
    const drop = () => {
      if (dropped) return
      dropped = true
      clearInterval(ping)
      clearTimeout(pong)
      socket.close()
      setTimeout(connect, retry)
      retry = Math.min(retry * 2, MAX_RETRY_MS)
    }
    // A laptop that slept or changed network leaves a socket that looks open and delivers nothing.
    const ping = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return drop()
      socket.send('ping')
      pong ??= setTimeout(drop, PONG_WAIT_MS)
    }, PING_MS)

    socket.addEventListener('open', () => {
      const hello: ClientFrame = { type: 'hello', token: user.token, role: 'waiter', room: project.room, agent: project.agent, since, kind: 'claude' }
      socket.send(JSON.stringify(hello))
    })
    socket.addEventListener('message', event => {
      if (dropped) return
      if (event.data === 'pong') {
        clearTimeout(pong)
        pong = undefined
        return
      }
      let frame: ServerFrame
      try { frame = JSON.parse(String(event.data)) } catch { return }
      if (frame.type === 'ready') {
        retry = FIRST_RETRY_MS
        me = `${frame.person}/${project.agent}`
        removeState(session, 'authfail')
        consider(frame.unread ?? [])
      } else if (frame.type === 'message') {
        consider([frame.message])
      }
    })
    socket.addEventListener('close', event => {
      if (dropped) return
      if (event.code === CLOSE_REPLACED) process.exit(0)
      if (event.code === CLOSE_AUTH) {
        clearInterval(ping)
        return badToken()
      }
      drop()
    })
    socket.addEventListener('error', drop)
  }
  connect()
}

main()
