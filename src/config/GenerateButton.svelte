<script lang="ts">
  import { getGeneration } from '../generate/generation.svelte'
  import { buildGenerateRequest, requestProblem, type GenerateRequest } from '../generate/request'
  import { getSelection } from '../state/selection.svelte'

  let {
    onGenerate,
  }: {
    /** Receives the request. Defaults to starting a heightmap run (see generation.svelte.ts). */
    onGenerate?: (request: GenerateRequest) => void
  } = $props()

  const selection = getSelection()
  const generation = getGeneration()
  const generate = (request: GenerateRequest) =>
    onGenerate ? onGenerate(request) : generation?.start(request)
  const problem = $derived(requestProblem(selection.snapshot))
</script>

<button
  type="button"
  class="generate"
  disabled={problem !== null}
  title={problem ?? undefined}
  onclick={() => generate(buildGenerateRequest(selection.snapshot))}
>
  Generate
</button>

<style>
  .generate {
    margin-left: auto;
    padding: 0.35rem 1rem;
    font-weight: 600;
  }
</style>
