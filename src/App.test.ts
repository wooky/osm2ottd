import { render, screen } from '@testing-library/svelte'
import { describe, expect, it } from 'vitest'
import App from './App.svelte'

describe('App', () => {
  it('renders the configuration bar above the map', () => {
    render(App)
    const bar = screen.getByRole('banner')
    const map = screen.getByTestId('map')
    expect(bar).toHaveTextContent('osm2ottd')
    expect(bar.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the OpenStreetMap attribution', () => {
    render(App)
    expect(screen.getByRole('link', { name: 'OpenStreetMap' })).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/copyright',
    )
  })
})
