<script lang="ts">
  import { tick } from 'svelte'
  import { searchPlaces, SearchError, type Place, type SearchPlaces } from '../search/nominatim'
  import { clickOutside } from './clickOutside'

  let {
    onPlace,
    search = searchPlaces,
  }: {
    /** Called with the place the user picks from the results. */
    onPlace: (place: Place) => void
    /** Only overridden in tests. */
    search?: SearchPlaces
  } = $props()

  let query = $state('')
  let busy = $state(false)
  /** Matches waiting for the user to pick one; the list is open while this is set. */
  let results = $state.raw<Place[] | null>(null)
  let status = $state<{ kind: 'chosen' | 'empty' | 'error'; text: string } | null>(null)
  let input: HTMLInputElement
  let list = $state<HTMLUListElement>()

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    const q = query.trim()
    if (!q || busy) return
    busy = true
    results = null
    status = null
    try {
      const places = await search(q)
      if (places.length > 0) {
        results = places
        await tick()
        list?.querySelector('button')?.focus()
      } else {
        status = { kind: 'empty', text: `No places found for “${q}”.` }
      }
    } catch (err) {
      const text = err instanceof SearchError ? err.message : 'Search failed. Try again.'
      status = { kind: 'error', text }
    } finally {
      busy = false
    }
  }

  function pick(place: Place) {
    results = null
    status = { kind: 'chosen', text: place.name }
    onPlace(place)
  }

  function closeResults(returnFocus: boolean) {
    if (!results) return
    results = null
    if (returnFocus) input.focus()
  }
</script>

<div
  class="search"
  role="presentation"
  {@attach clickOutside(() => closeResults(false))}
  onkeydown={(e) => {
    if (e.key === 'Escape') closeResults(true)
  }}
>
  <form role="search" onsubmit={submit}>
    <input
      type="search"
      aria-label="Search for a place"
      placeholder="Search for a place"
      bind:this={input}
      bind:value={query}
    />
    <button type="submit" disabled={busy || !query.trim()}>
      {busy ? 'Searching…' : 'Search'}
    </button>
  </form>

  <span class="status {status?.kind ?? ''}" role="status" title={status?.text}>
    {#if results}
      {results.length === 1 ? '1 match' : `${results.length} matches`}: pick one
    {:else}
      {status?.text ?? ''}
    {/if}
  </span>

  {#if results}
    <ul class="results" aria-label="Matching places" bind:this={list}>
      {#each results as place, i (i)}
        <li>
          <button type="button" onclick={() => pick(place)}>
            <span class="name">{place.name}</span>
            {#if place.kind}<small class="kind">{place.kind}</small>{/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .search {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
  }

  form {
    display: flex;
    gap: 0.35rem;
  }

  input {
    width: 14rem;
  }

  .status {
    max-width: 18rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: #666;
  }

  .status.error {
    color: #c92a2a;
  }

  .results {
    position: absolute;
    top: calc(100% + 0.35rem);
    left: 0;
    /* Above the map, which sits later in the page. */
    z-index: 10;
    width: min(28rem, 90vw);
    margin: 0;
    padding: 0.25rem 0;
    list-style: none;
    background: #fff;
    border: 1px solid #ccc;
    border-radius: 4px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
  }

  .results button {
    display: block;
    width: 100%;
    padding: 0.4rem 0.8rem;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .results button:hover,
  .results button:focus-visible {
    background: #f1f3f5;
  }

  .kind {
    display: block;
    color: #666;
  }
</style>
