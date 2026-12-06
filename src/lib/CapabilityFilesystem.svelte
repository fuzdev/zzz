<script lang="ts">
	import PendingAnimation from '@fuzdev/fuz_ui/PendingAnimation.svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import { to_home_path } from './diskfile_helpers.ts';

	const app = frontend_context.get();
	const { capabilities } = app;

	const zzz_dir = $derived(app.zzz_dir);
	const scoped_dirs = $derived(app.scoped_dirs);

	// project roots that aren't in the original scoped_dirs
	const project_roots = $derived(
		app.projects.items.values.map((p) => p.root).filter((p) => !scoped_dirs.includes(p))
	);
</script>

<div
	class="chip plain flex:1 font_size_xl px_xl flex-direction:column mb_xl width_atmost_sm"
	style:display="inline-flex"
	style:align-items="flex-start"
	style:font-weight="400"
	class:palette_b={capabilities.filesystem.status === 'success'}
	class:palette_c={capabilities.filesystem.status === 'failure'}
	class:palette_d={capabilities.filesystem.status === 'pending'}
	class:palette_e={capabilities.filesystem.status === 'initial'}
>
	<div class="column justify-content:center gap_xs p_md" style:min-height="80px">
		<div class="font_size_xl">
			filesystem
			{capabilities.filesystem.status === 'success'
				? 'available'
				: capabilities.filesystem.status === 'failure'
					? 'unavailable'
					: capabilities.filesystem.status === 'pending'
						? 'loading'
						: 'not initialized'}
			{#if capabilities.filesystem.status === 'pending'}
				<PendingAnimation inline />
			{/if}
		</div>
		<div class="column gap_xs3 font_family_mono">
			{#if app.session_error !== null}
				<!-- shown from a failed load until one succeeds (retries run meanwhile), and the
				button stays enabled while a retry runs so it keeps focus (`disabled` would
				blur it) — `load_session` ignores clicks while pending -->
				<small role="status">session failed to load: {app.session_error}</small>
				<div class="row gap_xs">
					<button
						type="button"
						class="sized_sm"
						aria-disabled={app.session_status === 'pending'}
						onclick={() => app.load_session()}
					>
						retry now
					</button>
					{#if app.session_status === 'pending'}
						<PendingAnimation inline />
					{/if}
				</div>
			{:else if zzz_dir === undefined || zzz_dir === null}
				<small>&nbsp;</small>
			{:else if zzz_dir === ''}
				<small>no zzz directory configured</small>
			{:else}
				<small>{to_home_path(zzz_dir, app.home_dir)}</small>
			{/if}
			{#each scoped_dirs as dir (dir)}
				<small>{to_home_path(dir, app.home_dir)}</small>
			{/each}
			{#each project_roots as dir (dir)}
				<small class="text_50">
					{to_home_path(dir, app.home_dir)} <span class="font_size_xs">(project)</span>
				</small>
			{/each}
		</div>
	</div>
</div>

<section>
	<p>
		The backend's filesystem is scoped for security. Symlinks are not followed. Configure with
		<code class="font_size_sm">PUBLIC_ZZZ_DIR</code> and
		<code class="font_size_sm">PUBLIC_ZZZ_SCOPED_DIRS</code>. Project roots are shown separately.
	</p>
</section>
