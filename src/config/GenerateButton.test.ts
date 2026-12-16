import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import { Selection } from '../state/selection.svelte'
import WithSelection from '../test/WithSelection.svelte'
import GenerateButton from './GenerateButton.svelte'

function setup(selection: Selection) {
  const onGenerate = vi.fn()
  render(WithSelection, { selection, component: GenerateButton, componentProps: { onGenerate } })
  return onGenerate
}

const button = () => screen.getByRole('button', { name: 'Generate' })

describe('GenerateButton', () => {
  it('is disabled, with the reason, until the box is placed', async () => {
    const selection = new Selection()
    setup(selection)
    expect(button()).toBeDisabled()
    expect(button()).toHaveAttribute('title', expect.stringMatching(/Place the selection box/))

    selection.initialize({ north: 60, south: 35, east: 30, west: -10 })
    await vi.waitFor(() => expect(button()).toBeEnabled())
    expect(button()).not.toHaveAttribute('title')
  })

  it('sends the request for the current selection', async () => {
    const selection = new Selection()
    selection.initialize({ north: 60, south: 35, east: 30, west: -10 })
    selection.setDimensions(1024, 512)
    const onGenerate = setup(selection)

    await fireEvent.click(button())
    expect(onGenerate).toHaveBeenCalledOnce()
    const request = onGenerate.mock.calls[0][0]
    expect(request.map).toEqual({ width: 1024, height: 512 })
    expect(request.bounds).toEqual(selection.bounds)
    expect(Object.keys(request.features)).toEqual(['towns', 'roads', 'water'])
  })
})
