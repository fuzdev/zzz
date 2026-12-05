<script lang="ts">
	import { untrack } from 'svelte';
	import { pushState, replaceState } from '$app/navigation';
	import { page } from '$app/state';

	import { frontend_context } from './frontend.svelte.ts';
	import { parse_project_path } from './project_helpers.ts';
	import { PROJECT_URL_PARAM, to_project_url, to_project_url_param } from './project_url.ts';
	import type { DiskfileDirectoryPath } from './diskfile_types.ts';

	/*

	Keeps the URL's `?project=` and the window's project one: renders nothing.

	A change of the param — a load, back or forward, a pasted link — is applied to the window: the
	open project it names is activated, one not open is opened first (as `?open=` opens one), and a
	refused one is said in `Projects.url_refusal` while the window keeps its project. A link that
	drops the param gets it back, in place. A change of the window's project writes the param: a
	new history entry for a navigation (`Projects.take_navigation`), in place otherwise.

	Written with `pushState` / `replaceState` (shallow routing): the page doesn't load again, so
	the param is read from `page.shallow.url` when a shallow entry is current, else `page.url`.
	Not `goto`'s `shallow`, deprecated as these are in favor of it: a `goto` takes the navigation
	token, so a write landing while a full navigation loads — `path_open`'s move to `/files`
	right after the switch it makes — would abort it; and it runs the navigation hooks
	(`onNavigate`), for what's only the URL following the state.

	*/

	const app = frontend_context.get();

	const url = $derived(page.shallow?.url ?? page.url);
	const param = $derived(url.searchParams.get(PROJECT_URL_PARAM));

	/** The param last applied or written — a change from it is the URL's, else the window's. */
	let seen: string | null | undefined = undefined;

	$effect(() => {
		// the session gives the open projects, and `home_dir` for `~`
		if (app.session_status !== 'success') return;
		const current = param;
		const root = app.projects.active?.root ?? null;
		untrack(() => sync(current, root));
	});

	const sync = (current: string | null, root: DiskfileDirectoryPath | null): void => {
		const wanted = root && to_project_url_param(root, app.home_dir);
		if (current !== seen) {
			seen = current;
			// a gesture's switch the URL overtook is the URL's now — never a later switch's
			app.projects.take_navigation();
			if (current === null) {
				// a link dropped it — put it back, no entry of its own
				if (wanted) write(wanted, false);
				return;
			}
			if (current !== wanted) void apply(current);
			return;
		}
		// the window's project moved
		const push = app.projects.take_navigation();
		if (current !== wanted) write(wanted, push);
	};

	const write = (wanted: string | null, push: boolean): void => {
		seen = wanted;
		const next = to_project_url(url, wanted);
		void (push ? pushState(next, page.state) : replaceState(next, page.state));
	};

	/** Activates the project the param names, opening it first when it isn't open here. */
	const apply = async (current: string): Promise<void> => {
		const { projects } = app;
		const parsed = parse_project_path(current, app.home_dir);
		if (!parsed.ok) {
			refuse(current, parsed.message);
			return;
		}
		const { path } = parsed;
		const root = (path.endsWith('/') ? path : path + '/') as DiskfileDirectoryPath;
		const was_active = projects.active?.root === root;
		if (projects.activate_root(root)) {
			projects.url_refusal = null;
			// the active project's root spelled another way (absolute, a trailing `/`) — a switch
			// rewrites it itself, through the state's branch
			const wanted = to_project_url_param(root, app.home_dir);
			if (was_active && untrack(() => param) === current && current !== wanted) {
				write(wanted, false);
			}
			return;
		}
		const result = await projects.open(path);
		// the URL moved on meanwhile — it's the later one's to apply
		if (untrack(() => param) !== current) return;
		if (!result.ok) {
			refuse(current, result.error.message);
			return;
		}
		const { project } = result.value;
		if (!project) return; // closed here already
		projects.url_refusal = null;
		// a project whose root is above the path rewrites the param to its root, in place
		projects.activate(project.id);
	};

	const refuse = (current: string, message: string): void => {
		app.projects.url_refusal = `can't open the project in the URL, ${current}: ${message}`;
		const root = app.projects.active?.root ?? null;
		write(root && to_project_url_param(root, app.home_dir), false);
	};
</script>
