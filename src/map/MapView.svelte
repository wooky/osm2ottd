<script lang="ts">
  import L from 'leaflet'
  import 'leaflet/dist/leaflet.css'
  import { untrack } from 'svelte'
  import type { Attachment } from 'svelte/attachments'
  import type { Bounds } from '../geo/mercator'
  import SelectionBox from './SelectionBox.svelte'
  import { toLeafletBounds } from './selectionLayer'

  const INITIAL_CENTER: L.LatLngTuple = [40, 0]
  const INITIAL_ZOOM = 3

  const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  const OSM_ATTRIBUTION =
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

  let {
    map = $bindable(),
    initialBox,
  }: {
    /** The Leaflet map once it exists; bindable so the app can move it. */
    map?: L.Map
    /** A box to frame when the map opens (e.g. restored from the URL), instead of the world. */
    initialBox?: Bounds | null
  } = $props()

  /** Around a framed box, show this much extra on each side (0.5 → box fills half the view). */
  const INITIAL_BOX_PADDING = 0.5

  const createMap: Attachment<HTMLDivElement> = (container) => {
    const created = L.map(container)
    // Only the box at creation time matters; don't recreate the map when the box changes.
    const box = untrack(() => initialBox)
    if (box) created.fitBounds(toLeafletBounds(box).pad(INITIAL_BOX_PADDING))
    else created.setView(INITIAL_CENTER, INITIAL_ZOOM)

    L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(created)

    // Leaflet only listens for window resizes; this also catches the container
    // changing size because the layout around it changed (e.g. the top bar wrapping).
    const observer = new ResizeObserver(() => created.invalidateSize())
    observer.observe(container)
    map = created

    return () => {
      map = undefined
      observer.disconnect()
      created.remove()
    }
  }
</script>

<div class="map" data-testid="map" {@attach createMap}></div>
{#if map}
  <SelectionBox {map} />
{/if}

<style>
  .map {
    width: 100%;
    height: 100%;
  }
</style>
