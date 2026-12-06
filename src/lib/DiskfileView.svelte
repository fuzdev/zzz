<script lang="ts" module>
	import type { Component } from 'svelte';

	import type { Diskfile } from './diskfile.svelte.ts';
	import type { DiskfilePath } from './diskfile_types.ts';
	import DiskfileAudioView from './DiskfileAudioView.svelte';
	import DiskfileEditorView from './DiskfileEditorView.svelte';
	import DiskfileImageView from './DiskfileImageView.svelte';
	import DiskfileMarkdownView from './DiskfileMarkdownView.svelte';
	import DiskfileTranscriptView from './DiskfileTranscriptView.svelte';
	import type { DiskfileContentKind } from './diskfile_content_kind.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';

	/**
	 * The props a file viewer is given — one that never modifies its file (audio, an image) ignores
	 * `onmodified`, and one with no view state to keep ignores `tab`.
	 */
	export interface DiskfileViewerProps {
		diskfile: Diskfile;
		/** The tab showing the file, whose view state the viewer reads and keeps (`EditorTab`). */
		tab: EditorTab;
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
	import { to_diskfile_content_kind } from './diskfile_content_kind.ts';

	/*

	The one place that picks how a file is shown: by its content kind (`DISKFILE_VIEWERS`).

	Keyed on the tab and the file, so a switch mounts a fresh view: what a view holds for the file it
	shows - the outline's lights, a playback position, an error - never carries over to the next.
	What should outlive a switch lives in app state: the file's editing (`DiskfileEditorState`), the
	tab's view state - the markdown mode, the compare, the caret and scroll, saved as the view hides
	and restored as it shows (`editor_tab_view_position.svelte.ts`) - and the layout (`Workspace`).

	*/

	const { diskfile, tab, onmodified }: DiskfileViewerProps = $props();

	const Viewer = $derived(DISKFILE_VIEWERS[to_diskfile_content_kind(diskfile.path)]);
</script>

{#key tab}
	{#key diskfile}
		<Viewer {diskfile} {tab} {onmodified} />
	{/key}
{/key}
