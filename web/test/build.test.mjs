// The whole build, in a copy of the sources: what the server gets, and when its number changes.
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'

const web = fileURLToPath(new URL('..', import.meta.url))
let root, out
const build = () => {
  // Started from elsewhere, so that a mistake about folders cannot reach the real server/public.
  execFileSync(process.execPath, [join(root, 'web/build.mjs')], { cwd: root })
  return JSON.parse(readFileSync(join(out, 'build.json'), 'utf8')).build
}
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'agentmessage-build-'))
  out = join(root, 'server/public')
  cpSync(web, join(root, 'web'), { recursive: true, filter: from => !from.includes('node_modules') })
  cpSync(join(web, '../shared'), join(root, 'shared'), { recursive: true })
  cpSync(join(web, '../tsconfig.base.json'), join(root, 'tsconfig.base.json'))
  symlinkSync(join(web, 'node_modules'), join(root, 'web/node_modules'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

it('numbers the page by its sources', () => {
  const first = build()
  expect(first).toMatch(/^[0-9a-f]{16}$/)
  expect(readFileSync(join(out, 'app.js'), 'utf8')).toContain(first)
  expect(build()).toBe(first)
  const seen = new Set([first])
  for (const file of ['web/src/styles.css', 'web/index.html', 'shared/protocol.ts', 'web/manifest.webmanifest']) {
    appendFileSync(join(root, file), '\n')
    seen.add(build())
  }
  expect(seen.size).toBe(5)
})

it('brings the manifest and every picture it and the page name', () => {
  build()
  const manifest = JSON.parse(readFileSync(join(out, 'manifest.webmanifest'), 'utf8'))
  expect(manifest).toMatchObject({ name: 'agentmessage', start_url: '/', display: 'standalone' })
  for (const { src, sizes, type } of manifest.icons) {
    const png = readFileSync(join(out, src))
    expect([type, `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`]).toEqual(['image/png', sizes])
  }
  const page = readFileSync(join(out, 'index.html'), 'utf8')
  const linked = [...page.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(m => m[1])
  expect(linked).toContain('/manifest.webmanifest')
  for (const path of linked) expect([path, existsSync(join(out, path))]).toEqual([path, true])
  // The policy of the page allows only its own files.
  expect(page).not.toMatch(/<style|\sstyle=|<script(?! type="module" src="\/app\.js")/)
})
