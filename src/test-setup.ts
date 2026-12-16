import '@testing-library/jest-dom/vitest'

// jsdom has no ResizeObserver; the map uses it to track its container size.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
