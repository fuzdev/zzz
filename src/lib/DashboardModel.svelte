<script lang="ts">
	import Alert from '@fuzdev/fuz_ui/Alert.svelte';
	import { resolve } from '$app/paths';

	import ModelDetail from './ModelDetail.svelte';
	import { frontend_context } from './frontend.svelte.ts';

	const {
		name
	}: {
		/** The model's name — the `/models/[slug]` param, or a models view tab's `id`. */
		name: string;
	} = $props();

	const app = frontend_context.get();

	const model = $derived(app.models.find_by_name(name));

	// TODO @many consider namespacing under `/llms/`
</script>

<div class="p_sm">
	{#if model}
		<ModelDetail {model} />
	{:else}
		<Alert status="error">
			no model found with name "{name}", maybe
			<button
				type="button"
				class="inline palette_f"
				onclick={() =>
					// TODO UI for choosing provider
					app.models.add({ name, provider_name: 'claude' })}
			>
				create it
			</button>
			or see the <a href={resolve('/models')}>models</a> or
			<a href={resolve('/providers')}>providers</a>
		</Alert>
	{/if}
</div>
