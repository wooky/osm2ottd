<script lang="ts">
  import { FEATURES, type FeatureDef, type FeatureId } from '../state/features'
  import { getSelection } from '../state/selection.svelte'

  /** Feature list to show; only overridden in tests. */
  let { features = FEATURES }: { features?: readonly (FeatureDef & { id: FeatureId })[] } = $props()

  const selection = getSelection()
  const panelId = $props.id()

  let open = $state(false)
  let root: HTMLDivElement
  let button: HTMLButtonElement

  const enabledCount = $derived(
    features.filter((f) => f.supported && selection.features[f.id].enabled).length,
  )

  function close(returnFocus: boolean) {
    open = false
    if (returnFocus) button.focus()
  }

  // Close when the user clicks or taps anywhere outside the menu.
  $effect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!root.contains(e.target as Node)) close(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  })
</script>

<div
  class="features"
  bind:this={root}
  onkeydown={(e) => {
    if (e.key === 'Escape' && open) close(true)
  }}
  role="presentation"
>
  <button
    type="button"
    bind:this={button}
    aria-expanded={open}
    aria-controls={panelId}
    onclick={() => (open = !open)}
  >
    Features: {enabledCount} of {features.length}
    <span aria-hidden="true">▾</span>
  </button>

  {#if open}
    <div class="panel" id={panelId} role="group" aria-label="Features to include">
      <p class="note">Terrain is always included.</p>
      <ul>
        {#each features as feature (feature.id)}
          {@const setting = selection.features[feature.id]}
          {@const on = feature.supported && setting.enabled}
          <li class:unsupported={!feature.supported}>
            <label class="feature">
              <input
                type="checkbox"
                checked={on}
                disabled={!feature.supported}
                onchange={() => selection.toggleFeature(feature.id)}
              />
              <span>
                {feature.label}
                {#if !feature.supported}<em class="soon">coming soon</em>{/if}
                <small>{feature.description}</small>
              </span>
            </label>
            {#if feature.options.length > 0}
              <ul class="options">
                {#each feature.options as option (option.id)}
                  <li>
                    <label>
                      <input
                        type="checkbox"
                        checked={setting.options[option.id]}
                        disabled={!on}
                        onchange={(e) =>
                          selection.setFeatureOption(
                            feature.id,
                            option.id,
                            e.currentTarget.checked,
                          )}
                      />
                      {option.label}
                    </label>
                  </li>
                {/each}
              </ul>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>

<style>
  .features {
    position: relative;
  }

  .panel {
    position: absolute;
    top: calc(100% + 0.35rem);
    left: 0;
    /* Above the map, which sits later in the page. */
    z-index: 10;
    min-width: 16rem;
    padding: 0.6rem 0.8rem;
    background: #fff;
    border: 1px solid #ccc;
    border-radius: 4px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
  }

  .note {
    margin: 0 0 0.5rem;
    color: #666;
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  li + li {
    margin-top: 0.4rem;
  }

  label {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
  }

  .feature small {
    display: block;
    color: #666;
  }

  .options {
    margin: 0.25rem 0 0 1.6rem;
  }

  .options li + li {
    margin-top: 0.2rem;
  }

  .unsupported {
    color: #999;
  }

  .soon {
    margin-left: 0.3rem;
    font-size: 0.8em;
  }
</style>
