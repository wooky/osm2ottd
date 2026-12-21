import { fireEvent, render, screen } from '@testing-library/svelte'
import { tick } from 'svelte'
import { describe, expect, it } from 'vitest'
import { toMercator, type Bounds } from '../geo/mercator'
import { Selection } from '../state/selection.svelte'
import WithSelection from '../test/WithSelection.svelte'
import ConfigBar from './ConfigBar.svelte'

const view: Bounds = { north: 60, south: 35, east: 30, west: -10 }

function setup() {
  const selection = new Selection()
  selection.initialize(view)
  render(WithSelection, { selection, component: ConfigBar })
  return selection
}

const aspectOf = (b: Bounds) => {
  const r = toMercator(b)
  return (r.right - r.left) / (r.bottom - r.top)
}

describe('ConfigBar', () => {
  it('shows the current map size and offers every OpenTTD size', () => {
    setup()
    const width = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Map width' })
    const height = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Map height' })
    expect(width.value).toBe('256')
    expect(height.value).toBe('256')
    expect([...width.options].map((o) => o.value)).toEqual([
      '64',
      '128',
      '256',
      '512',
      '1024',
      '2048',
      '4096',
    ])
  })

  it('reshapes the box when the width or height changes', async () => {
    const selection = setup()
    await fireEvent.change(screen.getByRole('combobox', { name: 'Map width' }), {
      target: { value: '1024' },
    })
    expect([selection.width, selection.height]).toEqual([1024, 256])
    expect(aspectOf(selection.bounds!)).toBeCloseTo(4, 9)

    await fireEvent.change(screen.getByRole('combobox', { name: 'Map height' }), {
      target: { value: '2048' },
    })
    expect([selection.width, selection.height]).toEqual([1024, 2048])
    expect(aspectOf(selection.bounds!)).toBeCloseTo(0.5, 9)
  })

  it('reflects size changes made elsewhere', async () => {
    const selection = setup()
    selection.setDimensions(64, 4096)
    await tick()
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Map width' }).value).toBe('64')
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Map height' }).value).toBe(
      '4096',
    )
  })

  it('turns the grid on and off', async () => {
    const selection = setup()
    const grid = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Grid' })
    expect(grid.checked).toBe(true)
    await fireEvent.click(grid)
    expect(selection.display.grid).toBe(false)
    await fireEvent.click(grid)
    expect(selection.display.grid).toBe(true)
  })

  it('turns accurate coastlines on and off, off by default', async () => {
    const selection = setup()
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Accurate coastlines' })
    expect(box.checked).toBe(false)
    await fireEvent.click(box)
    expect(selection.accurateCoastlines).toBe(true)
    await fireEvent.click(box)
    expect(selection.accurateCoastlines).toBe(false)
  })

  it('sets the start year, 1950 by default, and puts back years OpenTTD cannot use', async () => {
    const selection = setup()
    const year = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Start year' })
    expect(year.value).toBe('1950')
    await fireEvent.change(year, { target: { value: '1925' } })
    expect(selection.startYear).toBe(1925)
    for (const bad of ['-5', '1930.5', '']) {
      await fireEvent.change(year, { target: { value: bad } })
      expect(selection.startYear).toBe(1925)
      expect(year.value).toBe('1925')
    }
  })

  it('turns the orientation with the Rotate button and shows the axes', async () => {
    const selection = setup()
    const button = screen.getByRole('button', { name: /Rotate/ })
    expect(button.textContent).toContain('x west, y south')
    await fireEvent.click(button)
    expect(selection.orientation).toBe(1)
    expect(button.textContent).toContain('x north, y west')
    for (let i = 0; i < 3; i++) await fireEvent.click(button)
    expect(selection.orientation).toBe(0)
  })
})
