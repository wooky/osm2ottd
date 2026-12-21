<script lang="ts">
  import type L from 'leaflet'
  import { untrack } from 'svelte'
  import { getSelection } from '../state/selection.svelte'
  import { fromLeafletBounds, SelectionLayer } from './selectionLayer'

  let { map }: { map: L.Map } = $props()

  const selection = getSelection()
  let layer = $state.raw<SelectionLayer>()

  $effect(() => {
    const created = new SelectionLayer(map, {
      onMove: (center) => selection.moveTo(center),
      onResize: (handle, drag, minWidth) => selection.resize(handle, drag, minWidth),
    })
    untrack(() => selection.initialize(fromLeafletBounds(map.getBounds())))
    layer = created
    return () => {
      created.remove()
      layer = undefined
    }
  })

  $effect(() => {
    const { bounds, width, height, display, orientation } = selection
    layer?.update(
      bounds && { bounds, tilesWide: width, tilesHigh: height, grid: display.grid, orientation },
    )
  })
</script>
