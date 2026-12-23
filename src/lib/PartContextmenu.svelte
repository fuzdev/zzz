<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import Contextmenu from '@fuzdev/fuz_ui/Contextmenu.svelte';
	import ContextmenuEntry from '@fuzdev/fuz_ui/ContextmenuEntry.svelte';
	import ContextmenuSubmenu from '@fuzdev/fuz_ui/ContextmenuSubmenu.svelte';
	import type { OmitStrict } from '@fuzdev/fuz_util/types.ts';
	import Dialog from '@fuzdev/fuz_ui/Dialog.svelte';
	import DialogContent from '@fuzdev/fuz_ui/DialogContent.svelte';

	import type { PartUnion } from './part.svelte.ts';
	import { icon_delete, icon_edit, icon_part } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import ContextmenuCopyEntry from '@fuzdev/fuz_ui/ContextmenuCopyEntry.svelte';
	import PartView from './PartView.svelte';
	import { get_part_type_icon, type PartOwner } from './part_helpers.ts';
	import ContextmenuToggleEntry from '@fuzdev/fuz_ui/ContextmenuToggleEntry.svelte';

	const {
		part,
		owner,
		...rest
	}: OmitStrict<ComponentProps<typeof Contextmenu>, 'entries'> & {
		part: PartUnion;
		/** What the part belongs to — without one, there's no delete entry. */
		owner?: PartOwner | undefined;
		children: Snippet;
	} = $props();

	let show_editor = $state.raw(false);
</script>

<Contextmenu {...rest} {entries} />

{#snippet entries()}
	<ContextmenuSubmenu icon={get_part_type_icon(part)}>
		part

		{#snippet menu()}
			<!-- TODO @many maybe a copy submenu on this item with copy id, name, etc, leverage generic cells -->
			<!-- a file part's content is loaded on click when it isn't yet. The entry stays after a
			failed read, to say why. An empty file has none, judged by its content (maybe a draft) once
			loaded, else by its size on disk -->
			{#if part.type !== 'diskfile' ||
				(part.content_status !== undefined &&
					(part.content_status !== 'unloadable' || part.diskfile?.content_error != null) &&
					(part.content == null ? part.diskfile?.size !== 0 : part.content !== ''))
			}
				<ContextmenuCopyEntry
					content={part.content ?? undefined}
					load_content={part.type === 'diskfile' && part.content_status !== 'loaded'
						? async () => {
								// throws, so the entry says why, when the file can't load
								if (part.diskfile) await part.app.diskfiles.load_content(part.diskfile);
								return part.content;
							}
						: undefined}
					label="copy content"
					preview={part.content_preview ?? ''}
				/>
			{/if}

			<ContextmenuToggleEntry bind:enabled={part.enabled} label="part" />

			<ContextmenuEntry
				icon={icon_edit}
				run={() => {
					show_editor = true;
				}}
			>
				<span>edit part</span>
			</ContextmenuEntry>

			{#if owner}
				<ContextmenuEntry
					icon={icon_delete}
					run={() => {
						// TODO @many better confirmation
						// eslint-disable-next-line no-alert
						if (confirm(`Are you sure you want to delete this part "${part.name || 'unnamed'}"?`)) {
							owner.remove_part(part.id);
						}
					}}
				>
					<span>delete part</span>
				</ContextmenuEntry>
			{/if}
		{/snippet}
	</ContextmenuSubmenu>
{/snippet}

{#if show_editor}
	<Dialog onclose={() => (show_editor = false)}>
		<DialogContent>
			<h2 class="mt_0 mb_sm"><Icon data={icon_part} /> edit part</h2>
			<PartView {part} {owner} />
		</DialogContent>
	</Dialog>
{/if}
