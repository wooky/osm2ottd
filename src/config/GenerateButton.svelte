<script lang="ts">
  import { buildGenerateRequest, requestProblem, type GenerateRequest } from '../generate/request'
  import { generateStub } from '../generate/stub'
  import { getSelection } from '../state/selection.svelte'

  let {
    onGenerate = generateStub,
  }: {
    /** Receives the request; the conversion stub until the real pipeline exists. */
    onGenerate?: (request: GenerateRequest) => void
  } = $props()

  const selection = getSelection()
  const problem = $derived(requestProblem(selection.snapshot))
</script>

<button
  type="button"
  class="generate"
  disabled={problem !== null}
  title={problem ?? undefined}
  onclick={() => onGenerate(buildGenerateRequest(selection.snapshot))}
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
