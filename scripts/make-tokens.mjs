// node scripts/make-tokens.mjs anna petr > .tokens.json
import { randomBytes } from 'node:crypto'

const people = process.argv.slice(2)
if (!people.length || !people.every(p => /^[a-z0-9._-]{1,64}$/.test(p))) {
  console.error('Použití: node scripts/make-tokens.mjs <jméno> [další...]  (malá písmena, číslice, . _ -)')
  process.exit(1)
}
console.log(JSON.stringify(Object.fromEntries(people.map(p => [p, randomBytes(32).toString('base64url')])), null, 2))
