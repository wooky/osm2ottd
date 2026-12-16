import '@testing-library/jest-dom/vitest'

// jsdom has no ResizeObserver; the map uses it to track its container size.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// Leaflet only enables its SVG renderer (used for the selection box) if this method exists,
// and jsdom doesn't implement it. Leaflet reads it at import time, before any test file runs.
SVGSVGElement.prototype.createSVGRect ??= function () {
  return {} as DOMRect
}
