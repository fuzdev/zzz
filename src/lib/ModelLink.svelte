<script lang="ts">
	import { page } from '$app/state';
	import type { SvelteHTMLElements } from 'svelte/elements';
	import { DEV } from 'esm-env';

	import type { SvgData } from '@fuzdev/fuz_ui/svg.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';

	import type { Model } from './model.svelte.ts';
	import ProviderLogo from './ProviderLogo.svelte';
	import ModelContextmenu from './ModelContextmenu.svelte';
	import { to_location_path, to_tab_href } from './location.ts';
	import { create_tab_link_onclick } from './nav.ts';
	import type { ViewTabAddress } from './action_specs.ts';

	const {
		model,
		icon,
		children,
		...rest
	}: Omit<SvelteHTMLElements['a'], 'onclick'> & {
		model: Model;
		/**
		 * Icon rendered before the model name, `'logo'` for the provider's brand logo.
		 * `children` replaces the icon and the name, so passing it with an icon logs an
		 * error in development.
		 */
		icon?: SvgData | 'logo' | undefined;
	} = $props();

	if (DEV) {
		$effect.pre(() => {
			if (icon && children) {
				console.error('icon and children are mutually exclusive');
			}
		});
	}

	const address: ViewTabAddress = $derived({ kind: 'view', view: 'models', id: model.name });
	const href = $derived(to_tab_href(model.app, address));
	const selected = $derived(page.url.pathname === to_location_path(address, null, null));
	const onclick = $derived(create_tab_link_onclick(model.app, address));
</script>

<!-- TODO this contextmenu appears as a duplicate, I think a de-duped key is the best fix, not manually disabling it -->
<ModelContextmenu {model}>
	<a {...rest} {href} {onclick} class={['selected-plain', rest.class]} class:selected>
		{#if children}
			{@render children()}
		{:else}
			{#if icon === 'logo'}
				<ProviderLogo name={model.provider_name} />&nbsp;
			{:else if icon}
				<Icon data={icon} />&nbsp;
			{/if}{model.name}
		{/if}
	</a>
</ModelContextmenu>
