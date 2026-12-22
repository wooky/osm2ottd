<script lang="ts" module>
  import type { CoastlineEstimate } from '../heightmap/sources/overpass'
  import type { TownEstimate } from '../towns/sources/overpass'
  import type { ScenarioEstimate } from '../scenario/size'
  import { voidEdges } from '../geo/orientation'
  import { sumBytes, type StageBytes } from '../cache/progress'
  import type { DownloadTotals, RetryNotice, RunKind, RunProgress } from './generation.svelte'

  /** Megabytes for people: one decimal under 10 MB, whole above. */
  export function megabytes(bytes: number): string {
    const mb = bytes / 1e6
    return `${mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)} MB`
  }

  /** What each download stage fetches, as the start of its line. */
  const DOWNLOADS: Partial<Record<RunProgress['stage'], string>> = {
    coastline: 'Coastlines',
    elevation: 'Elevation',
    buildings: 'Buildings',
    'land-use': 'Land use',
    roads: 'Roads',
    water: 'Water',
    forests: 'Forests',
    zones: 'Desert and rainforest',
    green: 'Green land',
    industries: 'Industries',
    streets: 'Town streets',
  }

  /** A download stage's line: "Downloading buildings: 3 of 7 requests, 40 of 85 MB". */
  function downloadLabel(progress: RunProgress, name: string): string {
    const { stage, done, total, bytes } = progress
    const tiles = stage === 'elevation'
    const fromCache = tiles
      ? bytes?.estimate === 0
      : total === 0 && !!bytes && bytes.cached > 0 && bytes.downloaded === 0
    const counted = tiles
      ? `${done} of ${total} tiles`
      : `${done} of ${total} ${total === 1 ? 'request' : 'requests'}`
    if (fromCache) return tiles ? `${name} from the cache: ${counted}` : `${name}: from the cache`
    const head = `Downloading ${name.toLowerCase()}: ${counted}`
    if (!bytes) return head
    const size =
      bytes.estimate !== undefined
        ? `${megabytes(bytes.downloaded).replace(' MB', '')} of ${megabytes(bytes.estimate)}`
        : megabytes(bytes.downloaded)
    return `${head}, ${size}`
  }

  export function stageLabel(progress: RunProgress | null, output?: RunKind): string {
    if (!progress) return 'Starting…'
    const name = DOWNLOADS[progress.stage]
    if (name) return downloadLabel(progress, name)
    switch (progress.stage) {
      case 'coastline-check':
        return 'Checking how much coastline the area has…'
      case 'classify':
        return 'Finding sea and land…'
      case 'heights':
        return 'Mapping heights…'
      case 'encode':
        return 'Writing the PNG…'
      case 'places':
        return 'Finding towns…'
      case 'count':
        return output === 'scenario' ? 'Counting downloads…' : 'Counting buildings…'
      case 'towns':
        return 'Measuring towns…'
      case 'build':
        return 'Building the map…'
      default:
        return 'Writing the file…'
    }
  }

  /** The run's bytes read from the cache, as the line under the progress, or null for none. */
  export function cachedLabel(downloads: Partial<Record<string, StageBytes>>): string | null {
    const { cached } = sumBytes(Object.values(downloads) as StageBytes[])
    return cached > 0 ? `${megabytes(cached)} from the cache` : null
  }

  /** The result's line: "Downloaded 140 MB, 310 MB from the cache". */
  export function downloadedLabel(d: DownloadTotals): string | null {
    if (d.downloaded === 0 && d.cached === 0) return null
    const got = d.downloaded > 0 ? `Downloaded ${megabytes(d.downloaded)}` : 'Downloaded nothing'
    return d.cached > 0 ? `${got}, ${megabytes(d.cached)} from the cache.` : `${got}.`
  }

  /** " (120 MB cached)" after a size, or nothing when the cache holds little of it. */
  export const cachedNote = (mb: number) => (mb >= 0.5 ? ` (${Math.round(mb)} MB cached)` : '')

  export function retryLabel(r: RetryNotice): string {
    const seconds = Math.round(r.delayMs / 1000)
    const next = r.delayMs > 0 ? `Trying again in ${seconds} s` : 'Trying another server'
    const when = `${next} (attempt ${r.attempt + 1} of ${r.attempts}).`
    return r.kind === 'busy' ? `${r.source}: the server is busy. ${when}` : `${r.message} ${when}`
  }

  export function largeDownloadLabel(e: CoastlineEstimate): string {
    const minutes = Math.max(1, Math.ceil(e.seconds / 60))
    return (
      `This area has a lot of coastline. Generating needs about ${Math.round(e.megabytes)} MB ` +
      `from OpenStreetMap${cachedNote(e.cachedMegabytes)} and may take ${minutes} ` +
      `${minutes === 1 ? 'minute' : 'minutes'}.`
    )
  }

  /** A rough count: "16 million", "3.3 million", "480,000". */
  export function aboutCount(n: number): string {
    if (n >= 1e6) {
      const millions = n >= 1e7 ? Math.round(n / 1e6) : Math.round(n / 1e5) / 10
      return `${millions} million`
    }
    const rounded = n >= 1e4 ? Math.round(n / 1e3) * 1e3 : n
    return rounded.toLocaleString('en-US')
  }

  export function largeTownsLabel(e: TownEstimate): string {
    return (
      `This area has about ${aboutCount(e.buildings)} buildings. Downloading them needs about ` +
      `${Math.round(e.buildingMegabytes)} MB from OpenStreetMap` +
      `${cachedNote(e.buildingCachedMegabytes)} and may take a long time.`
    )
  }

  export interface ScenarioDownloadRow {
    label: string
    megabytes: number
    cachedMegabytes: number
  }

  /**
   * Each download of a scenario with what is to download and what is cached, the largest download
   * first, leaving out those with little of either.
   */
  export function scenarioDownloads(e: ScenarioEstimate): ScenarioDownloadRow[] {
    const c = e.cachedByDownload
    return [
      {
        label: 'Buildings',
        megabytes: e.towns?.buildingMegabytes ?? 0,
        cachedMegabytes: e.towns?.buildingCachedMegabytes ?? 0,
      },
      { label: 'Roads', megabytes: e.roadsMegabytes, cachedMegabytes: c.roads },
      { label: 'Water', megabytes: e.waterMegabytes, cachedMegabytes: c.water },
      { label: 'Forests', megabytes: e.forestsMegabytes, cachedMegabytes: c.forests },
      { label: 'Desert and rainforest', megabytes: e.zonesMegabytes, cachedMegabytes: c.zones },
      { label: 'Green land', megabytes: e.greenMegabytes, cachedMegabytes: c.green },
      { label: 'Industries', megabytes: e.industriesMegabytes, cachedMegabytes: c.industries },
    ]
      .filter((d) => d.megabytes >= 0.5 || d.cachedMegabytes >= 0.5)
      .sort((a, b) => b.megabytes - a.megabytes || b.cachedMegabytes - a.cachedMegabytes)
  }

  /** The question's total: "About 140 MB to download, 310 MB from the cache". */
  export function scenarioTotalLabel(e: ScenarioEstimate): string {
    const total = `About ${Math.round(e.totalMegabytes)} MB to download`
    return e.cachedMegabytes >= 0.5
      ? `${total}, ${Math.round(e.cachedMegabytes)} MB from the cache.`
      : `${total}.`
  }

  export function largeScenarioLabel(e: ScenarioEstimate): string {
    return (
      `This scenario needs about ${Math.round(e.totalMegabytes)} MB from OpenStreetMap and may ` +
      'take a long time. Turning features off makes it smaller.'
    )
  }

  const NAMES: Record<RunKind, string> = {
    heightmap: 'heightmap',
    towns: 'town file',
    scenario: 'scenario',
  }
