<script lang="ts">
	import { fade } from 'svelte/transition';
	import CopyToClipboard from '@fuzdev/fuz_ui/CopyToClipboard.svelte';
	import { random_item } from '@fuzdev/fuz_util/random.ts';
	import ConfirmButton from '@fuzdev/fuz_ui/ConfirmButton.svelte';

	import PartView from './PartView.svelte';
	import {
		icon_add,
		icon_delete,
		icon_file,
		icon_part,
		icon_prompt,
		icon_remove,
		icon_sort
	} from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import PromptStats from './PromptStats.svelte';
	import PartList from './PartList.svelte';
	import ContentPreview from './ContentPreview.svelte';
	import { Part } from './part.svelte.ts';
	import PromptContextmenu from './PromptContextmenu.svelte';
	import DiskfilePickerDialog from './DiskfilePickerDialog.svelte';
	import PromptList from './PromptList.svelte';
	import EditableText from './EditableText.svelte';
	import TutorialForDatabase from './TutorialForDatabase.svelte';
	import TutorialForPrompts from './TutorialForPrompts.svelte';
	import { DURATION_SM } from './helpers.ts';
	import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

	/*

	The prompts view (`ViewTabView`): the prompt list, beside the prompt `prompt_id` names — a
	prompt's own tab — or, in the prompts tab, a way to pick or make one.

	*/

	const {
		prompt_id
	}: {
		/** The prompt this tab shows, if it's a prompt's. */
		prompt_id?: Uuid | undefined;
	} = $props();

	const app = frontend_context.get();

	const prompt = $derived(
		prompt_id === undefined ? undefined : app.prompts.items.by_id.get(prompt_id)
	);

	// TODO hovering/selecting parts should show them hovered/selected in both the grid and list

	// TODO clicking the parts should select them, and then selected one should show its name input (or just on hover/tap? what signifier?)

	// TODO history of prompt states (opt in snapshots? also autosave?) using cell builtins/helpers, like file state but generalized for all cells? the json-based, set_json stuff

	let show_diskfile_picker = $state.raw(false);

	// Create and add a Text part
	const add_text_part = () => {
		if (!prompt) return;

		const part = Part.create(app, {
			type: 'text',
			content: ''
		});

		prompt.add_part(part);
	};

	// Create and add a Diskfile part
	const add_diskfile_part = () => {
		if (!prompt) return;

		// Show the diskfile picker dialog
		show_diskfile_picker = true;
	};

	// a prompt made on purpose opens pinned, as a new chat does
	const create_prompt = (): void => {
		app.prompts.show(app.prompts.add().id, true);
	};
</script>

