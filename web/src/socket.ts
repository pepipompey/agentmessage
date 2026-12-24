import { CLOSE_AUTH, PROTOCOL, type ClientFrame, type ServerFrame } from '../../shared/protocol'
import { token } from './api'

const PING_MS = 30_000
const PONG_WAIT_MS = 10_000

type Options = { received: (frame: ServerFrame) => void; lost: () => void; refused: () => void }

/** One connection that comes back on its own until it is told to stop. */
export function createSocket({ received, lost, refused }: Options) {
  let socket: WebSocket | null = null
  let retry = 1000

  function connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`)
    socket = ws
    let pong: ReturnType<typeof setTimeout> | undefined
    let ended = false
    const end = (code?: number) => {
      if (ended) return
      ended = true
      clearInterval(ping)
      clearTimeout(pong)
      ws.close()
      if (socket !== ws) return
      if (code === CLOSE_AUTH) return refused()
      lost()
      setTimeout(() => { if (socket === ws) connect() }, retry)
      retry = Math.min(retry * 2, 30_000)
    }
    // A sleeping laptop leaves a socket that looks open and delivers nothing.
    const ping = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return
      ws.send('ping')
      pong ??= setTimeout(() => end(), PONG_WAIT_MS)
    }, PING_MS)
    ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'hello', token: token(), role: 'web', v: PROTOCOL } satisfies ClientFrame)))
    ws.addEventListener('message', event => {
      if (ended) return
      if (event.data === 'pong') { clearTimeout(pong); pong = undefined; return }
      const frame: ServerFrame = JSON.parse(event.data)
      if (frame.type === 'ready') retry = 1000
      received(frame)
    })
    ws.addEventListener('close', event => end(event.code))
  }

  return {
    connect,
    stop(): void {
      const old = socket
      socket = null
      old?.close()
    },
  }
}
