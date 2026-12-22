<script lang="ts" module>
  import { featureDef, type FeatureId } from '../state/features'

  export type GenerateKind = 'heightmap' | 'towns' | 'scenario'

  export interface GenerateOption {
    kind: GenerateKind
    label: string
    description: string
    /** False while the converter can't produce it yet: shown disabled, "coming soon". */
    supported: boolean
    /** A feature that must be turned on for this output to be offered. */
    requires?: FeatureId
  }

  export const GENERATE_OPTIONS: readonly GenerateOption[] = [
    {
      kind: 'heightmap',
      label: 'Generate heightmap',
      description: 'Terrain as a greyscale PNG, for Play Heightmap',
      supported: true,
    },
    {
      kind: 'towns',
      label: 'Generate town JSON',
      description: 'Towns to load with the heightmap (Load Town Data)',
      supported: true,
      requires: 'towns',
    },
    {
      kind: 'scenario',
      label: 'Generate scenario',
      description: 'Terrain with towns, roads and the other features, for Play Scenario',
      supported: true,
    },
  ]
</script>

<script lang="ts">
  import { tick } from 'svelte'
  import { defaultDownloadCache, type DownloadCache } from '../cache/store'
  import { getGeneration } from '../generate/generation.svelte'
  import { megabytes } from '../generate/GeneratePanel.svelte'
  import { buildGenerateRequest, requestProblem, type GenerateRequest } from '../generate/request'
  import { getSelection } from '../state/selection.svelte'
  import { clickOutside } from './clickOutside'

  /** The parts of `navigator.storage` the cache menu uses. */
  interface Storage {
    persist?: () => Promise<boolean>
    persisted?: () => Promise<boolean>
  }

  let {
    onGenerate,
    options = GENERATE_OPTIONS,
    cache = defaultDownloadCache(),
    storage = globalThis.navigator?.storage,
  }: {
    /** Receives the request. Defaults to starting a run (see generation.svelte.ts). */
    onGenerate?: (kind: GenerateKind, request: GenerateRequest) => void
    /** Menu items; only overridden in tests. */
    options?: readonly GenerateOption[]
    /** The download cache the menu shows and clears; none hides that part. */
    cache?: DownloadCache | null
    storage?: Storage
  } = $props()

  const selection = getSelection()
  const generation = getGeneration()
  const menuId = $props.id()
  const problem = $derived(requestProblem(selection.snapshot))

  /** Why an output can't be chosen right now, or null if it can. */
  const unavailable = (option: GenerateOption): string | null => {
    if (!option.supported) return 'coming soon'
    if (option.requires && !selection.features[option.requires].enabled) {
      return `turn on ${featureDef(option.requires).label} in Scenario settings`
    }
    return null
  }

  let open = $state(false)
  let button: HTMLButtonElement
  let menu: HTMLElement | undefined = $state()

  // A box that becomes invalid while the menu is open closes it.
  $effect(() => {
    if (problem !== null) open = false
  })

  const items = () => [
    ...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []),
  ]

  /** The cache's size in bytes, once read. */
  let cachedBytes = $state<number | null>(null)
  let kept = $state(false)
  const canKeep = $derived(typeof storage?.persist === 'function')

  async function readCache() {
    if (!cache) return
    cachedBytes = await cache.usage()
    kept = (await storage?.persisted?.().catch(() => false)) ?? false
  }

  async function clearCache() {
    if (!cache || generation?.running) return
    await cache.clear()
    await readCache()
  }

  async function keepCache() {
    kept = (await storage?.persist?.().catch(() => false)) ?? false
  }

  async function show() {
    open = true
    readCache()
    await tick()
    items()[0]?.focus()
  }

  function close(returnFocus: boolean) {
    open = false
    if (returnFocus) button.focus()
  }

  function choose(kind: GenerateKind) {
    close(true)
    const request = buildGenerateRequest(selection.snapshot)
    if (onGenerate) onGenerate(kind, request)
    else generation?.start(kind, request)
  }

  function onMenuKey(e: KeyboardEvent) {
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    const move = (to: number) => {
      e.preventDefault()
      list[(to + list.length) % list.length]?.focus()
    }
    if (e.key === 'ArrowDown') move(at + 1)
    else if (e.key === 'ArrowUp') move(at - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(list.length - 1)
    else if (e.key === 'Tab') close(false)
  }
</script>

<div
  class="generate"
  {@attach clickOutside(() => (open = false))}
  onkeydown={(e) => {
    if (e.key === 'Escape' && open) close(true)
  }}
  role="presentation"
>
  <button
    type="button"
    class="toggle"
    bind:this={button}
    disabled={problem !== null}
    title={problem ?? undefined}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={menuId}
    onclick={() => (open ? close(false) : show())}
    onkeydown={(e) => {
      if (e.key === 'ArrowDown' && !open) {
        e.preventDefault()
        show()
      }
    }}
  >
    Generate <span aria-hidden="true">▾</span>
  </button>

  {#if open}
    <div
      class="menu"
      id={menuId}
      role="menu"
      aria-label="What to generate"
      tabindex="-1"
      bind:this={menu}
      onkeydown={onMenuKey}
    >
      {#each options as option (option.kind)}
        {@const reason = unavailable(option)}
        <button
          type="button"
          role="menuitem"
          disabled={reason !== null}
          onclick={() => choose(option.kind)}
        >
          <span class="label">
            {option.label}
            {#if reason}<em class="soon">{reason}</em>{/if}
          </span>
          <small>{option.description}</small>
        </button>
      {/each}
      {#if cache}
        <div class="cache" role="group" aria-label="Download cache">
          <span>
            Cached downloads: {cachedBytes === null ? '…' : megabytes(cachedBytes)}
          </span>
          <button
            type="button"
            role="menuitem"
            disabled={generation?.running || !cachedBytes}
            title={generation?.running ? 'Not while generating' : undefined}
            onclick={clearCache}
          >
            Clear
          </button>
          {#if canKeep}
            {#if kept}
              <span class="kept">Kept</span>
            {:else}
              <button
                type="button"
                role="menuitem"
                title="Ask the browser not to clear the cache when space runs low"
                onclick={keepCache}
              >
                Keep
              </button>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .generate {
    position: relative;
    margin-left: auto;
  }

  .toggle {
    padding: 0.35rem 1rem;
    font-weight: 600;
  }

  .menu {
    position: absolute;
    top: calc(100% + 0.35rem);
    right: 0;
    /* Above the map, which sits later in the page. */
    z-index: 10;
    display: flex;
    flex-direction: column;
    min-width: 18rem;
    padding: 0.3rem 0;
    background: #fff;
    border: 1px solid #ccc;
    border-radius: 4px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
  }

  [role='menuitem'] {
    display: block;
    padding: 0.4rem 0.8rem;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  [role='menuitem']:hover:not(:disabled),
  [role='menuitem']:focus-visible {
    background: #eef3fb;
  }

  [role='menuitem']:disabled {
    color: #999;
    cursor: default;
  }

  .label {
    font-weight: 600;
  }

  small {
    display: block;
    color: #666;
  }

  [role='menuitem']:disabled small {
    color: #aaa;
  }

  .cache {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-top: 0.3rem;
    padding: 0.4rem 0.8rem 0.1rem;
    border-top: 1px solid #ddd;
    color: #555;
    font-size: 0.85rem;
  }

  .cache span:first-child {
    margin-right: auto;
  }

  .cache [role='menuitem'] {
    padding: 0.15rem 0.5rem;
    border: 1px solid #ccc;
    border-radius: 3px;
  }

  .kept {
    color: #2a7a2a;
  }

  .soon {
    margin-left: 0.3rem;
    font-size: 0.8em;
    font-weight: normal;
  }
</style>
