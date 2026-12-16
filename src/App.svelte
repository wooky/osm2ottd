<script lang="ts">
  import ConfigBar from './config/ConfigBar.svelte'
  import MapView from './map/MapView.svelte'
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
  }
</style>
