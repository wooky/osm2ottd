<script lang="ts">
  import type { ScenarioResult } from '../scenario/pipeline'
  import { CLIMATE_LABELS } from '../state/climate'
  import type { Generation } from './generation.svelte'
  import { droppedLine, industriesLine } from './industrySummary'
  import type { GenerateRequest } from './request'
  import { LISTED_TOWNS, needsFont } from './TownsResult.svelte'

  let {
    generation,
    request,
    result,
  }: { generation: Generation; request: GenerateRequest; result: ScenarioResult } = $props()

  const count = $derived(result.towns.length)
  const s = $derived(result.stats)
  const climate = $derived(CLIMATE_LABELS[request.climate].toLowerCase())
  const fontNote = $derived(result.towns.some((t) => needsFont(t.name)))
  const n = (x: number) => x.toLocaleString('en-US')
  const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`
  const dropped = $derived(droppedLine(s.sitesDropped))
  const dryNote = $derived(
    s.dryFillTiles ? ` (${n(s.dryFillTiles)} of them open land in a dry region)` : '',
  )
</script>

<h2>Scenario ready</h2>
<p>
  {result.width} × {result.height} tiles, {climate}, starting in {request.startYear}.
</p>
<ul class="counts">
  <li>
    {plural(count, 'town', 'towns')}{#if count}, {plural(s.houses, 'house', 'houses')}{/if}
  </li>
  {#if request.features.roads || count}
    <li>
      {plural(s.roadTiles, 'road tile', 'road tiles')}, {plural(s.bridges, 'bridge', 'bridges')},
      {plural(s.tunnels, 'tunnel', 'tunnels')}
    </li>
    {#if s.detours || s.unconnected}
      <li>
        {plural(s.detours, 'road', 'roads')} took a detour{#if s.unconnected}; {plural(
            s.unconnected,
            'road',
            'roads',
          )} couldn't connect and stop at the obstacle{/if}
      </li>
    {/if}
  {/if}
  {#if request.features.water}
    <li>{plural(s.lakes, 'lake', 'lakes')}, {plural(s.rivers, 'river', 'rivers')}</li>
  {/if}
  {#if request.features.forests}
    <li>{plural(s.treeTiles, 'tile', 'tiles')} of forest</li>
  {/if}
  {#if s.snowLine !== null}
    <li>
      Snow line: height {s.snowLine}, from {request.snowCoverage}% snow coverage ({plural(
        s.snowTiles,
        'tile',
        'tiles',
      )} of snow)
    </li>
  {/if}
  {#if request.features.industries}
    {#if count}
      <li>{industriesLine(s.industries)}</li>
      {#if s.fieldTiles}
        <li>{plural(s.fieldTiles, 'tile', 'tiles')} of farm fields</li>
      {/if}
      {#if dropped}
        <li>{dropped}</li>
      {/if}
    {:else}
      <li>No industries: OpenTTD needs a town first.</li>
    {/if}
  {/if}
  {#if request.climate === 'tropic'}
    <li>
      {plural(s.desertTiles, 'tile', 'tiles')} of desert{dryNote}, {plural(
        s.rainforestTiles,
        'tile',
        'tiles',
      )} of rainforest
    </li>
  {/if}
</ul>

{#if count}
  <p>
    {count > LISTED_TOWNS ? `The ${LISTED_TOWNS} largest towns` : 'Towns'}, with the population of
    their houses{#if result.sizing === 'land-use'}
      (sized from land use){/if}:
  </p>
  <ol class="towns">
    {#each result.towns.slice(0, LISTED_TOWNS) as town, i (i)}
      <li>
        {town.name}{#if town.city}&nbsp;<span class="tag">city</span>{/if}
        <span class="population">{n(town.population)}</span>
      </li>
    {/each}
  </ol>
  {#if result.sizing === 'places'}
    <p class="note">
      The towns were made from their places only, so each is a road at its centre with no houses.
      They grow in a game, or with <strong>Expand</strong> in the Scenario Editor.
    </p>
  {/if}
{:else}
  <p class="warning" role="note">
    This scenario has no towns, and OpenTTD won't start a game without one. Open it in the
    <strong>Scenario Editor</strong> and found a town before playing{#if !request.features.towns},
      or turn on <strong>Cities and towns</strong> in Scenario settings and generate it again{/if}.
  </p>
{/if}

<p class="file">{result.fileName}</p>
<div class="actions">
  <button type="button" onclick={() => generation.downloadAgain()}>Download again</button>
  <button type="button" onclick={() => generation.close()}>Close</button>
</div>

<h3>Open it in OpenTTD</h3>
<ol>
  <li>
    Put the file in OpenTTD's <code>scenario</code> folder:
    <ul>
      <li>Windows: <code>Documents\OpenTTD\scenario</code></li>
      <li>macOS: <code>~/Documents/OpenTTD/scenario</code></li>
      <li>Linux: <code>~/.local/share/openttd/scenario</code></li>
    </ul>
  </li>
  <li>
    In OpenTTD, choose <strong>Play Scenario</strong> from the main menu and pick it, or open it in
    the <strong>Scenario Editor</strong> to add industries or change anything first.
  </li>
</ol>
<p class="note">The map, towns and roads are already in place: there is nothing to set.</p>
{#if fontNote}
  <p class="note">
    Some names use scripts other than Latin, Greek and Cyrillic. They need a font that has them
    (OpenTTD's <strong>Fonts</strong> settings), or they show as boxes.
  </p>
{/if}
<details>
  <summary>Data sources</summary>
  {#each result.attribution as line (line)}
    <p class="note">{line}</p>
  {/each}
</details>

<style>
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }

  h3 {
    margin: 0.75rem 0 0.25rem;
    font-size: 0.95rem;
  }

  p {
    margin: 0.4rem 0;
  }

  .actions {
    display: flex;
    gap: 0.5rem;
    margin: 0.5rem 0;
  }

  .note {
    color: #555;
    font-size: 0.85rem;
  }

  .warning {
    padding: 0.4rem 0.6rem;
    background: #fff6e0;
    border: 1px solid #e8c879;
    border-radius: 4px;
  }

  .file {
    font-family: monospace;
    word-break: break-all;
  }

  ol,
  ul {
    margin: 0.25rem 0;
    padding-left: 1.25rem;
  }

  .towns li {
    display: flex;
    gap: 0.5rem;
  }

  .population {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }

  .tag {
    color: #555;
    font-size: 0.8em;
  }
</style>
