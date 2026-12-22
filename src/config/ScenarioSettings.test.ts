import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it } from 'vitest'
import { FEATURES } from '../state/features'
import { Selection } from '../state/selection.svelte'
import WithSelection from '../test/WithSelection.svelte'
import ScenarioSettings from './ScenarioSettings.svelte'

function setup(props: Record<string, unknown> = {}) {
  const selection = new Selection()
  render(WithSelection, { selection, component: ScenarioSettings, componentProps: props })
  return selection
}

const toggle = () => screen.getByRole('button', { name: /^Scenario settings/ })
const summary = () => screen.getByText(/^Features: \d of \d$/)
const checkbox = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name })

describe('ScenarioSettings', () => {
  it('starts closed', () => {
    setup()
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name: 'Scenario settings' })).toBeNull()
  })

  it('summarises the enabled features', async () => {
    setup()
    await fireEvent.click(toggle())
    expect(summary()).toHaveTextContent('Features: 3 of 5')
  })

  it('sets the start year, 1950 by default, and puts back years OpenTTD cannot use', async () => {
    const selection = setup()
    await fireEvent.click(toggle())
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

  it('offers every climate, temperate by default', async () => {
    const selection = setup()
    await fireEvent.click(toggle())
    const climate = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Climate' })
    expect(climate.value).toBe('temperate')
    const options = [...climate.options]
    expect(options.map((o) => o.disabled)).toEqual([false, false, false, false])
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'Temperate',
      'Sub-arctic',
      'Sub-tropical',
      'Toyland',
    ])
    await fireEvent.change(climate, { target: { value: 'tropic' } })
    expect(selection.climate).toBe('tropic')
  })

  it('shows the snow coverage only for sub-arctic, keeping its value across climates', async () => {
    const selection = setup()
    await fireEvent.click(toggle())
    const climate = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Climate' })
    const coverage = () =>
      screen.queryByRole<HTMLSelectElement>('combobox', { name: /Snow coverage/ })
    expect(coverage()).toBeNull()

    await fireEvent.change(climate, { target: { value: 'arctic' } })
    expect(coverage()!.value).toBe('40')
    expect([...coverage()!.options].map((o) => o.value)).toEqual([
      '0',
      '10',
      '20',
      '30',
      '40',
      '50',
      '60',
      '70',
      '80',
      '90',
      '100',
    ])
    expect(coverage()!.closest('label')).toHaveAttribute(
      'title',
      expect.stringMatching(/snow line/),
    )
    await fireEvent.change(coverage()!, { target: { value: '70' } })
    expect(selection.snowCoverage).toBe(70)

    await fireEvent.change(climate, { target: { value: 'temperate' } })
    expect(coverage()).toBeNull()
    expect(selection.snowCoverage).toBe(70)
    await fireEvent.change(climate, { target: { value: 'arctic' } })
    expect(coverage()!.value).toBe('70')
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
    expect(summary()).toHaveTextContent('Features: 4 of 5')
    await fireEvent.click(checkbox(/Water/))
    expect(selection.features.water.enabled).toBe(false)
    expect(summary()).toHaveTextContent('Features: 3 of 5')
  })

  it('offers Industries, saying they need towns while Cities and towns is off', async () => {
    const selection = setup()
    await fireEvent.click(toggle())
    const industries = checkbox(/Industries/)
    expect(industries.disabled).toBe(false)
    expect(industries.checked).toBe(false)
    expect(industries.closest('label')).toHaveTextContent('that the climate has')
    expect(industries.closest('label')).not.toHaveTextContent('need towns')
    await fireEvent.click(industries)
    expect(selection.features.industries.enabled).toBe(true)
    await fireEvent.click(checkbox(/Cities and towns/))
    expect(checkbox(/Industries/).closest('label')).toHaveTextContent('Industries need towns')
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
    await fireEvent.click(toggle())
    expect(summary()).toHaveTextContent('Features: 2 of 5')
    const water = checkbox(/Water/)
    expect(water.disabled).toBe(true)
    expect(water.checked).toBe(false)
    expect(water.closest('label')).toHaveTextContent('coming soon')
  })

  it('closes on Escape, returning focus to the button', async () => {
    setup()
    await fireEvent.click(toggle())
    await fireEvent.keyDown(checkbox(/Forests/), { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Scenario settings' })).toBeNull()
    expect(document.activeElement).toBe(toggle())
  })

  it('closes on a click outside, but not on a click inside', async () => {
    setup()
    await fireEvent.click(toggle())
    await fireEvent.pointerDown(checkbox(/Forests/))
    expect(screen.queryByRole('group', { name: 'Scenario settings' })).not.toBeNull()
    await fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('group', { name: 'Scenario settings' })).toBeNull()
  })
})
