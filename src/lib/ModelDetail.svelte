<script lang="ts">
	// @slop Claude Sonnet 3.7

	import { page } from '$app/state';
	import type { SvelteHTMLElements } from 'svelte/elements';

	import ModelLink from './ModelLink.svelte';
	import ProviderLink from './ProviderLink.svelte';
	import type { Model } from './model.svelte.ts';
	import { icon_add, icon_error, icon_model } from '@fuzdev/fuz_ui/icons.ts';
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import ModelContextmenu from './ModelContextmenu.svelte';
	import { to_location_path } from './location.ts';

	const {
		model,
		attrs
	}: {
		model: Model;
		attrs?: SvelteHTMLElements['div'] | undefined;
	} = $props();

	const app = frontend_context.get();

	const at_detail_page = $derived(
		page.url.pathname ===
			to_location_path({ kind: 'view', view: 'models', id: model.name }, null, null)
	);

	// TODO get model metadata, probably both at build time and runtime for the best UX

	// TODO add custom models/providers, show in the UI when they're in a bad state
</script>

<!-- `Contextmenu`'s element is `display: contents`, so the panel is an inner element -->
<ModelContextmenu tag="div" {model}>
	<div {...attrs} class={['panel p_lg', attrs?.class]}>
		<section class="row mb_xl3">
			<div class="icon-container">
				<Svg data={icon_model} size="var(--icon_size_xl)" />
			</div>
			<div class="pl_xl">
				{#if at_detail_page}
					<h1 class="mb_md">
						{model.name}
					</h1>
				{:else}
					<h2>
						<ModelLink {model} />
					</h2>
				{/if}
				<div class="ml_sm mb_md">
					<ProviderLink provider={model.provider} icon="logo" class="font_size_lg" />
					{#if model.provider && !model.provider.available}
						<span class="font_size_md color_c_60 ml_sm">
							<Icon data={icon_error} />
							{model.provider.status && !model.provider.status.available
								? model.provider.status.error
								: 'unavailable'}
						</span>
					{/if}
				</div>
				{#if model.tags.length}
					<ul class="unstyled flex gap_xs">
						{#each model.tags as tag (tag)}
							<small class="chip font-weight:400">{tag}</small>
						{/each}
					</ul>
				{/if}
			</div>
		</section>

		<aside class="mt_xl3 width_atmost_md">
			⚠️ This should show model info, but the APIs for ChatGPT and Claude do not provide metadata
			like context window size, output token limit, and other details. Gemini however does. It looks
			like we'll have to maintain hardcoded metadata for models, probably extending what we can
			retrieve from each API.
		</aside>
		<section class="flex gap_xs">
			<button
				type="button"
				class="palette_d"
				onclick={() => app.chats.add(undefined, true).add_thread(model)}
			>
				<Icon data={icon_add} />&nbsp; create a new chat
			</button>
		</section>
		<!-- TODO do something like this when the warning above is addressed -->
		<!-- <section>
			<div>
				{#if model.context_window}
					<div>
						<strong>context window:</strong>
						{model.context_window.toLocaleString()} tokens
					</div>
				{/if}
				{#if model.output_token_limit}
					<div>
						<strong>output limit:</strong>
						{model.output_token_limit.toLocaleString()} tokens
					</div>
				{/if}
				{#if model.parameter_count}
					<div>
						<strong>parameters:</strong>
						{model.parameter_count.toLocaleString()}B
					</div>
				{/if}
				{#if model.filesize}
					<div>
						<strong>file size:</strong>
						{format_gigabytes(model.filesize)}
					</div>
				{/if}
				{#if model.architecture}
					<div>
						<strong>architecture:</strong>
						{model.architecture}
					</div>
				{/if}
				{#if model.embedding_length}
					<div>
						<strong>embedding length:</strong>
						{model.embedding_length.toLocaleString()}
					</div>
				{/if}
				{#if model.training_cutoff}
					<div>
						<strong>training cutoff:</strong>
						{model.training_cutoff}
					</div>
				{/if}
			</div>

			{#if model.cost_input || model.cost_output}
				<section>
					<h3>pricing</h3>
					{#if model.cost_input}
						<div><strong>input:</strong> ${model.cost_input.toFixed(2)} / 1M tokens</div>
					{/if}
					{#if model.cost_output}
						<div><strong>output:</strong> ${model.cost_output.toFixed(2)} / 1M tokens</div>
					{/if}
				</section>
			{/if}
		</section> -->
	</div>
</ModelContextmenu>

<style>
	.icon-container {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: var(--icon_size_xl);
		line-height: 1;
	}
</style>
