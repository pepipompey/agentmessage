// Makes a token for each person, stores them on the deployed server and writes your own config. Prints no token.
// node scripts/setup.mjs --name <worker> --url <https://...> [--account <id>] [--lang cs|en] <you> [others...]
// Later, a file with everything one of the others needs to join:
// node scripts/setup.mjs --invite <name> [--url <https://...>] [--lang cs|en]
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { writeInvitation } from './invite.mjs'

const usage = () => {
  console.error('Usage: node scripts/setup.mjs --name <worker> --url <https://address> [--account <id>] [--lang cs|en] <you> [others...]\n       node scripts/setup.mjs --invite <name> [--url <https://address>] [--lang cs|en]')
  process.exit(1)
}

let values, people
try {
  ({ values, positionals: people } = parseArgs({
    options: { name: { type: 'string' }, url: { type: 'string' }, account: { type: 'string' }, lang: { type: 'string' }, invite: { type: 'string' } },
    allowPositionals: true,
  }))
} catch {
  usage()
}
const { name, url, account, lang, invite } = values
if (lang !== undefined && !['cs', 'en'].includes(lang)) usage()
const isPerson = text => /^[a-z0-9._-]{1,64}$/.test(text)
if (url !== undefined && !url.startsWith('https://')) usage()
if (invite === undefined) {
  if (!/^[a-z0-9-]{1,63}$/.test(name ?? '') || !url) usage()
  if (!people.length || !people.every(isPerson)) usage()
} else if (!isPerson(invite) || people.length || name !== undefined || account !== undefined) usage()

const fail = message => {
  console.error(message)
  process.exit(1)
}

/** Null when the file is not there. Node's own message about broken JSON quotes it, and it holds tokens. */
const readJson = path => {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    fail(`${path} cannot be read or is not valid JSON.`)
  }
}

/** Readable by this user only, also when the file was already there. */
const writePrivate = (path, value) => {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
  chmodSync(path, 0o600)
}

const tokensFile = '.tokens.json'
const tokens = readJson(tokensFile) ?? {}
const home = process.env.AGENTMESSAGE_HOME || join(homedir(), '.agentmessage')
const config = join(home, 'config.json')

if (invite !== undefined) {
  if (!Object.hasOwn(tokens, invite)) fail(`${invite} has no token in ${tokensFile}. Run the setup with that name first, then invite.`)
  const mine = readJson(config)
  // My address will do only when my own token belongs to the same server.
  const address = url ?? (mine && Object.values(tokens).includes(mine.token) ? mine.url : undefined)
  if (!address) fail('I cannot tell which server the invitation is for. Add --url <https://address>.')
  const language = lang ?? (mine?.language === 'cs' ? 'cs' : 'en')
  const file = writeInvitation({ person: invite, url: address, token: tokens[invite], lang, language })
  console.log(`${file}\nIt holds a token, which works like a password. Send it through a password manager, not by e-mail or chat, and then delete it.`)
  process.exit()
}

// Tokens already handed out stay valid: only people without one get a new one.
for (const person of people) tokens[person] ??= randomBytes(32).toString('base64url')
writePrivate(tokensFile, tokens)

const fake = process.env.AGENTMESSAGE_WRANGLER
const server = fileURLToPath(new URL('../server', import.meta.url))
const [command, prefix] = fake ? [process.execPath, [fake]] : ['pnpm', ['--dir', server, 'exec', 'wrangler']]
const stored = spawnSync(command, [...prefix, 'secret', 'put', 'TOKENS', '--name', name], {
  input: JSON.stringify(tokens),
  stdio: ['pipe', 'inherit', 'inherit'],
  env: account ? { ...process.env, CLOUDFLARE_ACCOUNT_ID: account } : process.env,
  shell: !fake && process.platform === 'win32',
})
if (stored.status !== 0) fail('Could not store the tokens on the server.')

if (!existsSync(config)) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  writePrivate(config, { url, token: tokens[people[0]], ...(lang && { language: lang }) })
  console.log(`Your configuration is in ${config}.`)
} else {
  console.log(`${config} already exists; I left it alone.`)
  if (!Object.values(tokens).includes(readJson(config)?.token)) {
    console.log('The token in it is not valid on this server, though. Replace it with yours from .tokens.json.')
  }
}
console.log(`The tokens of the others are in ${tokensFile}. Send each person only their own, ideally through a password manager.
node scripts/setup.mjs --invite <name> writes a file with everything one of them needs.`)
