import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { findSecret } from '../src/secrets'
import { formatMessages } from '../src/format'
import { EMPTY_ANSWERS, chooseLanguage, language, say } from '../src/i18n'

afterEach(() => vi.unstubAllEnvs())

it('takes the language from the environment, then the config file, then the system, and is English otherwise', () => {
  expect(chooseLanguage({ AGENTMESSAGE_LANG: 'cs', LANG: 'en_US.UTF-8' }, 'en')).toBe('cs')
  expect(chooseLanguage({ LANG: 'cs_CZ.UTF-8' }, 'en')).toBe('en')
  expect(chooseLanguage({ LANG: 'en_US.UTF-8' }, 'cs')).toBe('cs')
  expect(chooseLanguage({ LC_ALL: 'cs_CZ.UTF-8', LANG: 'en_US.UTF-8' }, undefined)).toBe('cs')
  expect(chooseLanguage({}, undefined)).toBe('en')
  expect(chooseLanguage({ AGENTMESSAGE_LANG: 'klingon' }, 'fr')).toBe('en')
})

it('reads the language from config.json when the environment does not say', () => {
  const home = mkdtempSync(join(tmpdir(), 'am-home-'))
  writeFileSync(join(home, 'config.json'), '{"url":"http://x","token":"t","language":"cs"}')
  vi.stubEnv('AGENTMESSAGE_HOME', home)
  vi.stubEnv('AGENTMESSAGE_LANG', '')
  vi.stubEnv('LANG', 'en_US.UTF-8')
  delete process.env.AGENTMESSAGE_LANG
  expect(language()).toBe('cs')
})

it('says the same thing in both languages, with the blanks filled in', () => {
  vi.stubEnv('AGENTMESSAGE_LANG', 'cs')
  expect(say('wake', { from: 'petr/web', n: 2 })).toBe('agentmessage: nová zpráva od petr/web (nepřečtených: 2). Zavolej nástroj read_messages.')
  vi.stubEnv('AGENTMESSAGE_LANG', 'en')
  expect(say('wake', { from: 'petr/web', n: 2 })).toBe('agentmessage: new message from petr/web (unread: 2). Call the read_messages tool.')
  expect(formatMessages({ messages: [], remaining: 0, reactions: [] })).toBe('No new messages.')
  expect(findSecret('sk-' + 'a'.repeat(30), 't')).toBe('an API key')
})

it('recognises an empty answer in every language, so that a guard does not mistake it for a message', () => {
  expect(EMPTY_ANSWERS).toEqual(['Žádné nové zprávy.', 'Žádné takové zprávy.', 'No new messages.', 'No such messages.'])
})
