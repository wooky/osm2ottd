<script lang="ts">
  import L from 'leaflet'
  import 'leaflet/dist/leaflet.css'
  import type { Attachment } from 'svelte/attachments'
  import SelectionBox from './SelectionBox.svelte'

  const INITIAL_CENTER: L.LatLngTuple = [40, 0]
  const INITIAL_ZOOM = 3

  const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  const OSM_ATTRIBUTION =
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

  /** The Leaflet map once it exists; bindable so the app can move it. */
  let { map = $bindable() }: { map?: L.Map } = $props()

  const createMap: Attachment<HTMLDivElement> = (container) => {
    const created = L.map(container, { center: INITIAL_CENTER, zoom: INITIAL_ZOOM })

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