<div class="flex width:100% height:100%">
	<div class="column-fixed">
		<div class="p_sm pl_0">
			<div class="row gap_xs2 mb_xs pl_xs2">
				<button
					type="button"
					class="plain width:100% justify-content:start"
					onclick={create_prompt}
				>
					<Icon data={icon_add} />&nbsp; new prompt
				</button>
				{#if app.prompts.items.size > 1}
					<button
						type="button"
						class="plain sized_sm selectable deselectable"
						class:selected={app.prompts.show_sort_controls}
						title="toggle sort controls"
						onclick={() => app.prompts.toggle_sort_controls()}
					>
						<Icon data={icon_sort} />
					</button>
				{/if}
			</div>
			<PromptList />
		</div>
		<TutorialForDatabase />
		<TutorialForPrompts />
	</div>

	{#if prompt}
		<PromptContextmenu {prompt}>
			<div class="column-fixed pr_sm">
				<section class="column-section">
					<div class="font_size_lg flex align-items:center">
						<Icon data={icon_prompt} />
						<EditableText bind:value={prompt.name} />
					</div>
					<div class="column">
						<small>created {prompt.created_formatted_short_date}</small>
						<small>
							{prompt.parts.length}
							part{#if prompt.parts.length !== 1}s{/if}
						</small>
					</div>
					<div class="row gap_xs py_xs">
						<!-- disabled while a file part loads, so a copy never holds its placeholder -->
						<CopyToClipboard text={prompt.content_loading ? null : prompt.content} class="plain" />
						<div class="flex:1">
							<PromptStats {prompt} />
						</div>
						<ConfirmButton
							onconfirm={() => prompt && app.prompts.remove(prompt)}
							title="delete prompt {'"' + prompt.name + '"'}"
							class="plain icon-button"
						>
							<Icon data={icon_delete} />
							{#snippet popover_button_content()}<Icon data={icon_delete} />{/snippet}
						</ConfirmButton>
					</div>
					<ContentPreview content={prompt.content} />
				</section>
				<section class="column-section">
					<header class="font_size_lg mb_lg"><Icon data={icon_part} /> parts</header>
					<PartList
						parts={prompt.parts}
						{prompt}
						onreorder={(from_index, to_index) => {
							prompt?.reorder_parts(from_index, to_index);
						}}
					/>
				</section>
			</div>

			<div class="column-fluid">
				<div class="column-bg-1 column gap_md p_sm">
					<div class="flex justify-content:space-between">
						<div class="flex flex-wrap:wrap gap_xs">
							<button type="button" class="plain font_size_sm" onclick={add_text_part}>
								<div class="row white-space:nowrap">
									<Icon data={icon_part} />&nbsp; add text
								</div>
							</button>
							<button
								type="button"
								class="plain font_size_sm"
								onclick={add_diskfile_part}
								disabled={!app.diskfiles.index.size}
							>
								<div class="row white-space:nowrap">
									<Icon data={icon_file} />&nbsp; add file
								</div>
							</button>
							<ConfirmButton
								onconfirm={() => prompt?.remove_all_parts()}
								disabled={!prompt.parts.length}
								class="plain font_size_sm"
							>
								<div class="row white-space:nowrap">
									<Icon data={icon_remove} />&nbsp; remove all
								</div>
							</ConfirmButton>
						</div>
					</div>
					<ul
						class="unstyled grid gap_md"
						style:grid-template-columns="repeat(auto-fill, minmax(300px, 1fr))"
					>
						{#each prompt.parts as part (part.id)}
							<li in:fade={{ duration: DURATION_SM }}>
								<!-- the extra wrapper makes the grid items not stretch vertically -->
								<div class="shade_00 border_radius_xs p_sm">
									<PartView {part} owner={prompt} />
								</div>
							</li>
						{/each}
					</ul>
				</div>
			</div>
		</PromptContextmenu>
	{:else if prompt_id !== undefined}
		<!-- a prompt's tab whose prompt is gone (prompts live in page memory, so a reload's) -->
		<div class="box height:100% flex:1">
			<p>this prompt was deleted</p>
		</div>
	{:else if app.prompts.items.size}
		<div class="box height:100% flex:1" in:fade={{ duration: DURATION_SM }}>
			<p>
				select a prompt from the list or
				<button type="button" class="inline palette_d" onclick={create_prompt}>create one</button>
				or
				<button
					type="button"
					class="inline palette_f"
					onclick={() => {
						app.prompts.show(random_item(app.prompts.ordered_items).id);
					}}
				>
					go fish
				</button>?
			</p>
		</div>
	{:else}
		<div class="box height:100% flex:1" in:fade={{ duration: DURATION_SM }}>
			<p>
				no prompts yet,
				<button type="button" class="inline palette_d" onclick={create_prompt}>
					create a new prompt
				</button>?
			</p>
		</div>
	{/if}
</div>

<DiskfilePickerDialog
	bind:show={show_diskfile_picker}
	onpick={(path) => {
		if (!prompt || !path) return false;

		const part = Part.create(app, {
			type: 'diskfile',
			path
		});

		prompt.add_part(part);
		return true;
	}}
/>
