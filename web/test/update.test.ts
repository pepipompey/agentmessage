// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createUpdater } from '../src/update'

let served: () => Response, busy = false, visible = 'visible'
// A new one each time: the updaters of earlier tests still listen.
let reload = vi.fn()
const fetched = vi.fn(async (_path: string, _init?: RequestInit) => served())
Object.defineProperty(document, 'visibilityState', { get: () => visible })

beforeEach(() => {
  vi.clearAllMocks()
  reload = vi.fn()
  sessionStorage.clear()
  busy = false
  visible = 'visible'
  served = () => Response.json({ build: 'new' })
  vi.stubGlobal('BUILD', 'old')
  vi.stubGlobal('fetch', fetched)
})
afterEach(() => vi.unstubAllGlobals())
const make = () => createUpdater(() => busy, reload)

it('reloads when the server has a newer page, once for each', async () => {
  await make().check()
  expect([reload.mock.calls.length, fetched.mock.calls[0]]).toEqual([1, ['/build.json', { cache: 'no-store' }]])
  // Reloaded, and still the old page: something on the way keeps it.
  await make().check()
  expect(reload).toHaveBeenCalledTimes(1)
  served = () => Response.json({ build: 'newer' })
  await make().check()
  expect(reload).toHaveBeenCalledTimes(2)
})

it('leaves the page alone when it is the same, or the server does not say', async () => {
  for (const answer of [() => Response.json({ build: 'old' }), () => new Response('', { status: 404 }), () => new Response('<html>'), () => Response.json({}), () => Response.json(null)]) {
    served = answer
    await make().check()
  }
  fetched.mockRejectedValueOnce(new Error())
  await make().check()
  expect(reload).not.toHaveBeenCalled()
})

it('waits while something is being written, until nobody looks', async () => {
  busy = true
  await make().check()
  busy = false
  expect(reload).not.toHaveBeenCalled()
  document.dispatchEvent(new Event('visibilitychange'))
  expect(reload).not.toHaveBeenCalled()
  visible = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  expect(reload).toHaveBeenCalledTimes(1)
})

it('does nothing on a page built without a number', async () => {
  vi.stubGlobal('BUILD', undefined)
  await make().check()
  expect(fetched).not.toHaveBeenCalled()
})
