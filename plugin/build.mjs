// Bundles each entry into one file, so installing the plugin needs no npm install.
import { build } from 'esbuild'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const result = await build({
  entryPoints: ['mcp', 'waiter', 'guard', 'status', 'work', 'shared', 'hook'].map(n => `src/${n}.ts`).filter(f => existsSync(f)),
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
  metafile: true,
})

// The bundles carry other people's code, so their licence texts travel with them.
const folders = new Set(Object.keys(result.metafile.inputs).flatMap(path => {
  const match = path.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)
  return match ? [match[1]] : []
}))
const notices = [...folders].map(folder => {
  const { name, version, license } = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'))
  const file = readdirSync(folder).find(f => /^licen[cs]e/i.test(f))
  const text = file ? readFileSync(`${folder}/${file}`, 'utf8').trim() : `Licence: ${license}`
  return `${name} ${version} (${license})\n\n${text}\n`
}).sort()
writeFileSync('dist/THIRD_PARTY_LICENSES.txt', notices.join(`\n${'-'.repeat(72)}\n\n`))
