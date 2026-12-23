<!--
@component

The status bar's recorder item. It shows while a recording is starting, under way, or being saved,
with the controls to pause and stop. Afterward it shows what went wrong, if anything did, until
that's dismissed or another recording starts.
-->
<script lang="ts">
	import { icon_close, icon_pause, icon_stop } from '@fuzdev/fuz_ui/icons.ts';

	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { to_home_path } from './diskfile_helpers.ts';
	import { icon_record } from './media_icons.ts';
	import type { Recorder } from './recorder.svelte.ts';
	import { format_recording_duration } from './recording_helpers.ts';

	const {
		recorder
	}: {
		recorder: Recorder;
	} = $props();

	const { status, path, error, duration } = $derived(recorder);
	const filename = $derived(path?.slice(path.lastIndexOf('/') + 1));
	const duration_text = $derived(format_recording_duration(duration));
</script>

{#if status !== 'idle' || error !== null}
	<div class="recorder-indicator status-bar-item" role="status">
		{#if status === 'starting'}
			<span class="dot"></span>
			<span>opening the microphone…</span>
			<button type="button" class="plain sized_sm" title="cancel" onclick={() => recorder.stop()}>
				<Icon data={icon_close} />
			</button>
		{:else if status === 'recording' || status === 'paused'}
			<span class="dot" class:live={status === 'recording'}></span>
			<span>{status}</span>
			<span class="font_family_mono">{duration_text}</span>
			{#if filename}
				<small class="ellipsis text_50" title={path && to_home_path(path, recorder.app.home_dir)}>
					{filename}
				</small>
			{/if}
			<label
				class="row gap_xs3 mb_0"
				title="transcribe the recording, on this machine, once it's saved"
			>
				<input type="checkbox" class="sized_sm" bind:checked={recorder.transcribe_on_stop} />
				<small>transcribe</small>
			</label>
			{#if status === 'recording'}
				<button
					type="button"
					class="plain sized_sm"
					title="pause recording"
					onclick={() => recorder.pause()}
				>
					<Icon data={icon_pause} />
				</button>
			{:else}
				<button
					type="button"
					class="plain sized_sm"
					title="resume recording"
					onclick={() => recorder.resume()}
				>
					<Icon data={icon_record} />
				</button>
			{/if}
			<button
				type="button"
				class="plain sized_sm"
				title="stop recording"
				onclick={() => recorder.stop()}
			>
				<Icon data={icon_stop} />
			</button>
		{:else if status === 'stopping'}
			<span class="dot"></span>
			<span>saving the recording…</span>
			<span class="font_family_mono">{duration_text}</span>
		{:else if error !== null}
			<span class="color_c_60 ellipsis" title={error}>recording: {error}</span>
			<button
				type="button"
				class="plain sized_sm"
				title="dismiss"
				onclick={() => {
					recorder.error = null;
				}}
			>
				<Icon data={icon_close} />
			</button>
		{/if}
	</div>
{/if}

<style>
	.recorder-indicator {
		display: flex;
		align-items: center;
		gap: var(--space_sm);
		min-width: 0;
	}
	.dot {
		flex-shrink: 0;
		width: var(--space_sm);
		height: var(--space_sm);
		border-radius: 50%;
		background-color: var(--text_50);
	}
	.dot.live {
		background-color: var(--palette_c_50);
		animation: recorder-pulse 1.2s ease-in-out infinite;
	}
	@keyframes recorder-pulse {
		50% {
			opacity: 0.3;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.dot.live {
			animation: none;
		}
	}
</style>
