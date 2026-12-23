<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SvelteHTMLElements } from 'svelte/elements';
	import { page } from '$app/state';
	import { DEV } from 'esm-env';

	import type { SvgData } from '@fuzdev/fuz_ui/svg.ts';
	import { icon_provider } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';

	import type { Provider } from './provider.svelte.ts';
	import ProviderLogo from './ProviderLogo.svelte';
	import { to_location_path, to_tab_href } from './location.ts';
	import { create_tab_link_onclick } from './nav.ts';
	import type { ViewTabAddress } from './action_specs.ts';

	const {
		provider,
		icon,
		icon_props,
		label = 'title',
		fallback,
		children,
		...rest
	}: Omit<SvelteHTMLElements['a'], 'onclick'> & {
		provider: Provider | null | undefined;
		/**
		 * Icon rendered before the label, `'logo'` for the provider's brand logo.
		 * `children` replaces the icon and the label, so passing it with an icon logs an
		 * error in development.
		 */
		icon?: SvgData | 'logo' | undefined;
		/** Props for the rendered icon: `ProviderLogo` for `'logo'`, else `Icon`. */
		icon_props?: Record<string, any> | undefined;
		/**
		 * Which provider field labels the link.
		 *
		 * @default 'title'
		 */
		label?: 'title' | 'name' | undefined;
		/** Shown without a `provider`, in place of a "missing provider" label. */
		fallback?: Snippet | undefined;
	} = $props();

	if (DEV) {
		$effect.pre(() => {
			if (icon && children) {
				console.error('icon and children are mutually exclusive');
			}
		});
	}

	const address: ViewTabAddress | null = $derived(
		provider ? { kind: 'view', view: 'providers', id: provider.name } : null
	);
	const href = $derived(provider && address ? to_tab_href(provider.app, address) : null);
	const selected = $derived(
		address !== null && page.url.pathname === to_location_path(address, null, null)
	);
	const onclick = $derived(
		provider && address ? create_tab_link_onclick(provider.app, address) : undefined
	);
</script>

<!-- whitespace is tricky here, the icon branches control it with an explicit nbsp -->
{#if provider}
	<a {...rest} {href} {onclick} class={['selected-plain', rest.class]} class:selected>
		{#if children}
			{@render children()}
		{:else}
			{#if icon === 'logo'}
				<ProviderLogo name={provider.name} {...icon_props} />&nbsp;
			{:else if icon}
				<Icon data={icon} {...icon_props} />&nbsp;
			{/if}{label === 'name' ? provider.name : provider.title}
		{/if}
	</a>
{:else if fallback}
	{@render fallback()}
{:else}
	<small class="font_family_mono color_c_60"><Icon data={icon_provider} /> missing provider</small>
{/if}
