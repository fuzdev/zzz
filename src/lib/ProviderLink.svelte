<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SvelteHTMLElements } from 'svelte/elements';
	import { page } from '$app/state';
	import { DEV } from 'esm-env';

	import type { SvgData } from '@fuzdev/fuz_ui/svg.ts';
	import { icon_provider } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from './Icon.svelte';

	import type { Provider } from './provider.svelte.ts';
	import ProviderLogo from './ProviderLogo.svelte';
	import { to_location_path } from './location.ts';

	const {
		provider,
		icon,
		icon_props,
		label = 'title',
		fallback,
		children,
		...rest
	}: SvelteHTMLElements['a'] & {
		provider: Provider | null | undefined;
		/**
		 * Icon rendered before the label. `SvgData` renders via `Svg`;
		 * `'logo'` renders the provider's brand logo.
		 */
		icon?: SvgData | 'logo' | undefined;
		/**
		 * Props forwarded to the rendered icon, `ProviderLogo` or `Svg`.
		 */
		icon_props?: Record<string, any> | undefined;
		/**
		 * Which provider field labels the link. Defaults to `'title'`.
		 */
		label?: 'title' | 'name' | undefined;
		fallback?: Snippet | undefined;
	} = $props();

	if (DEV) {
		$effect.pre(() => {
			if (icon && children) {
				console.error('icon and children are mutually exclusive');
			}
		});
	}

	const href = $derived(
		provider
			? to_location_path({ kind: 'view', view: 'providers', id: provider.name }, null, null)
			: null
	);
	const selected = $derived(href !== null && page.url.pathname === href);
</script>

<!-- whitespace is tricky here, the icon branches control it with an explicit nbsp -->
{#if provider}
	<a {...rest} {href} class="selected-plain" class:selected>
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
