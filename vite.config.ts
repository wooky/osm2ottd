/// <reference types="vitest/config" />
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { svelteTesting } from '@testing-library/svelte/vite'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as {
  version: string
}

// https://vite.dev/config/
export default defineConfig({
  // Relative asset URLs, so the build works under GitHub Pages' /osm2ottd/ path (or any other).
  base: './',
  // svelteTesting only acts under Vitest: browser resolution for Svelte, plus DOM cleanup after each test.
  plugins: [svelte(), svelteTesting()],
  // Written into each heightmap's metadata.
  define: { __APP_VERSION__: JSON.stringify(version) },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.ts'],
  },
})
