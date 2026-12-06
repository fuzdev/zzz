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
	open project it names is activated. One not open is opened first (as `?open=` opens one) when
	the page loaded with it; reached by back or forward, it's offered instead — reopening a
	project closed since, which every window would see, waits for a click — in
	`Projects.url_notice`, the entry left naming it, so a reopen lands on it in place. A refused
	one is said there too, the param rewritten in place to the window's project, which it keeps
	either way. A notice lasts until the window's project moves; an offer ending without a switch
	— dismissed, or a refused reopen — rewrites the entry in place to the window's project. A link that
	drops the param gets it back, in place. A change of the window's project writes the param: a
	new history entry for a navigation (`Projects.take_navigation`), in place otherwise.

	Written with `pushState` / `replaceState` (shallow routing): the page doesn't load again, so
	the param is read from `page.shallow.url` when a shallow entry is current, else `page.url`.
	Not `goto`'s `shallow`, deprecated as these are in favor of it: a `goto` takes the navigation
	token, so a write landing while a full navigation loads — a link clicked as an open's switch
	lands — would abort it; and it runs the navigation hooks
	(`onNavigate`), for what's only the URL following the state.

	*/

	const app = frontend_context.get();

	// unsettled until the load's param is applied — a route's tab waits for it (`open_route_tab`)
	app.projects.url_project_settled = false;

	const url = $derived(page.shallow?.url ?? page.url);
	const param = $derived(url.searchParams.get(PROJECT_URL_PARAM));

	/** The param last applied or written — a change from it is the URL's, else the window's. */
	let seen: string | null | undefined = undefined;

	/** The window's project at the last sync — a notice lasts until it moves. */
	let shown_root: DiskfileDirectoryPath | null | undefined = undefined;

	$effect(() => {
		// the session gives the open projects, and `home_dir` for `~`
		if (app.session_status !== 'success') return;
		const current = param;
		const root = app.projects.active?.root ?? null;
		untrack(() => sync(current, root));
	});

	// an offer that ended without the window switching to it — dismissed, or refused — leaves the
	// entry naming the window's project, so a reload or a copied link doesn't bring it back
	let offering = false;
	$effect(() => {
		const offer = !!app.projects.url_notice?.reopen;
		const ended = offering && !offer;
		offering = offer;
		if (!ended) return;
		untrack(() => {
			const root = app.projects.active?.root ?? null;
			// `seen`, not the param: a switch's own write may still be landing
			if (seen !== (root && to_project_url_param(root, app.home_dir))) write_active();
		});
	});

	const sync = (current: string | null, root: DiskfileDirectoryPath | null): void => {
		if (shown_root !== undefined && root !== shown_root) app.projects.url_notice = null;
		shown_root = root;
		const wanted = root && to_project_url_param(root, app.home_dir);
		if (current !== seen) {
			// the first param applied is the page's own — a load or a pasted link
			const loaded = seen === undefined;
			seen = current;
			// a gesture's switch the URL overtook is the URL's now — never a later switch's
			app.projects.take_navigation();
			if (current === null) {
				// a link dropped it — put it back, no entry of its own
				if (wanted) write(wanted, false);
				if (loaded) app.projects.url_project_settled = true;
				return;
			}
			if (current === wanted) {
				if (loaded) app.projects.url_project_settled = true;
				return;
			}
			const applied = apply(current, loaded);
			if (loaded) {
				void applied.finally(() => {
					app.projects.url_project_settled = true;
				});
			}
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

	/**
	 * Activates the project the param names — when it isn't open here,
	 * opening it first if `loaded`, else offering it.
	 */
	const apply = async (current: string, loaded: boolean): Promise<void> => {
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
			projects.url_notice = null;
			// the active project's root spelled another way (absolute, a trailing `/`) — a switch
			// rewrites it itself, through the state's branch
			const wanted = to_project_url_param(root, app.home_dir);
			if (was_active && untrack(() => param) === current && current !== wanted) {
				write(wanted, false);
			}
			return;
		}
		if (!loaded) {
			// the entry keeps naming it: a reopen switches to it with nothing to write
			projects.url_notice = { message: `${current} isn't open`, reopen: { path, label: current } };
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
		projects.url_notice = null;
		// a project whose root is above the path rewrites the param to its root, in place
		projects.activate(project.id);
	};

	const refuse = (current: string, message: string): void => {
		app.projects.url_notice = {
			message: `can't open the project in the URL, ${current}: ${message}`,
			reopen: null
		};
		write_active();
	};

	/** Rewrites the param, in place, to the window's project. */
	const write_active = (): void => {
		const root = app.projects.active?.root ?? null;
		write(root && to_project_url_param(root, app.home_dir), false);
	};
</script>
