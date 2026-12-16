import { fireEvent, render, screen } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import { SearchError, type Place, type SearchPlaces } from '../search/nominatim'
import SearchBox from './SearchBox.svelte'

const paris: Place = {
  name: 'Paris, Île-de-France, France',
  kind: 'city',
  center: { lat: 48.86, lng: 2.32 },
  bounds: { north: 48.9, south: 48.82, east: 2.47, west: 2.22 },
}
const parisTexas: Place = {
  name: 'Paris, Lamar County, Texas, United States',
  kind: 'town',
  center: { lat: 33.66, lng: -95.56 },
  bounds: { north: 33.72, south: 33.61, east: -95.47, west: -95.63 },
}

function setup(search: SearchPlaces) {
  const onPlace = vi.fn()
  render(SearchBox, { onPlace, search })
  return onPlace
}

const input = () => screen.getByRole('searchbox', { name: 'Search for a place' })
const submitButton = () => screen.getByRole('button', { name: /Search/ })
const resultList = () => screen.queryByRole('list', { name: 'Matching places' })
async function submit(text: string) {
  await fireEvent.input(input(), { target: { value: text } })
  await fireEvent.submit(screen.getByRole('search'))
}

describe('SearchBox', () => {
  it('lists every match and waits for the user to pick one', async () => {
    const search = vi.fn<SearchPlaces>(async () => [paris, parisTexas])
    const onPlace = setup(search)
    await submit('Paris')
    expect(search).toHaveBeenCalledWith('Paris')
    expect(onPlace).not.toHaveBeenCalled()
    const options = screen.getAllByRole('button', { name: /^Paris/ })
    expect(options).toHaveLength(2)
    expect(options[1]).toHaveTextContent('Texas')
    expect(options[1]).toHaveTextContent('town')
    expect(screen.getByRole('status')).toHaveTextContent('2 matches: pick one')
  })

  it('moves focus to the first match', async () => {
    setup(async () => [paris, parisTexas])
    await submit('Paris')
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: /^Paris/ })[0])
  })

  it('goes to the picked place, closes the list and shows its name', async () => {
    const onPlace = setup(async () => [paris, parisTexas])
    await submit('Paris')
    await fireEvent.click(screen.getByRole('button', { name: /Texas/ }))
    expect(onPlace).toHaveBeenCalledExactlyOnceWith(parisTexas)
    expect(resultList()).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Paris, Lamar County, Texas')
  })

  it('lists a single match too, rather than jumping straight there', async () => {
    const onPlace = setup(async () => [paris])
    await submit('Paris, France')
    expect(onPlace).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('1 match: pick one')
  })

  it('closes the list on Escape, returning focus to the search field', async () => {
    const onPlace = setup(async () => [paris, parisTexas])
    await submit('Paris')
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(resultList()).toBeNull()
    expect(document.activeElement).toBe(input())
    expect(onPlace).not.toHaveBeenCalled()
  })

  it('closes the list on a click outside', async () => {
    setup(async () => [paris, parisTexas])
    await submit('Paris')
    await fireEvent.pointerDown(document.body)
    expect(resultList()).toBeNull()
  })

  it('says so when nothing is found', async () => {
    const onPlace = setup(async () => [])
    await submit('Nowhereville')
    expect(onPlace).not.toHaveBeenCalled()
    expect(resultList()).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('No places found for “Nowhereville”.')
  })

  it('shows search errors', async () => {
    setup(async () => {
      throw new SearchError('Too many searches. Wait a moment and try again.')
    })
    await submit('Paris')
    expect(screen.getByRole('status')).toHaveTextContent('Too many searches')
  })

  it('does not search for blank input, and disables the button meanwhile', async () => {
    const search = vi.fn<SearchPlaces>(async () => [paris])
    setup(search)
    expect(submitButton()).toBeDisabled()
    await submit('   ')
    expect(search).not.toHaveBeenCalled()
  })

  it('ignores submits while a search is running', async () => {
    let finish: (places: Place[]) => void = () => {}
    const search = vi.fn<SearchPlaces>(() => new Promise((resolve) => (finish = resolve)))
    setup(search)
    await submit('Paris')
    expect(submitButton()).toHaveTextContent('Searching…')
    expect(submitButton()).toBeDisabled()
    await fireEvent.submit(screen.getByRole('search'))
    expect(search).toHaveBeenCalledOnce()
    finish([paris])
    await vi.waitFor(() => expect(resultList()).not.toBeNull())
  })
})
