import { flushSync } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Selection } from './selection.svelte'
import { restoreFromUrl, syncToUrl, URL_WRITE_DELAY_MS } from './urlSync.svelte'

const view = { north: 60, south: 35, east: 30, west: -10 }

describe('URL sync', () => {
  let cleanup = () => {}

  beforeEach(() => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/?lang=nl#top')
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    window.history.replaceState(null, '', '/')
  })

  function startSync(selection: Selection) {
    cleanup = $effect.root(() => syncToUrl(selection))
    flushSync()
  }

  const query = () => new URLSearchParams(window.location.search)

  it('writes the selection after a pause, keeping other parameters and the hash', () => {
    const selection = new Selection()
    selection.initialize(view)
    startSync(selection)
    expect(query().has('box')).toBe(false)

    vi.advanceTimersByTime(URL_WRITE_DELAY_MS)
    expect(query().get('size')).toBe('256x256')
    expect(query().has('box')).toBe(true)
    expect(query().get('lang')).toBe('nl')
    expect(window.location.hash).toBe('#top')
  })

  it('writes only the last of several quick changes, without adding history entries', () => {
    const selection = new Selection()
    startSync(selection)
    vi.advanceTimersByTime(URL_WRITE_DELAY_MS)
    const replace = vi.spyOn(window.history, 'replaceState')
    const push = vi.spyOn(window.history, 'pushState')
    const length = window.history.length

    selection.setDimensions(512, 256)
    flushSync()
    vi.advanceTimersByTime(URL_WRITE_DELAY_MS / 2)
    selection.toggleFeature('forests')
    flushSync()
    vi.advanceTimersByTime(URL_WRITE_DELAY_MS)

    expect(replace).toHaveBeenCalledOnce()
    expect(push).not.toHaveBeenCalled()
    expect(window.history.length).toBe(length)
    expect(query().get('size')).toBe('512x256')
    expect(query().get('features')).toContain('forests')
  })

  it('restores a selection from the URL', () => {
    window.history.replaceState(null, '', '/?box=4,51.5,5.25,52.1&size=512x256&features=water')
    const selection = new Selection()
    restoreFromUrl(selection)
    expect([selection.width, selection.height]).toEqual([512, 256])
    expect(selection.bounds).not.toBeNull()
    expect(selection.features.water.enabled).toBe(true)
    expect(selection.features.towns.enabled).toBe(false)
  })
})
