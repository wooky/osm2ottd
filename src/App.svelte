<script lang="ts">
  import type L from 'leaflet'
  import ConfigBar from './config/ConfigBar.svelte'
  import { jumpTo } from './map/jump'
  import MapView from './map/MapView.svelte'
  import type { Place } from './search/nominatim'
  import { Selection, setSelection } from './state/selection.svelte'
  import { restoreFromUrl, syncToUrl } from './state/urlSync.svelte'

  const selection = setSelection(new Selection())
  restoreFromUrl(selection)
  syncToUrl(selection)
  let map = $state.raw<L.Map>()

  /** Show a searched place and put the selection box over it. */
  function goTo(place: Place) {
    if (map) selection.placeIn(jumpTo(map, place.bounds))
  }
</script>

<div class="layout">
  <ConfigBar onPlace={goTo} />
  <main class="map-area">
    <MapView bind:map initialBox={selection.bounds} />
  </main>
</div>

<style>
  .layout {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .map-area {
    flex: 1;
    min-height: 0;
    /* Keep Leaflet's high z-indexes inside the map, so menus in the top bar can open over it. */
    isolation: isolate;
  }
</style>
