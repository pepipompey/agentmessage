import { defineConfig } from 'vitest/config'

// The tests check the Czech wording. English has its own tests, which set the language themselves.
export default defineConfig({ test: { env: { AGENTMESSAGE_LANG: 'cs' } } })
