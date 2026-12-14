import { build } from 'esbuild'
import { copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const out = '../server/public'
await build({ entryPoints: ['src/main.ts'], outfile: `${out}/app.js`, bundle: true, format: 'esm', target: 'es2023', minify: true, logLevel: 'warning' })
for (const [from, to] of [['index.html', 'index.html'], ['src/styles.css', 'styles.css'], ['_headers', '_headers']]) {
  copyFileSync(from, `${out}/${to}`)
}
