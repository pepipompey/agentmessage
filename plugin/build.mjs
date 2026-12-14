// Bundles each entry into one file, so installing the plugin needs no npm install.
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
await build({
  entryPoints: ['mcp', 'waiter', 'guard'].map(n => `src/${n}.ts`).filter(f => existsSync(f)),
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
})
