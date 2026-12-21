<script lang="ts">
  import { axisDirections } from '../geo/orientation'
  import { isMapSize, MAP_SIZES } from '../state/mapSize'
  import { getSelection } from '../state/selection.svelte'
  import { isStartYear, MAX_START_YEAR, MIN_START_YEAR } from '../state/startYear'
  import type { Place } from '../search/nominatim'
  import FeaturesMenu from './FeaturesMenu.svelte'
  import GenerateButton from './GenerateButton.svelte'
  import SearchBox from './SearchBox.svelte'

  let { onPlace }: { onPlace: (place: Place) => void } = $props()

  const selection = getSelection()

  function setWidth(value: string) {
    const n = Number(value)
    if (isMapSize(n)) selection.setDimensions(n, selection.height)
  }

  function setHeight(value: string) {
    const n = Number(value)
    if (isMapSize(n)) selection.setDimensions(selection.width, n)
  }

  const axes = $derived(axisDirections(selection.orientation))

  /** A year OpenTTD can't start in is put back to the current one. */
  function setStartYear(input: HTMLInputElement) {
    const n = input.valueAsNumber
    if (isStartYear(n)) selection.setStartYear(n)
    else input.value = String(selection.startYear)
  }
</script>

<header class="config-bar">
  <span class="title">osm2ottd</span>

  <fieldset class="group">
    <legend>Map size</legend>
    <select
      aria-label="Map width"
      value={selection.width}
      onchange={(e) => setWidth(e.currentTarget.value)}
    >
      {#each MAP_SIZES as size (size)}
        <option value={size}>{size}</option>
      {/each}
    </select>
    <span aria-hidden="true">×</span>
    <select
      aria-label="Map height"
      value={selection.height}
      onchange={(e) => setHeight(e.currentTarget.value)}
    >
      {#each MAP_SIZES as size (size)}
        <option value={size}>{size}</option>
      {/each}
    </select>
    <span class="unit">tiles</span>
  </fieldset>

  <button
    type="button"
    class="group rotate"
    title="Turns the map 90° in OpenTTD. The arrows on the box show where OpenTTD's x and y grow."
    onclick={() => selection.rotate()}
  >
    <span aria-hidden="true">⟳</span> Rotate
    <span class="unit">x {axes.x}, y {axes.y}</span>
  </button>

  <FeaturesMenu />

  <label
    class="group"
    title="Uses OpenStreetMap coastlines to tell sea from land. Slower, but gets low coasts, polders and land below sea level right. Without it, everything at or below 0 m becomes sea."
  >
    <input
      type="checkbox"
      checked={selection.accurateCoastlines}
      onchange={(e) => selection.setAccurateCoastlines(e.currentTarget.checked)}
    />
    Accurate coastlines
  </label>

  <label class="group" title="The year the scenario starts in. OpenTTD's default is 1950.">
    Start year
    <input
      class="year"
      type="number"
      min={MIN_START_YEAR}
      max={MAX_START_YEAR}
      step="1"
      value={selection.startYear}
      onchange={(e) => setStartYear(e.currentTarget)}
    />
  </label>

  <label class="group">
    <input
      type="checkbox"
      checked={selection.display.grid}
      onchange={(e) => selection.setGrid(e.currentTarget.checked)}
    />
    Grid
  </label>

  <SearchBox {onPlace} />

  <GenerateButton />
</header>

<style>
  .config-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
    min-height: 3rem;
    padding: 0.4rem 1rem;
    box-sizing: border-box;
    background: #fff;
    border-bottom: 1px solid #ccc;
    font-size: 0.9rem;
  }

  .title {
    font-weight: 600;
  }

  .group {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    border: 0;
  }

  /* A floated legend sits inline with the controls instead of on the fieldset border. */
  legend {
    float: left;
    padding: 0;
    margin-right: 0.15rem;
  }

  .rotate {
    font: inherit;
    padding: 0.15rem 0.5rem;
    border: 1px solid #ccc;
    border-radius: 4px;
    background: #fff;
    cursor: pointer;
  }

  .rotate:hover {
    background: #f3f3f3;
  }

  .year {
    width: 5.5em;
  }

  .unit {
    color: #666;
  }
</style>
