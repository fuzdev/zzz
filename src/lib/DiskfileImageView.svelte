<script lang="ts">
	import ConfirmButton from '@fuzdev/fuz_ui/ConfirmButton.svelte';
	import { icon_delete, icon_file } from '@fuzdev/fuz_ui/icons.ts';

	import { frontend_context } from './frontend.svelte.ts';
	import type { Diskfile } from './diskfile.svelte.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import DiskfileContextmenu from './DiskfileContextmenu.svelte';
	import DiskfileDetailsDrawer from './DiskfileDetailsDrawer.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { DISKFILE_UNCOVERED_LABEL, delete_diskfile } from './diskfile_helpers.ts';
	import { to_file_bytes_url } from './file_bytes.ts';

	/*

	An image file: the image from the byte route, fit to the view or at its own size — never its
	text, which isn't read. The route serves only raster types, by extension (`IMAGE_EXTENSIONS`),
	so an SVG, which could run script on zzz's origin, is never shown here.

	*/

	const {
		diskfile,
		tab
	}: {
		diskfile: Diskfile;
		/** The tab showing the file — for its context menu; an image keeps no view state. */
		tab: EditorTab;
	} = $props();

	const app = frontend_context.get();

	const url = $derived(app.api_url ? to_file_bytes_url(app.api_url, diskfile.path) : null);
	const name = $derived(diskfile.path.slice(diskfile.path.lastIndexOf('/') + 1));

	// which bytes failed to load, and the size of the ones that did — new bytes at the same path
	// start clean
	const image_key = $derived(`${diskfile.path}:${diskfile.mtime}`);
	let failed_key: string | null = $state.raw(null);
	const failed = $derived(failed_key === image_key);
	let natural = $state.raw<{ key: string; width: number; height: number } | null>(null);
	const size = $derived(natural?.key === image_key ? natural : null);

	/** Whether the image shows at its own size, scrolling, rather than fit to the view. */
	let actual_size = $state.raw(false);
</script>

<DiskfileContextmenu path={diskfile.path} {tab}>
	<!-- a stacking context, so the details drawer's z-index (over the image it slides across) stays
	inside the view, under the status bar's popovers (`StatusBar`) -->
	<div class="flex height:100% isolation:isolate">
		<div class="flex:1 width_atleast_sm height:100% column">
			{#if diskfile.deleted_on_disk}
				<p class="px_md py_xs color_c_60">deleted on disk</p>
			{:else if diskfile.uncovered}
				<p class="px_md py_xs text_50">{DISKFILE_UNCOVERED_LABEL}</p>
			{:else if url === null}
				<p class="px_md py_xs color_c_60">no backend to load this image from</p>
			{:else if failed}
				<p class="px_md py_xs color_c_60">
					the browser couldn't show this file — it may not be an image, or use a format the browser
					lacks
				</p>
			{/if}
			{#if url !== null && !diskfile.deleted_on_disk && !failed}
				<div class="row gap_sm px_md py_xs">
					<small class="text_50 flex:1">
						{#if size}{size.width} × {size.height}{/if}
					</small>
					<button
						type="button"
						class="plain sized_sm selectable"
						class:selected={actual_size}
						aria-pressed={actual_size}
						title={actual_size ? 'fit the image to the view' : 'show the image at its own size'}
						onclick={() => (actual_size = !actual_size)}
					>
						actual size
					</button>
				</div>
				<div class="image-frame flex:1 min-height:0" class:actual-size={actual_size}>
					<!-- remounted when the file's bytes change, so it loads them -->
					{#key diskfile.mtime}
						<img
							src={url}
							alt={name}
							onload={(e) => {
								const img = e.currentTarget as HTMLImageElement;
								natural = { key: image_key, width: img.naturalWidth, height: img.naturalHeight };
							}}
							onerror={() => {
								failed_key = image_key;
							}}
						/>
					{/key}
				</div>
			{/if}
		</div>

		<DiskfileDetailsDrawer>
			<div class="px_md mb_lg row gap_sm">
				{#if url !== null && !diskfile.deleted_on_disk}
					<a class="chip row" href={url} download={name}>download</a>
				{/if}
				<ConfirmButton
					onconfirm={() => delete_diskfile(app.diskfiles, diskfile.path)}
					position="left"
					class="plain"
					title="delete file"
				>
					<Icon data={icon_delete} />
				</ConfirmButton>
			</div>

			<div class="px_md mb_lg flex flex-direction:column gap_xs width:100%">
				<small class="word-break:break-all width:100%">
					<Icon data={icon_file} />
					{diskfile.path_label}
				</small>
				<small>
					<div>created {diskfile.created_formatted_datetime}</div>
					{#if diskfile.updated_formatted_datetime !== diskfile.created_formatted_datetime}
						<div>updated {diskfile.updated_formatted_datetime}</div>
					{/if}
				</small>
			</div>
		</DiskfileDetailsDrawer>
	</div>
</DiskfileContextmenu>

<style>
	/* a checkerboard behind the image, so its transparent pixels show as such */
	.image-frame {
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		background: repeating-conic-gradient(var(--shade_10) 0% 25%, var(--shade_20) 0% 50%) 50% /
			var(--space_md) var(--space_md);
	}
	.image-frame img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}
	.image-frame.actual-size {
		display: block;
		overflow: auto;
	}
	.image-frame.actual-size img {
		max-width: none;
		max-height: none;
	}
</style>
