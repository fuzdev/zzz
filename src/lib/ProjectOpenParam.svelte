<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';

	import { frontend_context } from './frontend.svelte.ts';
	import { open_project_path, parse_project_path } from './project_helpers.ts';

	/*

	The projects route's `?open=` param (what `zzz <path>` lands the browser on): opens what it
	names — its project, and a file in a tab — once the session has loaded, then strips it. An open
	that lands no file, or fails, shows the projects tab, which says why (`Projects.open_notice`).
	Renders nothing; the route mounts it, so it runs once whatever tabs show the projects view.

	*/

	const app = frontend_context.get();

	const open_param = $derived(page.url.searchParams.get('open'));

	// Non-reactive: each param value is handled once, then stripped from the URL.
	// Reset when the param clears so navigating to the same value again reopens.
	let last_handled_param: string | null = null;

	$effect(() => {
		const param = open_param;
		if (param === null) {
			last_handled_param = null;
			return;
		}
		// after the session loads: `~` expands to the daemon's home from it
		if (app.session_status !== 'success') return;
		if (param === last_handled_param) return;
		last_handled_param = param;
		// untracked so project collection changes (a close, another open)
		// never re-run this — which would reopen a just-closed project or
		// steal the user's selection
		untrack(() => void handle_open_param(param));
	});

	const handle_open_param = async (param: string): Promise<void> => {
		// strip first so a reload never re-opens a project the user has since closed
		void goto(resolve('/projects'), { replace: true, reset: false });

		const parsed = parse_project_path(param, app.home_dir);
		if (!parsed.ok) {
			app.projects.open_notice = { message: `can't open from URL: ${parsed.message}`, error: true };
			show_projects();
			return;
		}
		if (!(await open_project_path(app, parsed.path))) show_projects();
	};

	const show_projects = (): void => {
		app.intents.tab_open({ tab: { kind: 'view', view: 'projects' } });
	};
</script>
