<script lang="ts">
  import {
    CLIMATE_LABELS,
    CLIMATES,
    isAvailableClimate,
    isClimate,
    SNOW_COVERAGES,
  } from '../state/climate'
  import { isStartYear, MAX_START_YEAR, MIN_START_YEAR } from '../state/startYear'
  import { FEATURES, type FeatureDef, type FeatureId } from '../state/features'
  import { getSelection } from '../state/selection.svelte'
  import { clickOutside } from './clickOutside'

  /** Feature list to show; only overridden in tests. */
  let { features = FEATURES }: { features?: readonly (FeatureDef & { id: FeatureId })[] } = $props()

  const selection = getSelection()
  const panelId = $props.id()

  let open = $state(false)
  let button: HTMLButtonElement

  const enabledCount = $derived(
    features.filter((f) => f.supported && selection.features[f.id].enabled).length,
  )

  /** A year OpenTTD can't start in is put back to the current one. */
  function setStartYear(input: HTMLInputElement) {
    const n = input.valueAsNumber
    if (isStartYear(n)) selection.setStartYear(n)
    else input.value = String(selection.startYear)
  }

  function close(returnFocus: boolean) {
    open = false
    if (returnFocus) button.focus()
  }
</script>

<div
  class="settings"
  {@attach clickOutside(() => (open = false))}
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
    Scenario settings
    <span aria-hidden="true">▾</span>
  </button>

  {#if open}
    <div class="panel" id={panelId} role="group" aria-label="Scenario settings">
      <p class="note">
        For Generate scenario. Generate town JSON also uses the Cities and towns options.
      </p>

      <label class="row" title="The year the scenario starts in. OpenTTD's default is 1950.">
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

      <label class="row">
        Climate
        <select
          value={selection.climate}
          onchange={(e) => {
            const value = e.currentTarget.value
            if (isClimate(value)) selection.setClimate(value)
          }}
        >
          {#each CLIMATES as climate (climate)}
            {@const available = isAvailableClimate(climate)}
            <option value={climate} disabled={!available}>
              {CLIMATE_LABELS[climate]}{available ? '' : ' (coming soon)'}
            </option>
          {/each}
        </select>
      </label>

      {#if selection.climate === 'arctic'}
        <label
          class="row"
          title="Share of the land above the snow line, as in OpenTTD's new-game settings."
        >
          Snow coverage
          <select
            value={selection.snowCoverage}
            onchange={(e) => selection.setSnowCoverage(Number(e.currentTarget.value))}
          >
            {#each SNOW_COVERAGES as percent (percent)}
              <option value={percent}>{percent}%</option>
            {/each}
          </select>
        </label>
      {/if}

      <fieldset>
        <legend>Features: {enabledCount} of {features.length}</legend>
        <p class="note">Terrain is always included.</p>
        <ul aria-label="Features to include">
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
                  {#if feature.needs && !selection.features[feature.needs.id as FeatureId].enabled}
                    <small class="needs">{feature.needs.hint}</small>
                  {/if}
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
      </fieldset>
    </div>
  {/if}
</div>

<style>
  .settings {
    position: relative;
  }

  .row {
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.5rem;
  }

  .year {
    width: 5.5em;
  }

  fieldset {
    margin: 0.75rem 0 0;
    padding: 0.5rem 0 0;
    border: 0;
    border-top: 1px solid #ddd;
  }

  legend {
    padding: 0 0.3rem 0 0;
    font-weight: 600;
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

  .feature small.needs {
    color: #8a5a00;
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
