import type { Selection } from './selection.svelte'
import { decodeSelection, encodeSelection } from './url'

/** Wait this long after the last change before rewriting the URL. */
export const URL_WRITE_DELAY_MS = 300

/** Apply any selection in the current URL to `selection`. */
export function restoreFromUrl(selection: Selection, location: Location = window.location): void {
  // A one-off read, not reactive state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  selection.restore(decodeSelection(new URLSearchParams(location.search)))
}

/**
 * Keep the URL's query string in step with `selection`. Must be called while a component is
 * being initialized. Uses replaceState, so selection changes don't fill the browser history,
 * and keeps any query parameters that aren't the app's.
 */
export function syncToUrl(selection: Selection): void {
  $effect(() => {
    const snapshot = selection.snapshot
    // Re-running the effect clears the previous timer, so only the last change is written.
    const timer = setTimeout(() => {
      // Built and thrown away on each write, not reactive state.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity
      const params = encodeSelection(snapshot, new URLSearchParams(window.location.search))
      const url = `${window.location.pathname}?${params}${window.location.hash}`
      window.history.replaceState(window.history.state, '', url)
    }, URL_WRITE_DELAY_MS)
    return () => clearTimeout(timer)
  })
}
