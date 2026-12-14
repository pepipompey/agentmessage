import { build } from 'esbuild'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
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

await build({
  entryPoints: ['src/main.ts'], outfile: `${out}/app.js`, bundle: true, format: 'esm', target: 'es2023', minify: true, logLevel: 'warning',
  define: { CUSTOM_AVATARS: JSON.stringify(custom) },
})
for (const [from, to] of [['index.html', 'index.html'], ['src/styles.css', 'styles.css'], ['_headers', '_headers']]) {
  copyFileSync(from, `${out}/${to}`)
}
