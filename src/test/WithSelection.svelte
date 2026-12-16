<!-- Test helper: renders `component` with `selection` provided as the selection context. -->
<script lang="ts">
  import type { Component } from 'svelte'
  import { setSelection, type Selection } from '../state/selection.svelte'

  let { selection, component: Inner }: { selection: Selection; component: Component } = $props()

  // svelte-ignore state_referenced_locally
  setSelection(selection)
</script>

<Inner />
