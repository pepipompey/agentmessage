import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const script = fileURLToPath(new URL('../../scripts/make-tokens.mjs', import.meta.url))
const run = (...people: string[]) => spawnSync(process.execPath, [script, ...people], { encoding: 'utf8' })

it('gives every person their own 32 random bytes', () => {
  const tokens = JSON.parse(run('anna', 'petr').stdout)
  expect(Object.keys(tokens)).toEqual(['anna', 'petr'])
  expect(Buffer.from(tokens.anna, 'base64url')).toHaveLength(32)
  expect(tokens.anna).not.toBe(tokens.petr)
  expect(JSON.parse(run('anna').stdout).anna).not.toBe(tokens.anna)
})

it('refuses names the server would not accept', () => {
  for (const people of [[], ['Anna'], ['a/b']]) {
    const result = run(...people)
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('Použití')
  }
})
