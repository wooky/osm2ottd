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
      supported: false,
      requires: 'towns',
    },
    {
      kind: 'scenario',
      label: 'Generate scenario',
      description: 'Terrain with towns, roads and the other features',
      supported: false,
    },
  ]
</script>

<script lang="ts">
  import { tick } from 'svelte'
  import { getGeneration } from '../generate/generation.svelte'
  import { buildGenerateRequest, requestProblem, type GenerateRequest } from '../generate/request'
  import { getSelection } from '../state/selection.svelte'
  import { clickOutside } from './clickOutside'

  let {
    onGenerate,
    options = GENERATE_OPTIONS,
  }: {
    /** Receives the request. Defaults to starting a heightmap run (see generation.svelte.ts). */
    onGenerate?: (kind: GenerateKind, request: GenerateRequest) => void
    /** Menu items; only overridden in tests. */
    options?: readonly GenerateOption[]
  } = $props()

  const selection = getSelection()
  const generation = getGeneration()
  const menuId = $props.id()
  const problem = $derived(requestProblem(selection.snapshot))

  /** Why an output can't be chosen right now, or null if it can. */
  const unavailable = (option: GenerateOption): string | null => {
    if (!option.supported) return 'coming soon'
    if (option.requires && !selection.features[option.requires].enabled) {
      return `turn on ${featureDef(option.requires).label} in Features`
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

  async function show() {
    open = true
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
    else if (kind === 'heightmap') generation?.start(request)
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

  .soon {
    margin-left: 0.3rem;
    font-size: 0.8em;
    font-weight: normal;
  }
</style>
