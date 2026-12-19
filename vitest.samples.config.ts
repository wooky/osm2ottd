/// <reference types="vitest/config" />
/**
 * Runs the development scripts in `src/dev/` (`npm run samples`, `testmaps` and `scenarios`). Kept
 * apart from `npm test`: they download real data and take minutes.
 */
import { defineConfig } from 'vite'

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('samples') },
  test: {
    environment: 'node',
    include: ['src/dev/**/*.sample.ts'],
  },
})
