// Makes a token for each person, stores them on the deployed server and writes your own config. Prints no token.
// node scripts/setup.mjs --name <worker> --url <https://...> [--account <id>] [--lang cs|en] <you> [others...]
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const usage = () => {
  console.error('Usage: node scripts/setup.mjs --name <worker> --url <https://address> [--account <id>] [--lang cs|en] <you> [others...]')
  process.exit(1)
}

let values, people
try {
  ({ values, positionals: people } = parseArgs({
    options: { name: { type: 'string' }, url: { type: 'string' }, account: { type: 'string' }, lang: { type: 'string' } },
    allowPositionals: true,
  }))
} catch {
  usage()
}
const { name, url, account, lang } = values
if (lang !== undefined && !['cs', 'en'].includes(lang)) usage()
if (!/^[a-z0-9-]{1,63}$/.test(name ?? '') || !url?.startsWith('https://')) usage()
if (!people.length || !people.every(p => /^[a-z0-9._-]{1,64}$/.test(p))) usage()

/** Readable by this user only, also when the file was already there. */
const writePrivate = (path, value) => {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
  chmodSync(path, 0o600)
}

// Tokens already handed out stay valid: only people without one get a new one.
const tokensFile = '.tokens.json'
const tokens = existsSync(tokensFile) ? JSON.parse(readFileSync(tokensFile, 'utf8')) : {}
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
if (stored.status !== 0) {
  console.error('Could not store the tokens on the server.')
  process.exit(1)
}

const home = process.env.AGENTMESSAGE_HOME || join(homedir(), '.agentmessage')
const config = join(home, 'config.json')
if (!existsSync(config)) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  writePrivate(config, { url, token: tokens[people[0]], ...(lang && { language: lang }) })
  console.log(`Your configuration is in ${config}.`)
} else {
  console.log(`${config} already exists; I left it alone.`)
  if (!Object.values(tokens).includes(JSON.parse(readFileSync(config, 'utf8')).token)) {
    console.log('The token in it is not valid on this server, though. Replace it with yours from .tokens.json.')
  }
}
console.log(`The tokens of the others are in ${tokensFile}. Send each person only their own, ideally through a password manager.`)
