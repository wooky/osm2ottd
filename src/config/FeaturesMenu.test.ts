import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it } from 'vitest'
import { FEATURES } from '../state/features'
import { Selection } from '../state/selection.svelte'
import WithSelection from '../test/WithSelection.svelte'
import FeaturesMenu from './FeaturesMenu.svelte'

function setup(props: Record<string, unknown> = {}) {
  const selection = new Selection()
  render(WithSelection, { selection, component: FeaturesMenu, componentProps: props })
  return selection
}

const toggle = () => screen.getByRole('button', { name: /^Features/ })
const checkbox = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name })

describe('FeaturesMenu', () => {
  it('summarises the enabled features and starts closed', () => {
    setup()
    expect(toggle()).toHaveTextContent('Features: 3 of 4')
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('opens a checklist with the spec defaults', async () => {
    setup()
    await fireEvent.click(toggle())
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(checkbox(/Cities and towns/).checked).toBe(true)
    expect(checkbox(/Major roads/).checked).toBe(true)
    expect(checkbox(/Water/).checked).toBe(true)
    expect(checkbox(/Forests/).checked).toBe(false)
    expect(checkbox(/Include villages/).checked).toBe(false)
    expect(checkbox(/Include secondary roads/).checked).toBe(false)
  })

  it('toggles features and updates the summary', async () => {
    const selection = setup()
    await fireEvent.click(toggle())
    await fireEvent.click(checkbox(/Forests/))
    expect(selection.features.forests.enabled).toBe(true)
    expect(toggle()).toHaveTextContent('Features: 4 of 4')
    await fireEvent.click(checkbox(/Water/))
    expect(selection.features.water.enabled).toBe(false)
    expect(toggle()).toHaveTextContent('Features: 3 of 4')
  })

  it('sets sub-options, and disables them while their feature is off', async () => {
    const selection = setup()
    await fireEvent.click(toggle())
    await fireEvent.click(checkbox(/Include villages/))
    expect(selection.features.towns.options.includeVillages).toBe(true)

    await fireEvent.click(checkbox(/Cities and towns/))
    expect(checkbox(/Include villages/).disabled).toBe(true)
    await fireEvent.click(checkbox(/Cities and towns/))
    expect(checkbox(/Include villages/).disabled).toBe(false)
    expect(checkbox(/Include villages/).checked).toBe(true)
  })

  it('shows unsupported features as disabled and "coming soon"', async () => {
    const features = FEATURES.map((f) => (f.id === 'water' ? { ...f, supported: false } : f))
    setup({ features })
    expect(toggle()).toHaveTextContent('Features: 2 of 4')
    await fireEvent.click(toggle())
    const water = checkbox(/Water/)
    expect(water.disabled).toBe(true)
    expect(water.checked).toBe(false)
    expect(water.closest('label')).toHaveTextContent('coming soon')
  })

  it('closes on Escape, returning focus to the button', async () => {
    setup()
    await fireEvent.click(toggle())
    await fireEvent.keyDown(checkbox(/Forests/), { key: 'Escape' })
    expect(screen.queryByRole('group')).toBeNull()
    expect(document.activeElement).toBe(toggle())
  })

  it('closes on a click outside, but not on a click inside', async () => {
    setup()
    await fireEvent.click(toggle())
    await fireEvent.pointerDown(checkbox(/Forests/))
    expect(screen.queryByRole('group')).not.toBeNull()
    await fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('group')).toBeNull()
  })
})
