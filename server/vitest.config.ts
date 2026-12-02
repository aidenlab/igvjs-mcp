import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

// Runs inside workerd with the Worker and its Durable Object from wrangler.toml.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.toml' },
      // VERSION: what a deploy stamps from git (scripts/version.mjs).
      // ACK_TIMEOUT_MS: the wait for a Viewer's ack, 15 s when deployed, kept short here.
      // ENCODE_API_KEY: empty, so a key in a local .dev.vars cannot turn the ENCODE clone on here; the clone tests pass their own.
      miniflare: { bindings: { SESSION_HMAC_SECRET: 'test-session-hmac-secret', ACK_TIMEOUT_MS: 300, VERSION: 'main (d4e5f6a)', ENCODE_API_KEY: '' } },
    }),
  ],
  test: {
    name: 'server',
    include: ['test/**/*.test.ts'],
  },
})
