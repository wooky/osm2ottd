import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryStore } from '../cache/store'
import { Generation } from '../generate/generation.svelte'
import { Selection } from '../state/selection.svelte'
import WithSelection from '../test/WithSelection.svelte'
import GenerateButton, { GENERATE_OPTIONS } from './GenerateButton.svelte'

function setup(selection: Selection, props: Record<string, unknown> = {}) {
  const onGenerate = vi.fn()
  render(WithSelection, {
    selection,
    component: GenerateButton,
    componentProps: { onGenerate, ...props },
  })
  return onGenerate
}

function placed() {
  const selection = new Selection()
  selection.initialize({ north: 60, south: 35, east: 30, west: -10 })
  return selection
}

const toggle = () => screen.getByRole('button', { name: 'Generate' })
const item = (name: RegExp) => screen.getByRole('menuitem', { name })

describe('GenerateButton', () => {
  it('is disabled, with the reason, until the box is placed', async () => {
    const selection = new Selection()
    setup(selection)
    expect(toggle()).toBeDisabled()
    expect(toggle()).toHaveAttribute('title', expect.stringMatching(/Place the selection box/))

    selection.initialize({ north: 60, south: 35, east: 30, west: -10 })
    await vi.waitFor(() => expect(toggle()).toBeEnabled())
    expect(toggle()).not.toHaveAttribute('title')
  })

  it('opens a menu with the three outputs', async () => {
    setup(placed())
    expect(screen.queryByRole('menu')).toBeNull()
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')

    await fireEvent.click(toggle())
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    const items = screen.getAllByRole('menuitem')
    expect(items.map((i) => i.querySelector('.label')?.textContent?.trim())).toEqual([
      'Generate heightmap',
      'Generate town JSON',
      'Generate scenario',
    ])
    expect(item(/^Generate heightmap/)).toBeEnabled()
    expect(item(/^Generate town JSON/)).toBeEnabled()
    expect(item(/^Generate scenario/)).toBeEnabled()
    expect(item(/^Generate heightmap/)).toHaveFocus()
  })

  it('sends the request for the current selection and closes', async () => {
    const selection = placed()
    selection.setDimensions(1024, 512)
    const onGenerate = setup(selection)

    await fireEvent.click(toggle())
    await fireEvent.click(item(/^Generate heightmap/))
    expect(onGenerate).toHaveBeenCalledOnce()
    const [kind, request] = onGenerate.mock.calls[0]
    expect(kind).toBe('heightmap')
    expect(request.map).toEqual({ width: 1024, height: 512 })
    expect(request.bounds).toEqual(selection.bounds)
    expect(Object.keys(request.features)).toEqual(['towns', 'roads', 'water'])
    expect(screen.queryByRole('menu')).toBeNull()
    expect(toggle()).toHaveFocus()
  })

  it('starts a scenario, which needs no feature', async () => {
    const selection = placed()
    for (const id of ['towns', 'roads', 'water'] as const) selection.toggleFeature(id)
    const onGenerate = setup(selection)
    await fireEvent.click(toggle())
    await fireEvent.click(item(/^Generate scenario/))
    expect(onGenerate.mock.calls[0][0]).toBe('scenario')
    expect(onGenerate.mock.calls[0][1].features).toEqual({})
  })

  it('shows an output not built yet as coming soon', async () => {
    const options = GENERATE_OPTIONS.map((o) => ({ ...o, supported: o.kind !== 'scenario' }))
    setup(placed(), { options })
    await fireEvent.click(toggle())
    expect(item(/^Generate scenario/)).toBeDisabled()
    expect(item(/^Generate scenario/)).toHaveTextContent(/coming soon/)
  })

  it('moves between enabled items with the arrow keys and closes on Escape', async () => {
    const options = GENERATE_OPTIONS.map((o) => ({ ...o, supported: o.kind !== 'towns' }))
    setup(placed(), { options })
    await fireEvent.keyDown(toggle(), { key: 'ArrowDown' })
    await vi.waitFor(() => expect(item(/^Generate heightmap/)).toHaveFocus())
    await fireEvent.keyDown(item(/^Generate heightmap/), { key: 'ArrowDown' })
    expect(item(/^Generate scenario/)).toHaveFocus()
    // Past the last item, focus wraps round to the first.
    await fireEvent.keyDown(item(/^Generate scenario/), { key: 'ArrowDown' })
    expect(item(/^Generate heightmap/)).toHaveFocus()
    await fireEvent.keyDown(item(/^Generate heightmap/), { key: 'ArrowUp' })
    expect(item(/^Generate scenario/)).toHaveFocus()
    await fireEvent.keyDown(item(/^Generate scenario/), { key: 'Home' })
    expect(item(/^Generate heightmap/)).toHaveFocus()
    await fireEvent.keyDown(item(/^Generate heightmap/), { key: 'End' })
    expect(item(/^Generate scenario/)).toHaveFocus()

    await fireEvent.keyDown(item(/^Generate scenario/), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(toggle()).toHaveFocus()
  })

  it('offers town JSON only while the Towns feature is on', async () => {
    const options = GENERATE_OPTIONS.map((o) => ({ ...o, supported: true }))
    const selection = placed()
    setup(selection, { options })
    await fireEvent.click(toggle())
    expect(item(/^Generate town JSON/)).toBeEnabled()

    selection.toggleFeature('towns')
    await vi.waitFor(() => expect(item(/^Generate town JSON/)).toBeDisabled())
    expect(item(/^Generate town JSON/)).toHaveTextContent(
      /turn on Cities and towns in Scenario settings/,
    )
    expect(item(/^Generate heightmap/)).toBeEnabled()
    expect(item(/^Generate scenario/)).toBeEnabled()
  })

  it('closes when clicking outside', async () => {
    setup(placed())
    await fireEvent.click(toggle())
    await fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('starts a heightmap or town run by default', async () => {
    const selection = placed()
    const generation = new Generation({ startRun: () => ({ answer: vi.fn(), cancel: vi.fn() }) })
    const start = vi.spyOn(generation, 'start')
    render(WithSelection, { selection, generation, component: GenerateButton })
    await fireEvent.click(toggle())
    await fireEvent.click(item(/^Generate heightmap/))
    expect(start).toHaveBeenCalledOnce()
    expect(start.mock.calls[0][0]).toBe('heightmap')
    expect(start.mock.calls[0][1].bounds).toEqual(selection.bounds)
    generation.cancel()
    await fireEvent.click(toggle())
    await fireEvent.click(item(/^Generate town JSON/))
    expect(start.mock.calls[1][0]).toBe('towns')
  })

  describe('the download cache', () => {
    async function filled() {
      const cache = createMemoryStore()
      await cache.put('terrarium:1/2/3', 'terrarium', new ArrayBuffer(4_200_000))
      await cache.put('query:x', 'query', 'x'.repeat(100_000))
      return cache
    }

    it('shows its size and clears it', async () => {
      const cache = await filled()
      setup(placed(), { cache, storage: {} })
      await fireEvent.click(toggle())
      expect(await screen.findByText('Cached downloads: 4.3 MB')).toBeInTheDocument()
      // Without persist(), no Keep.
      expect(screen.queryByRole('menuitem', { name: 'Keep' })).toBeNull()
      await fireEvent.click(item(/^Clear$/))
      expect(await screen.findByText('Cached downloads: 0 MB')).toBeInTheDocument()
      expect(await cache.usage()).toBe(0)
      expect(item(/^Clear$/)).toBeDisabled()
      // The menu stays open.
      expect(screen.getByRole('menu')).toBeInTheDocument()
    })

    it('can’t be cleared during a run', async () => {
      const cache = await filled()
      const generation = new Generation({
        startRun: () => ({ answer: vi.fn(), cancel: vi.fn() }),
      })
      const selection = placed()
      render(WithSelection, {
        selection,
        generation,
        component: GenerateButton,
        componentProps: { cache, storage: {} },
      })
      generation.start('heightmap', {} as never)
      await fireEvent.click(toggle())
      await screen.findByText('Cached downloads: 4.3 MB')
      expect(item(/^Clear$/)).toBeDisabled()
      expect(item(/^Clear$/)).toHaveAttribute('title', 'Not while generating')
      expect(await cache.usage()).toBeGreaterThan(0)
      generation.cancel()
    })

    it('asks the browser to keep it, and says when it is kept', async () => {
      let granted = false
      const storage = {
        persisted: vi.fn(async () => granted),
        persist: vi.fn(async () => granted),
      }
      setup(placed(), { cache: await filled(), storage })
      await fireEvent.click(toggle())
      await screen.findByText('Cached downloads: 4.3 MB')
      // Refused: Keep stays.
      await fireEvent.click(item(/^Keep$/))
      expect(storage.persist).toHaveBeenCalledOnce()
      expect(item(/^Keep$/)).toBeInTheDocument()
      granted = true
      await fireEvent.click(item(/^Keep$/))
      expect(await screen.findByText('Kept')).toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Keep' })).toBeNull()
    })

    it('shows Kept when the browser already keeps it', async () => {
      const storage = { persisted: async () => true, persist: async () => true }
      setup(placed(), { cache: await filled(), storage })
      await fireEvent.click(toggle())
      expect(await screen.findByText('Kept')).toBeInTheDocument()
    })

    it('is left out without a cache', async () => {
      setup(placed(), { cache: null })
      await fireEvent.click(toggle())
      expect(screen.queryByText(/Cached downloads/)).toBeNull()
    })
  })
})
