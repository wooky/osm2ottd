<!-- Test helper: renders `component` with `componentProps`, and `selection` provided as the selection context. -->
<script lang="ts">
  import type { Component } from 'svelte'
  import { setSelection, type Selection } from '../state/selection.svelte'

  let {
    selection,
    component: Inner,
    componentProps = {},
  }: {
    selection: Selection
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    component: Component<any>
    componentProps?: Record<string, unknown>
  } = $props()

  // svelte-ignore state_referenced_locally
  setSelection(selection)
</script>

<Inner {...componentProps} />
