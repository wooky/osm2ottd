<script lang="ts">
  import L from 'leaflet'
  import 'leaflet/dist/leaflet.css'
  import type { Attachment } from 'svelte/attachments'

  const INITIAL_CENTER: L.LatLngTuple = [40, 0]
  const INITIAL_ZOOM = 3

  const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  const OSM_ATTRIBUTION =
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

  const createMap: Attachment<HTMLDivElement> = (container) => {
    const map = L.map(container, { center: INITIAL_CENTER, zoom: INITIAL_ZOOM })

    L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(map)

    // Leaflet only listens for window resizes; this also catches the container
    // changing size because the layout around it changed (e.g. the top bar wrapping).
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(container)

    return () => {
      observer.disconnect()
      map.remove()
    }
  }
</script>

<div class="map" data-testid="map" {@attach createMap}></div>

<style>
  .map {
    width: 100%;
    height: 100%;
  }
</style>
