import { defineConfig } from 'vitest/config'

// The stylesheet is read as text by a test, so Vitest must not skip it.
export default defineConfig({ test: { css: { include: [/styles\.css/] } } })
