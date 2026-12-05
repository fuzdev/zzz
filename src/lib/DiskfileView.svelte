<script lang="ts" module>
	import type { Component } from 'svelte';

	import type { Diskfile } from './diskfile.svelte.ts';
	import type { DiskfilePath } from './diskfile_types.ts';
	import DiskfileAudioView from './DiskfileAudioView.svelte';
	import DiskfileEditorView from './DiskfileEditorView.svelte';
	import DiskfileMarkdownView from './DiskfileMarkdownView.svelte';
	import DiskfileTranscriptView from './DiskfileTranscriptView.svelte';
	import type { DiskfileContentKind } from './diskfile_content_kind.ts';

	/** The props a file viewer is given — one that never modifies its file (audio) ignores `onmodified`. */
	export interface DiskfileViewerProps {
		diskfile: Diskfile;
		onmodified?: (path: DiskfilePath) => void;
	}

	/** How a file is shown, by its content kind (`to_diskfile_content_kind`). */
	export const DISKFILE_VIEWERS: Readonly<
		Record<DiskfileContentKind, Component<DiskfileViewerProps>>
	> = {
		audio: DiskfileAudioView,
		transcript: DiskfileTranscriptView,
		markdown: DiskfileMarkdownView,
		other: DiskfileEditorView
	};
</script>

<script lang="ts">
	import { to_diskfile_content_kind } from './diskfile_content_kind.ts';

	/*

	The one place that picks how a file is shown: by its content kind (`DISKFILE_VIEWERS`).

	Keyed on the file, so a switch mounts a fresh view: what a view holds for the file it shows - a
	caret, the outline's lights, a playback position, an error - never carries over to the next.
	What should outlive a switch lives in app state (`DiskfileEditorState`, `Workspace`, `Ui`).

	*/

	const { diskfile, onmodified }: DiskfileViewerProps = $props();

	const Viewer = $derived(DISKFILE_VIEWERS[to_diskfile_content_kind(diskfile.path)]);
</script>

<!-- TODO remember each file's scroll and caret in its `DiskfileEditorState`, so a return to a tab picks up where it left off -->
{#key diskfile}
	<Viewer {diskfile} {onmodified} />
{/key}
