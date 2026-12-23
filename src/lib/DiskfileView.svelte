<!--
@component

A file's view, picked by the file's content kind (`DISKFILE_VIEWERS`).

Each tab and file mounts a fresh view, so what a view holds, such as the outline's lights or a
playback position, never carries over to the next. What should outlive a switch lives in app state:
the file's editing in `DiskfileEditorState`, the tab's view state in `EditorTab`, and the layout in
`Workspace`.
-->
<script lang="ts" module>
	import type { Component } from 'svelte';

	import type { Diskfile } from './diskfile.svelte.ts';
	import type { DiskfilePath } from './diskfile_types.ts';
	import DiskfileAudioView from './DiskfileAudioView.svelte';
	import DiskfileEditorView from './DiskfileEditorView.svelte';
	import DiskfileImageView from './DiskfileImageView.svelte';
	import DiskfileMarkdownView from './DiskfileMarkdownView.svelte';
	import DiskfileTranscriptView from './DiskfileTranscriptView.svelte';
	import { to_diskfile_content_kind, type DiskfileContentKind } from './diskfile_content_kind.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';

	/**
	 * The props a file viewer is given. One that never modifies its file, such as an image's, ignores
	 * `onmodified`.
	 */
	export interface DiskfileViewerProps {
		diskfile: Diskfile;
		/** The tab showing the file. View state that should outlive the viewer goes on it (`EditorTab`). */
		tab: EditorTab;
		/**
		 * Called when `DiskfileEditorState.content_was_modified_by_user` turns true, and at mount when it
		 * already is. It may be called again while it stays true.
		 */
		onmodified?: (path: DiskfilePath) => void;
	}

	/** How a file is shown, by its content kind (`to_diskfile_content_kind`). */
	export const DISKFILE_VIEWERS: Readonly<
		Record<DiskfileContentKind, Component<DiskfileViewerProps>>
	> = {
		audio: DiskfileAudioView,
		image: DiskfileImageView,
		transcript: DiskfileTranscriptView,
		markdown: DiskfileMarkdownView,
		other: DiskfileEditorView
	};
</script>

<script lang="ts">
	const { diskfile, tab, onmodified }: DiskfileViewerProps = $props();

	const Viewer = $derived(DISKFILE_VIEWERS[to_diskfile_content_kind(diskfile.path)]);
</script>

{#key tab}
	{#key diskfile}
		<Viewer {diskfile} {tab} {onmodified} />
	{/key}
{/key}
