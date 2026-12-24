import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const out = '../server/public'
// Pictures of your own in avatars/ replace the built-in characters.
const custom = Object.fromEntries((existsSync('avatars') ? readdirSync('avatars') : []).flatMap(file => {
  const match = file.match(/^(claude|codex|antigravity)\.(svg|png)$/)
  return match ? [[match[1], file]] : []
}))
rmSync(`${out}/avatars`, { recursive: true, force: true })
if (Object.keys(custom).length) mkdirSync(`${out}/avatars`, { recursive: true })
for (const file of Object.values(custom)) copyFileSync(`avatars/${file}`, `${out}/avatars/${file}`)

// The number of this page: the same sources give the same one. An open page compares it with /build.json to learn that there is a newer one.
const inside = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => `${entry.parentPath}/${entry.name}`)
const sources = ['build.mjs', 'index.html', '_headers', 'manifest.webmanifest', ...['src', 'icons', '../shared'].flatMap(inside), ...Object.values(custom).map(file => `avatars/${file}`)]
  // What a Mac or an editor leaves in a folder would change it for nothing.
  .filter(file => !/\/\.[^/]*$/.test(file)).sort()
const hash = createHash('sha256')
for (const file of sources) hash.update(`${file}\0`).update(createHash('sha256').update(readFileSync(file)).digest())
const id = hash.digest('hex').slice(0, 16)

await build({
  // It would otherwise go by the folder this script was started from.
  absWorkingDir: process.cwd(),
  entryPoints: ['src/main.ts'], outfile: `${out}/app.js`, bundle: true, format: 'esm', target: 'es2023', minify: true, logLevel: 'warning',
  define: { CUSTOM_AVATARS: JSON.stringify(custom), BUILD: JSON.stringify(id) },
})
for (const [from, to] of [['index.html', 'index.html'], ['src/styles.css', 'styles.css'], ['_headers', '_headers'], ['manifest.webmanifest', 'manifest.webmanifest']]) {
  copyFileSync(from, `${out}/${to}`)
}
rmSync(`${out}/icons`, { recursive: true, force: true })
cpSync('icons', `${out}/icons`, { recursive: true, filter: file => !file.endsWith('.DS_Store') })
writeFileSync(`${out}/build.json`, JSON.stringify({ build: id }))
