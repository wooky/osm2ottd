<script lang="ts">
  import ConfigBar from './config/ConfigBar.svelte'
  import MapView from './map/MapView.svelte'
  import { Selection, setSelection } from './state/selection.svelte'

  setSelection(new Selection())
</script>

<div class="layout">
  <ConfigBar />
  <main class="map-area">
    <MapView />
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
