<script lang="ts" module>
  /**
   * A letter outside the Latin, Greek and Cyrillic scripts: OpenTTD's default fonts don't have
   * it, so the name shows as boxes unless the player sets a font that does.
   */
  const NEEDS_FONT = /[^\P{L}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u

  export function needsFont(name: string): boolean {
    return NEEDS_FONT.test(name)
  }

  /** How many towns are listed in the panel. */
  export const LISTED_TOWNS = 10
</script>

<script lang="ts">
  import { heightmapFileName } from '../heightmap/pipeline'
  import { mapDimensions } from '../heightmap/heights'
  import { mapGrid } from '../heightmap/tiles'
  import { SPACING_TILES } from '../towns/choose'
  import type { TownsResult } from '../towns/pipeline'
  import { heightmapRotation, rotationLabel } from '../state/openttd'
  import type { Generation } from './generation.svelte'
  import type { GenerateRequest } from './request'

  let {
    generation,
    request,
    result,
  }: { generation: Generation; request: GenerateRequest; result: TownsResult } = $props()

  const rotation = $derived(heightmapRotation(request.openttd))
  const size = $derived(mapDimensions(request.map.width, request.map.height, rotation))
  const heightmapName = $derived(heightmapFileName(mapGrid(request)))
  const includeVillages = $derived(request.features.towns?.includeVillages ?? false)
  const fontNote = $derived(result.towns.some((t) => needsFont(t.name)))
  const count = $derived(result.towns.length)
</script>

{#if count === 0}
  <h2>No towns found</h2>
  <p>
    OpenStreetMap has no cities or towns{includeVillages ? ' or villages' : ''} in this area, so there
    is no town file.
  </p>
  {#if !includeVillages}
    <p>
      To use villages too, turn on <strong>Include villages</strong> under Cities and towns in Features.
    </p>
  {/if}
  <div class="actions">
    <button type="button" onclick={() => generation.close()}>Close</button>
  </div>
{:else}
  <h2>Town file ready</h2>
  <p>
    {count}
    {count === 1 ? 'town' : 'towns'}{#if result.sizing === 'land-use'}, sized from land use{/if}.
    {count > LISTED_TOWNS ? `The ${LISTED_TOWNS} largest:` : ''}
  </p>
  <ol class="towns">
    {#each result.towns.slice(0, LISTED_TOWNS) as town (town.osm)}
      <li>
        {town.name}{#if town.city}&nbsp;<span class="tag">city</span>{/if}
        {#if result.sizing !== 'places'}<span class="population">
            {town.population.toLocaleString('en-US')}
          </span>{/if}
      </li>
    {/each}
  </ol>
  {#if result.sizing === 'places'}
    <p class="note">
      The towns have no sizes: OpenTTD founds each at its smallest. To grow them, use
      <strong>Expand all towns</strong> in the Scenario Editor's Town Generation window, or a town's
      <strong>Expand</strong> button.
    </p>
  {/if}
  {#if result.dropped > 0}
    <p class="note">
      {result.dropped}
      {result.dropped === 1 ? 'place was' : 'places were'} left out for being within {SPACING_TILES}
      tiles of a larger town{result.sizing === 'places' ? '' : ', which got its population'}.
    </p>
  {/if}
  <p class="file">{result.fileName}</p>
  <div class="actions">
    <button type="button" onclick={() => generation.downloadAgain()}>Download again</button>
    <button type="button" onclick={() => generation.close()}>Close</button>
  </div>
  <h3>Load it in OpenTTD</h3>
  <ol>
    <li>
      Put the heightmap (<code>{heightmapName}</code>, generated for OpenTTD {request.openttd}) and
      the town file in OpenTTD's <code>heightmap</code> folder:
      <ul>
        <li>Windows: <code>Documents\OpenTTD\heightmap</code></li>
        <li>macOS: <code>~/Documents/OpenTTD/heightmap</code></li>
        <li>Linux: <code>~/.local/share/openttd/heightmap</code></li>
      </ul>
    </li>
    <li>In OpenTTD {request.openttd}, open <strong>Scenario Editor</strong> from the main menu.</li>
    <li>
      In the toolbar's file menu, choose <strong>Load heightmap</strong> and pick the heightmap.
    </li>
    <li>
      Set:
      <ul>
        <li><strong>Map size:</strong> {size.sizeX} × {size.sizeY}</li>
        <li><strong>Heightmap rotation:</strong> {rotationLabel(rotation)}</li>
        <li><strong>Highest peak:</strong> the value shown when you generated the heightmap</li>
      </ul>
      then press<strong>Generate</strong>.
    </li>
    <li>
      Open <strong>Town Generation</strong> from the toolbar, press <strong>Load from file</strong>,
      pick the town file, and press <strong>Load Town Data</strong>.
    </li>
    <li>Do step 5 before saving: OpenTTD doesn't remember the rotation.</li>
    <li>
      Add industries if you want them, save with <strong>Save scenario</strong>, and start it from
      the main menu with <strong>Play Scenario</strong>.
    </li>
  </ol>
  <p class="note">
    If OpenTTD reports towns it couldn't found, signs mark where they should have been. In low-lying
    regions such as the Netherlands, generating the heightmap with
    <strong>Accurate coastlines</strong> keeps polder towns on land.
  </p>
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
{/if}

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

  .file {
    font-family: monospace;
    word-break: break-all;
  }

  code {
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