</script>

<script lang="ts">
  import type { Generation } from './generation.svelte'
  import { offersLighterTowns } from '../scenario/size'
  import ScenarioResult from './ScenarioResult.svelte'
  import TownsResult from './TownsResult.svelte'

  let { generation }: { generation: Generation } = $props()

  const view = $derived(generation.state)
  const LABELS: Record<RunKind, string> = {
    heightmap: 'Heightmap generation',
    towns: 'Town file generation',
    scenario: 'Scenario generation',
  }
</script>

{#if view.status !== 'idle'}
  {@const name = NAMES[view.output]}
  <section class="panel" aria-label={LABELS[view.output]}>
    {#if view.status === 'running'}
      <h2>Generating {name}</h2>
      {#if view.question?.kind === 'coastline'}
        <p>{largeDownloadLabel(view.question.estimate)}</p>
        <div class="actions">
          <button type="button" onclick={() => generation.answer('continue')}>Continue</button>
          <button type="button" onclick={() => generation.answer(null)}>Cancel</button>
        </div>
      {:else if view.question?.kind === 'towns'}
        {@const e = view.question.estimate}
        <p>{largeTownsLabel(e)}</p>
        <div class="choices">
          <button type="button" onclick={() => generation.answer('buildings')}>
            Download buildings (about {Math.round(e.buildingMegabytes)} MB)
            <small>Towns sized from their buildings, as for smaller areas.</small>
          </button>
          <button type="button" onclick={() => generation.answer('land-use')}>
            Use land use (about {Math.round(e.landUseMegabytes)} MB)
            <small>Towns sized from land-use areas: coarser, with no town centres.</small>
          </button>
          <button type="button" onclick={() => generation.answer('places')}>
            Places only (already downloaded)
            <small>The towns at their real positions, all founded at the smallest size.</small>
          </button>
          <button type="button" onclick={() => generation.answer(null)}>Cancel</button>
        </div>
      {:else if view.question?.kind === 'scenario'}
        {@const e = view.question.estimate}
        <p>{largeScenarioLabel(e)}</p>
        <ul class="downloads">
          {#each scenarioDownloads(e) as d (d.label)}
            <li>
              {d.label}<span>
                about {Math.round(d.megabytes)} MB{cachedNote(d.cachedMegabytes)}
              </span>
            </li>
          {/each}
        </ul>
        <p>{scenarioTotalLabel(e)}</p>
        {#if e.towns && offersLighterTowns(e)}
          <p>Most of it is the buildings, which size the towns. Instead:</p>
          <div class="choices">
            <button type="button" onclick={() => generation.answer('buildings')}>
              Download everything (about {Math.round(e.totalMegabytes)} MB)
              <small>Towns sized from their buildings, as for smaller areas.</small>
            </button>
            <button type="button" onclick={() => generation.answer('land-use')}>
              Use land use for the towns (about {Math.round(
                e.totalMegabytes - e.towns.buildingMegabytes + e.towns.landUseMegabytes,
              )} MB)
              <small>Towns sized from land-use areas: coarser, with no town centres.</small>
            </button>
            <button type="button" onclick={() => generation.answer('places')}>
              Places only for the towns (about {Math.round(
                e.totalMegabytes - e.towns.buildingMegabytes,
              )} MB)
              <small>Each town a road at its real centre, with no houses yet.</small>
            </button>
            <button type="button" onclick={() => generation.answer(null)}>Cancel</button>
          </div>
        {:else}
          <div class="actions">
            <button type="button" onclick={() => generation.answer('continue')}>Continue</button>
            <button type="button" onclick={() => generation.answer(null)}>Cancel</button>
          </div>
        {/if}
      {:else}
        <p aria-live="polite">{stageLabel(view.progress, view.output)}</p>
        {#if view.progress && view.progress.total > 1}
          <progress value={view.progress.done} max={view.progress.total}></progress>
        {/if}
        {@const fromCache = cachedLabel(view.downloads)}
        {#if fromCache}
          <p class="note">{fromCache}</p>
        {/if}
        {#if view.retry}
          <p class="note" role="status">{retryLabel(view.retry)}</p>
        {:else if view.progress?.stage === 'coastline' || view.progress?.stage === 'coastline-check'}
          <p class="note">The OpenStreetMap coastline server can take a while when it's busy.</p>
        {:else if view.output === 'towns' || view.output === 'scenario'}
          <p class="note">
            The OpenStreetMap server can take a few minutes when it's busy, even for a small area.
          </p>
        {/if}
        {#if generation.pendingRestart}
          <p>
            A {name} is still being generated. Cancel it and start again with the current selection?
          </p>
          <div class="actions">
            <button type="button" onclick={() => generation.confirmRestart()}>Start again</button>
            <button type="button" onclick={() => generation.keepRunning()}>Keep going</button>
          </div>
        {:else}
          <div class="actions">
            <button type="button" onclick={() => generation.cancel()}>Cancel</button>
          </div>
        {/if}
      {/if}
    {/if}
    {#if view.status === 'done' && view.result.kind === 'scenario'}
      <ScenarioResult {generation} request={view.request} result={view.result} />
    {:else if view.status === 'done' && view.result.kind === 'towns'}
      <TownsResult {generation} request={view.request} result={view.result} />
    {:else if view.status === 'done' && view.result.kind === 'heightmap'}
      {@const r = view.result}
      {@const [rowEdge, columnEdge] = voidEdges(view.request.orientation)}
      <h2>Heightmap ready</h2>
      <img class="preview" src={view.url ?? undefined} alt="Preview of the heightmap" />
      <p class="file">{r.fileName}</p>
      <div class="actions">
        <button type="button" onclick={() => generation.downloadAgain()}>Download again</button>
        <button type="button" onclick={() => generation.close()}>Close</button>
      </div>
      <h3>Import it in OpenTTD</h3>
      <ol>
        <li>
          Put the file in OpenTTD's <code>heightmap</code> folder:
          <ul>
            <li>Windows: <code>Documents\OpenTTD\heightmap</code></li>
            <li>macOS: <code>~/Documents/OpenTTD/heightmap</code></li>
            <li>Linux: <code>~/.local/share/openttd/heightmap</code></li>
          </ul>
        </li>
        <li>
          In OpenTTD, choose <strong>Play Heightmap</strong> and select the file.
        </li>
        <li>
          Set:
          <ul>
            <li><strong>Map size:</strong> {r.width} × {r.height}</li>
            <li><strong>Heightmap rotation:</strong> Counter clockwise</li>
            <li>
              <strong>Highest peak:</strong>
              {r.highestPeak}. This sets how tall, and so how steep, the land is in the game.
            </li>
          </ul>
        </li>
      </ol>
      <p class="note">
        Unless the whole edge of the map is sea, OpenTTD turns the {rowEdge} row and {columnEdge}
        column of tiles (the edges away from the x and y arrows' corner) into void.
      </p>
      <details>
        <summary>Data sources</summary>
        {#each r.attribution as line (line)}
          <p class="note">{line}</p>
        {/each}
      </details>
    {/if}
    {#if view.status === 'done'}
      {@const line = downloadedLabel(view.downloads)}
      {#if line}<p class="note downloaded">{line}</p>{/if}
    {:else if view.status === 'failed'}
      <h2>Couldn't generate the {name}</h2>
      <p role="alert">{view.message}</p>
      <div class="actions">
        <button type="button" onclick={() => generation.retry()}>Try again</button>
        <button type="button" onclick={() => generation.close()}>Close</button>
      </div>
    {/if}
  </section>
{/if}

<style>
  .panel {
    position: absolute;
    top: 0.75rem;
    right: 0.75rem;
    z-index: 1000;
    width: min(24rem, calc(100% - 1.5rem));
    max-height: calc(100% - 1.5rem);
    overflow: auto;
    box-sizing: border-box;
    padding: 0.75rem 1rem;
    background: #fff;
    border: 1px solid #ccc;
    border-radius: 6px;
    box-shadow: 0 2px 10px rgb(0 0 0 / 0.2);
    font-size: 0.9rem;
  }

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

  progress {
    width: 100%;
  }

  .actions {
    display: flex;
    gap: 0.5rem;
    margin: 0.5rem 0;
  }

  .choices {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin: 0.5rem 0;
  }

  .choices button {
    text-align: left;
    padding: 0.4rem 0.6rem;
  }

  .downloads {
    margin: 0.25rem 0;
    padding-left: 1.25rem;
  }

  .downloads li span {
    float: right;
    font-variant-numeric: tabular-nums;
  }

  .choices small {
    display: block;
    color: #555;
  }

  .note {
    color: #555;
    font-size: 0.85rem;
  }

  .preview {
    display: block;
    max-width: 100%;
    max-height: 16rem;
    margin: 0 auto;
    image-rendering: pixelated;
    border: 1px solid #ddd;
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
</style>
