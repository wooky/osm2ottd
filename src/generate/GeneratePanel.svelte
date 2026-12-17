<script lang="ts" module>
  import type { Progress } from '../heightmap/pipeline'
  import type { CoastlineEstimate } from '../heightmap/sources/overpass'
  import type { RetryNotice } from './generation.svelte'

  export function stageLabel(progress: Progress | null): string {
    if (!progress) return 'Starting…'
    const { stage, done, total } = progress
    switch (stage) {
      case 'coastline-check':
        return 'Checking how much coastline the area has…'
      case 'coastline':
        return `Downloading coastlines: ${done} of ${total} ${total === 1 ? 'piece' : 'pieces'}`
      case 'elevation':
        return `Downloading elevation: ${done} of ${total} tiles`
      case 'classify':
        return 'Finding sea and land…'
      case 'heights':
        return 'Mapping heights…'
      case 'encode':
        return 'Writing the PNG…'
    }
  }

  export function retryLabel(r: RetryNotice): string {
    const seconds = Math.round(r.delayMs / 1000)
    const when = `Trying again in ${seconds} s (attempt ${r.attempt + 1} of ${r.attempts}).`
    return r.kind === 'busy' ? `${r.source}: the server is busy. ${when}` : `${r.message} ${when}`
  }

  export function largeDownloadLabel(e: CoastlineEstimate): string {
    const minutes = Math.max(1, Math.ceil(e.seconds / 60))
    return (
      `This area has a lot of coastline. Generating needs about ${Math.round(e.megabytes)} MB ` +
      `from OpenStreetMap and may take ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
    )
  }
</script>

<script lang="ts">
  import { heightmapRotation, rotationLabel } from '../state/openttd'
  import { mapDimensions } from '../heightmap/heights'
  import type { Generation } from './generation.svelte'

  let { generation }: { generation: Generation } = $props()

  const view = $derived(generation.state)
</script>

{#if view.status !== 'idle'}
  <section class="panel" aria-label="Heightmap generation">
    {#if view.status === 'running'}
      <h2>Generating heightmap</h2>
      {#if view.estimate}
        <p>{largeDownloadLabel(view.estimate)}</p>
        <div class="actions">
          <button type="button" onclick={() => generation.answerLarge(true)}>Continue</button>
          <button type="button" onclick={() => generation.answerLarge(false)}>Cancel</button>
        </div>
      {:else}
        <p aria-live="polite">{stageLabel(view.progress)}</p>
        {#if view.progress && view.progress.total > 1}
          <progress value={view.progress.done} max={view.progress.total}></progress>
        {/if}
        {#if view.retry}
          <p class="note" role="status">{retryLabel(view.retry)}</p>
        {:else if view.progress?.stage === 'coastline' || view.progress?.stage === 'coastline-check'}
          <p class="note">The OpenStreetMap coastline server can take a while when it's busy.</p>
        {/if}
        {#if generation.pendingRestart}
          <p>
            A heightmap is still being generated. Cancel it and start again with the current
            selection?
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
    {:else if view.status === 'done'}
      {@const r = view.result}
      {@const rotation = heightmapRotation(view.request.openttd)}
      {@const size = mapDimensions(r.width, r.height, rotation)}
      <h2>Heightmap ready</h2>
      <img class="preview" src={view.url} alt="Preview of the heightmap" />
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
          In OpenTTD {view.request.openttd}, choose <strong>Play Heightmap</strong> and select the file.
        </li>
        <li>
          Set:
          <ul>
            <li><strong>Map size:</strong> {size.sizeX} × {size.sizeY}</li>
            <li><strong>Heightmap rotation:</strong> {rotationLabel(rotation)}</li>
            <li>
              <strong>Highest peak:</strong>
              {r.highestPeak}. This sets how tall, and so how steep, the land is in the game.
            </li>
          </ul>
        </li>
      </ol>
      <p class="note">
        Unless the whole edge of the map is sea, OpenTTD turns the map's north row and
        {rotation === 'clockwise' ? 'west' : 'east'} column of tiles into void.
      </p>
      <details>
        <summary>Data sources</summary>
        {#each r.attribution as line (line)}
          <p class="note">{line}</p>
        {/each}
      </details>
    {:else if view.status === 'failed'}
      <h2>Couldn't generate the heightmap</h2>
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
