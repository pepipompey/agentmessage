import { expect, it } from 'vitest'
import { findSecret } from '../src/secrets'

const OWN_TOKEN = 'own-token-0123456789abcdef'

it.each([
  '-----BEGIN RSA PRIVATE KEY-----',
  '-----BEGIN OPENSSH PRIVATE KEY-----',
  'sk-' + 'a'.repeat(30),
  'ghp_' + 'a'.repeat(36),
  'AKIA' + 'A'.repeat(16),
  'AIza' + 'a'.repeat(35),
  'DB_PASSWORD=supersecret123',
  'CLOUDFLARE_API_TOKEN="abcdefgh12345678"',
  'password=hunter2hunter2',
  'eyJ' + 'a'.repeat(20) + '.' + 'b'.repeat(20) + '.' + 'c'.repeat(20),
  'x ' + OWN_TOKEN,
  'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG',
])('stops %s', text => {
  expect(findSecret(text, OWN_TOKEN)).not.toBeNull()
})

it.each([
  'Endpoint /token vrací nový tvar',
  'Přidej do typu pole token: string',
  'V .env je potřeba DB_PASSWORD, hodnotu ti pošle Anna jinudy',
  'Task-list-refactoring-and-cleanup-is-done',
  'const token = await getToken()',
  'nastavuje se apiKey = config.apiKey2 z prostředí',
])('lets through: %s', text => {
  expect(findSecret(text, OWN_TOKEN)).toBeNull()
})
