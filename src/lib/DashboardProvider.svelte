<script lang="ts">
	import Alert from '@fuzdev/fuz_ui/Alert.svelte';
	import { BROWSER } from 'esm-env';
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';

	import ProviderDetail from './ProviderDetail.svelte';
	import { frontend_context } from './frontend.svelte.ts';

	const {
		name
	}: {
		/** The provider's name — the `/providers/[slug]` param, or a providers view tab's `id`. */
		name: string;
	} = $props();

	const app = frontend_context.get();

	const provider = $derived(app.providers.find_by_name(name));

	// TODO @many consider namespacing under `/llms/`

	// TODO should you be able to create arbitrary providers from a name?
</script>

<div class="p_sm">
	{#if provider}
		<ProviderDetail {provider} />
	{:else if BROWSER}
		<Alert status="error">
			no provider found with name "{name}"
		</Alert>
	{:else}
		<!-- for SSR - is the animation what we want? better than nothing? -->
		<PendingAnimation running />
	{/if}
</div>
