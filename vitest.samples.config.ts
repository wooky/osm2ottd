/// <reference types="vitest/config" />
/**
 * Runs the Phase 9 sample regions (src/dev/samples.sample.ts) with `npm run samples`. Kept apart
 * from `npm test`: it downloads real data and takes minutes.
 */
import { defineConfig } from 'vite'

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('samples') },
  test: {
    environment: 'node',
    include: ['src/dev/**/*.sample.ts'],
  },
})
