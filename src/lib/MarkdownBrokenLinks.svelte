<script lang="ts">
	import type { SvelteHTMLElements } from 'svelte/elements';

	import { frontend_context } from './frontend.svelte.ts';
	import { to_markdown_link_title, type MarkdownLink } from './markdown_links.ts';

	/**
	 * A markdown document's broken links — relative paths the file index says
	 * are missing — each a button. Renders nothing when there are none.
	 *
	 * @module
	 */

	const {
		links,
		onselect,
		attrs
	}: {
		/** The document's links, from `to_markdown_links`; only the broken ones are listed. */
		links: ReadonlyArray<MarkdownLink>;
		/** Called with the link's position in `links` when it's clicked. */
		onselect: (index: number, link: MarkdownLink) => void;
		attrs?: SvelteHTMLElements['section'] | undefined;
	} = $props();

	const app = frontend_context.get_maybe();

	const broken = $derived(
		links.flatMap((link, index) => (link.status === 'broken' ? [{ link, index }] : []))
	);
</script>

{#if broken.length}
	<section {...attrs}>
		<h4 class="mb_xs">
			broken links&nbsp;<small class="negative_50">{broken.length}</small>
		</h4>
		<menu class="unstyled">
			{#each broken as { link, index } (index)}
				<button
					type="button"
					class="broken-link plain listitem sized_sm"
					title={to_markdown_link_title(link, null, app?.home_dir ?? null) ?? undefined}
					onclick={() => onselect(index, link)}
				>
					<span class="ellipsis">{link.text || link.reference}</span>
					{#if link.text && link.text !== link.reference}
						<small class="ellipsis font_family_mono text_50">{link.reference}</small>
					{/if}
				</button>
			{/each}
		</menu>
	</section>
{/if}

<style>
	.broken-link {
		flex-direction: column;
		align-items: flex-start;
	}
</style>
