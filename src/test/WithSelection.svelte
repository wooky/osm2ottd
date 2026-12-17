<!-- Test helper: renders `component` with `componentProps`, and `selection` (and optionally `generation`) provided as context. -->
<script lang="ts">
  import type { Component } from 'svelte'
  import { setGeneration, type Generation } from '../generate/generation.svelte'
  import { setSelection, type Selection } from '../state/selection.svelte'

  let {
    selection,
    generation,
    component: Inner,
    componentProps = {},
  }: {
    selection: Selection
    generation?: Generation
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    component: Component<any>
    componentProps?: Record<string, unknown>
  } = $props()

  // svelte-ignore state_referenced_locally
  setSelection(selection)
  // svelte-ignore state_referenced_locally
  if (generation) setGeneration(generation)
</script>

<Inner {...componentProps} />
