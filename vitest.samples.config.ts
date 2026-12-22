/// <reference types="vitest/config" />
/**
 * Runs the development scripts in `src/dev/` (`npm run samples`, `testmaps`, `scenarios`, `houses`,
 * `industries`, `cellcheck`, `cachecheck` and `aridity`). Kept apart from `npm test`: they download real data and take minutes, or need an
 * OpenTTD checkout.
 */
import { defineConfig } from 'vite'

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('samples') },
  test: {
    environment: 'node',
    include: ['src/dev/**/*.sample.ts'],
  },
})
