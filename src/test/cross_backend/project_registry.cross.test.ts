/**
 * Cross-backend tests for opening a registry project — a `repos.toml` the
 * way `~/dev` holds one — against a backend whose `HOME` is a fixture
 * directory (`rust_projects_backend_config`), since the walk for a registry
 * stops below the home directory and trusts nothing a temp root's other
 * users could write.
 *
 * Pins what `project_open` resolves (the root, its kind, every entry's
 * state), what it indexes (the root's loose files and the focused repo —
 * never an unfocused repo or an unregistered directory), the focus an open
 * adds to an open project (`project_changed` `update`), the focus an open
 * requests and what of it it refuses, what `repo_focus` and
 * `repo_unfocus` index and release and what they refuse, what `repo_files`
 * reads for a client pulling another's focus and what it refuses, the
 * lifecycle rev each change stamps and every reply and notification carries,
 * the refusal of an untrusted registry with its reason, the fallback past a
 * registry for a path in none of its entries or under a refused registry in
 * a checkout (`fallback`, on the reply and `project_changed`), what git
 * ignores under a focused checkout (`ignored`, on the reply and refreshed by
 * a `.gitignore` edit) and the repos of their own it leaves unindexed
 * (`nested`), the client's predicate (`to_unindexed_part`) agreeing with
 * what the daemon indexes, each entry's git status (`project_status`)
 * filling in and following an edit, and the scope a close releases.
 *
 * @module
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, lstat, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, test, assert, onTestFinished } from 'vitest';
import { parse } from '@fuzdev/fuz_schema/schema.ts';
import { inject_backend_handle } from '@fuzdev/fuz_app/testing/cross_backend/provided_context.ts';
import { default_cross_process_setup } from '@fuzdev/fuz_app/testing/cross_backend/setup.ts';
import { rpc_call } from '@fuzdev/fuz_app/testing/rpc_helpers.ts';
import { create_ws_transport } from '@fuzdev/fuz_app/testing/transports/ws_transport.ts';
import {
	is_notification,
	is_notification_with
} from '@fuzdev/fuz_app/testing/transports/ws_client.ts';

import {
	ProjectChangedInput,
	ProjectCloseOutput,
	ProjectOpenOutput,
	ProjectStatusOutput,
	RepoFilesOutput,
	RepoFocusOutput,
	RepoUnfocusOutput,
	SessionLoadOutput
} from '#lib/action_specs.ts';
import type { SnapshotFiles } from '#lib/diskfile_types.ts';
import {
	decode_snapshot_files,
	to_innermost_unindexed_part,
	to_unindexed_part,
	type FileIndexIgnoreRule
} from '#lib/diskfile_helpers.ts';

const handle = inject_backend_handle();
const setup_test = default_cross_process_setup(handle);

type CrossFixture = Awaited<ReturnType<typeof setup_test>>;

const home = handle.config.env.HOME!;

const call = (fixture: CrossFixture, method: string, params?: Record<string, unknown>) =>
	rpc_call({
		app: fixture.transport,
		path: handle.config.rpc_path,
		method,
		params,
		headers: fixture.create_session_headers()
	});

/** `project_open`'s result, parsed by its TS schema. */
const open_project = async (
	fixture: CrossFixture,
	path: string,
	focus?: Array<string>
): Promise<ProjectOpenOutput> => {
	const res = await call(fixture, 'project_open', focus ? { path, focus } : { path });
	assert.ok(res.ok, `project_open failed: ${JSON.stringify(res)}`);
	const parsed = parse(ProjectOpenOutput, res.result);
	assert.ok(parsed.ok, `project_open result: ${JSON.stringify(parsed)}`);
	return parsed.value;
};

const REGISTRY = `owners = ["me"]

[repos.app]
url = "https://github.com/me/app"
visibility = "public"
purpose = "an app"

[repos.site]
url = "https://github.com/me/site"
visibility = "private"
purpose = "a site, not yet cloned"

[references.escape]
url = "https://github.com/them/escape"
purpose = "a reference whose dir links out of the root"
`;

/**
 * A registry root under the fixture home, every mode set (a umask may leave
 * them group-writable, which the trust rule refuses): the registry, a loose
 * file, the `app` repo with nested files, no `site`, an `escape` entry
 * linking outside the root, and an unregistered `scratch` directory.
 * Removed once the test finishes.
 */
const create_registry_root = async (): Promise<{ dev: string; outside: string }> => {
	const dev = join(home, `dev_${randomUUID()}`);
	const outside = join(home, `outside_${randomUUID()}`);
	onTestFinished(async () => {
		await chmod(dev, 0o755).catch(() => undefined);
		await rm(dev, { recursive: true, force: true });
		await rm(outside, { recursive: true, force: true });
	});
	for (const dir of [
		dev,
		join(dev, 'app'),
		join(dev, 'app', 'src'),
		join(dev, 'scratch'),
		outside
	]) {
		await mkdir(dir, { recursive: true });
		await chmod(dir, 0o755);
	}
	for (const [path, text] of [
		[join(dev, 'repos.toml'), REGISTRY],
		[join(dev, 'README.md'), 'loose'],
		[join(dev, 'app', 'a.ts'), 'a'],
		[join(dev, 'app', 'src', 'b.ts'), 'b'],
		[join(dev, 'scratch', 'x.txt'), 'x']
	] as const) {
		await writeFile(path, text, 'utf-8');
		await chmod(path, 0o644);
	}
	await symlink(outside, join(dev, 'escape'));
	return { dev, outside };
};

/** Runs git in `cwd`. */
const git = (args: Array<string>, cwd: string) => promisify(execFile)('git', args, { cwd });

const file_ids = (output: { files: SnapshotFiles }): Array<string> =>
	decode_snapshot_files(output.files)
		.map((f) => f.id as string)
		.sort();

/** Polls `project_status` until `done` holds for its entries. */
const poll_status = async (
	fixture: CrossFixture,
	root: string,
	done: (entries: ProjectStatusOutput['entries']) => boolean
): Promise<ProjectStatusOutput['entries']> => {
	let last: unknown;
	for (let i = 0; i < 200; i++) {
		const res = await call(fixture, 'project_status', { root });
		assert.ok(res.ok, `project_status failed: ${JSON.stringify(res)}`);
		const parsed = parse(ProjectStatusOutput, res.result);
		assert.ok(parsed.ok, `project_status result: ${JSON.stringify(parsed)}`);
		if (done(parsed.value.entries)) return parsed.value.entries;
		last = parsed.value.entries;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw Error(`project_status never settled: ${JSON.stringify(last)}`);
};

describe('project registry cross-backend', () => {
	test('opening a path in a repo opens the registry root, focused on that repo', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const opened = await open_project(fixture, join(dev, 'app', 'src', 'b.ts'));
		const { project } = opened;
		assert.strictEqual(project.root, `${dev}/`);
		assert.strictEqual(project.kind, 'registry');
		assert.strictEqual(project.registry_path, join(dev, 'repos.toml'));
		assert.deepEqual(project.entries, [
			{ key: 'app', kind: 'repo', dir: `${dev}/app/`, state: 'present' },
			{ key: 'site', kind: 'repo', dir: `${dev}/site/`, state: 'missing' },
			{
				key: 'escape',
				kind: 'reference',
				dir: `${dev}/escape/`,
				state: 'refused',
				reason: 'entry_not_confined'
			}
		] as typeof project.entries);
		assert.deepEqual(project.focused, [`${dev}/app/`]);
		assert.strictEqual(opened.focus, `${dev}/app/`);
		// the root's loose files and the focused repo — not the registry's
		// unregistered `scratch`, nothing through `escape`
		assert.deepEqual(file_ids(opened), [
			join(dev, 'README.md'),
			join(dev, 'app', 'a.ts'),
			join(dev, 'app', 'src', 'b.ts'),
			join(dev, 'repos.toml')
		]);
	});

	test('an open of the root lands the focus it requests and refuses the rest per dir', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		// a reopen's shape: the root, with every focus it held requested
		const opened = await open_project(fixture, dev, [
			`${dev}/app/`,
			`${dev}/site/`,
			join(dev, 'escape'),
			`${dev}/scratch/`
		]);
		assert.strictEqual(opened.project.root, `${dev}/`);
		assert.strictEqual(opened.focus, null);
		assert.deepEqual(opened.project.focused, [`${dev}/app/`]);
		assert.deepEqual(opened.refused, [
			{ dir: `${dev}/site/`, reason: 'repo_not_present' },
			{ dir: `${dev}/escape/`, reason: 'repo_not_present' },
			{ dir: `${dev}/scratch/`, reason: 'repo_not_in_project' }
		]);
		// every filer the open keeps: the root's loose files and the focused repo
		assert.deepEqual(file_ids(opened), [
			join(dev, 'README.md'),
			join(dev, 'app', 'a.ts'),
			join(dev, 'app', 'src', 'b.ts'),
			join(dev, 'repos.toml')
		]);
	});

	test('the root alone focuses nothing; opening a repo adds its focus and notifies', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const at_root = await open_project(fixture, dev);
		assert.strictEqual(at_root.focus, null);
		assert.deepEqual(at_root.project.focused, []);
		assert.deepEqual(file_ids(at_root), [join(dev, 'README.md'), join(dev, 'repos.toml')]);

		const ws = await create_ws_transport({
			base_url: handle.config.base_url,
			ws_path: handle.config.ws_path,
			cookies: fixture.transport.cookies()
		});
		try {
			await ws.request('_warmup', 'ping', undefined);
			const in_app = await open_project(fixture, join(dev, 'app'));
			assert.strictEqual(in_app.project.opened_at, at_root.project.opened_at, 'the same project');
			assert.deepEqual(in_app.project.focused, [`${dev}/app/`]);
			assert.include(file_ids(in_app), join(dev, 'app', 'src', 'b.ts'));

			const notification = await ws.wait_for<Record<string, unknown>>(
				is_notification('project_changed'),
				5_000
			);
			const params = parse(ProjectChangedInput, notification.params);
			assert.ok(params.ok, JSON.stringify(params));
			assert.strictEqual(params.value.type, 'update');
			assert.deepEqual(params.value.project.focused, [`${dev}/app/`]);
		} finally {
			await ws.close();
		}
	});

	test('focusing an entry indexes it; unfocusing it drops its files for every client', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const root = `${dev}/`;
		const app_dir = `${dev}/app/`;
		await open_project(fixture, dev);

		const ws = await create_ws_transport({
			base_url: handle.config.base_url,
			ws_path: handle.config.ws_path,
			cookies: fixture.transport.cookies()
		});
		/** The next `project_changed` `update` reporting `focused`. */
		const update_with = (focused: Array<string>) =>
			ws.wait_for<Record<string, unknown>>(
				is_notification_with<{ type: string; project: { focused: Array<string> } }>(
					'project_changed',
					(params) =>
						params.type === 'update' &&
						JSON.stringify(params.project.focused) === JSON.stringify(focused)
				),
				5_000
			);
		try {
			await ws.request('_warmup', 'ping', undefined);
			const focused_update = update_with([app_dir]);
			const res = await call(fixture, 'repo_focus', { root, dir: app_dir });
			assert.ok(res.ok, `repo_focus failed: ${JSON.stringify(res)}`);
			const focused = parse(RepoFocusOutput, res.result);
			assert.ok(focused.ok, JSON.stringify(focused));
			assert.deepEqual(focused.value.project.focused, [app_dir]);
			assert.deepEqual(
				file_ids(focused.value),
				[join(dev, 'app', 'a.ts'), join(dev, 'app', 'src', 'b.ts')],
				"the focused repo alone — the root's loose files are the client's already"
			);
			const notification = parse(ProjectChangedInput, (await focused_update).params);
			assert.ok(notification.ok, JSON.stringify(notification));

			// another client, told of the focus, pulls the repo over its socket
			const pulled = parse(
				RepoFilesOutput,
				await ws.request('pull', 'repo_files', { root, dir: app_dir })
			);
			assert.ok(pulled.ok, JSON.stringify(pulled));
			assert.deepEqual(file_ids(pulled.value), [
				join(dev, 'app', 'a.ts'),
				join(dev, 'app', 'src', 'b.ts')
			]);

			// again: the same focus, a trailing slash optional
			const again = await call(fixture, 'repo_focus', { root: dev, dir: join(dev, 'app') });
			assert.ok(again.ok, `repo_focus failed: ${JSON.stringify(again)}`);
			assert.deepEqual((again.result as RepoFocusOutput).project.focused, [app_dir]);

			const unfocused_update = update_with([]);
			const unfocus = await call(fixture, 'repo_unfocus', { root, dir: app_dir });
			assert.ok(unfocus.ok, `repo_unfocus failed: ${JSON.stringify(unfocus)}`);
			const unfocused = parse(RepoUnfocusOutput, unfocus.result);
			assert.ok(unfocused.ok, JSON.stringify(unfocused));
			assert.deepEqual(unfocused.value.project.focused, []);
			await unfocused_update;
			// a pull after the unfocus is refused, not answered empty
			const late = await call(fixture, 'repo_files', { root, dir: app_dir });
			assert.ok(!late.ok);
			assert.deepEqual(late.error.data, { reason: 'repo_not_focused' });

			// another client's snapshot no longer has the repo's files
			const session = parse(
				SessionLoadOutput,
				await ws.request('snapshot', 'session_load', undefined)
			);
			assert.ok(session.ok, JSON.stringify(session));
			const ids = file_ids(session.value.data);
			assert.include(ids, join(dev, 'README.md'));
			assert.notInclude(ids, join(dev, 'app', 'a.ts'));
			assert.notInclude(ids, join(dev, 'app', 'src', 'b.ts'));
		} finally {
			await ws.close();
		}
	});

	test('each change stamps a newer rev, which its reply and notification carry', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const root = `${dev}/`;
		const app_dir = `${dev}/app/`;
		const ws = await create_ws_transport({
			base_url: handle.config.base_url,
			ws_path: handle.config.ws_path,
			cookies: fixture.transport.cookies()
		});
		/**
		 * The rev of the `project_changed` of `type` for this root reporting
		 * `focused` — the client matches over every message it has received.
		 */
		const changed = (type: string, focused: Array<string>) =>
			ws
				.wait_for<Record<string, unknown>>(
					is_notification_with<{
						type: string;
						project: { root: string; focused: Array<string> };
					}>(
						'project_changed',
						(params) =>
							params.type === type &&
							params.project.root === root &&
							JSON.stringify(params.project.focused) === JSON.stringify(focused)
					),
					5_000
				)
				.then((n) => {
					const parsed = parse(ProjectChangedInput, n.params);
					assert.ok(parsed.ok, JSON.stringify(parsed));
					return parsed.value.project.rev;
				});
		let snapshots = 0;
		const session_rev = async (): Promise<number> => {
			// each request its own id: the client matches replies by id
			const session = await ws.request<{ data: { projects_rev: number } }>(
				`snapshot_${snapshots++}`,
				'session_load',
				undefined
			);
			return session.data.projects_rev;
		};
		try {
			await ws.request('_warmup', 'ping', undefined);
			const before = await session_rev();

			const opened_notification = changed('open', []);
			const opened = await open_project(fixture, dev);
			assert.isTrue(opened.opened, 'this open created it');
			assert.isAbove(opened.project.rev, before);
			assert.strictEqual(await opened_notification, opened.project.rev);
			assert.strictEqual(await session_rev(), opened.project.rev, 'nothing changed since');

			// an open that changes nothing merges, at the same rev
			const again = await open_project(fixture, dev);
			assert.isFalse(again.opened, 'merged into the open project');
			assert.strictEqual(again.project.rev, opened.project.rev);

			const focused_notification = changed('update', [app_dir]);
			const focus = await call(fixture, 'repo_focus', { root, dir: app_dir });
			assert.ok(focus.ok, JSON.stringify(focus));
			const focused = parse(RepoFocusOutput, focus.result);
			assert.ok(focused.ok, JSON.stringify(focused));
			assert.isAbove(focused.value.project.rev, opened.project.rev);
			assert.strictEqual(await focused_notification, focused.value.project.rev);

			const pulled = parse(
				RepoFilesOutput,
				await ws.request('pull', 'repo_files', { root, dir: app_dir })
			);
			assert.ok(pulled.ok, JSON.stringify(pulled));
			assert.strictEqual(pulled.value.rev, focused.value.project.rev, 'read at the focus');

			const unfocused_notification = changed('update', []);
			const unfocus = await call(fixture, 'repo_unfocus', { root, dir: app_dir });
			assert.ok(unfocus.ok, JSON.stringify(unfocus));
			const unfocused = parse(RepoUnfocusOutput, unfocus.result);
			assert.ok(unfocused.ok, JSON.stringify(unfocused));
			assert.isAbove(unfocused.value.project.rev, focused.value.project.rev);
			assert.strictEqual(await unfocused_notification, unfocused.value.project.rev);

			const closed_notification = changed('close', []);
			const close = await call(fixture, 'project_close', { root });
			assert.ok(close.ok, JSON.stringify(close));
			const closed = parse(ProjectCloseOutput, close.result);
			assert.ok(closed.ok, JSON.stringify(closed));
			assert.isAbove(closed.value.rev, unfocused.value.project.rev);
			assert.strictEqual(await closed_notification, closed.value.rev);
			assert.strictEqual(await session_rev(), closed.value.rev, 'the snapshot is at the close');

			// opened again: a newer rev, created again
			const reopened = await open_project(fixture, dev);
			assert.isTrue(reopened.opened);
			assert.isAbove(reopened.project.rev, closed.value.rev);
		} finally {
			await ws.close();
		}
	});

	test('repo_focus and repo_unfocus refuse what isn’t a present entry, naming why', async () => {
		const fixture = await setup_test();
		const { dev, outside } = await create_registry_root();
		const root = `${dev}/`;
		await open_project(fixture, dev);
		await open_project(fixture, outside);

		const refused = async (
			method: string,
			params: Record<string, unknown>,
			code: number,
			reason: string
		): Promise<void> => {
			const res = await call(fixture, method, params);
			assert.ok(!res.ok, `${method} ${JSON.stringify(params)} should be refused`);
			assert.strictEqual(res.error.code, code, JSON.stringify(res.error));
			assert.deepEqual(res.error.data, { reason }, JSON.stringify(res.error));
		};
		await refused(
			'repo_focus',
			{ root: `${dev}_none/`, dir: `${dev}/app/` },
			-32602,
			'project_not_open'
		);
		await refused('repo_focus', { root, dir: `${dev}/scratch/` }, -32602, 'repo_not_in_project');
		await refused('repo_focus', { root, dir: `${dev}/site/` }, -32003, 'repo_not_present');
		await refused('repo_focus', { root, dir: `${dev}/escape/` }, -32002, 'repo_not_present');
		await refused(
			'repo_unfocus',
			{ root: `${outside}/`, dir: `${outside}/` },
			-32602,
			'project_not_registry'
		);
		await refused('repo_unfocus', { root, dir: `${dev}/scratch/` }, -32602, 'repo_not_in_project');
		await refused(
			'repo_files',
			{ root: `${dev}_none/`, dir: `${dev}/app/` },
			-32602,
			'project_not_open'
		);
		// a present entry not focused, the root itself, and what's no entry
		for (const dir of [`${dev}/app/`, root, `${dev}/scratch/`]) {
			await refused('repo_files', { root, dir }, -32602, 'repo_not_focused');
		}

		const list = await call(fixture, 'project_list');
		assert.ok(list.ok);
		const projects = (list.result as { projects: Array<{ root: string; focused: Array<string> }> })
			.projects;
		assert.deepEqual(projects.find((p) => p.root === root)?.focused, [], 'nothing focused');
	});

	test('the whole root is in scope while open, and out of it once closed', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		await open_project(fixture, join(dev, 'app'));
		// an unfocused, unregistered directory is still the project's to write
		const scratch_file = join(dev, 'scratch', 'written.txt');
		const write = await call(fixture, 'diskfile_update', { path: scratch_file, content: 'in' });
		assert.ok(write.ok, `diskfile_update failed: ${JSON.stringify(write)}`);

		const close = await call(fixture, 'project_close', { root: `${dev}/` });
		assert.ok(close.ok, `project_close failed: ${JSON.stringify(close)}`);
		const after = await call(fixture, 'diskfile_update', { path: scratch_file, content: 'out' });
		assert.ok(!after.ok, 'out of scope once closed');
		const list = await call(fixture, 'project_list');
		assert.ok(list.ok);
		assert.deepEqual((list.result as Record<string, unknown>).projects, []);
	});

	test('a registry others can write refuses the open, naming why', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		await chmod(dev, 0o777);
		const res = await call(fixture, 'project_open', { path: join(dev, 'app') });
		assert.ok(!res.ok, 'expected an untrusted registry to be refused');
		assert.strictEqual(res.error.code, -32002);
		assert.deepEqual(res.error.data, { reason: 'registry_untrusted' });
		assert.ok(res.error.message.startsWith('failed to open project: '), res.error.message);
		const list = await call(fixture, 'project_list');
		assert.ok(list.ok);
		assert.deepEqual((list.result as Record<string, unknown>).projects, [], 'nothing opened');
	});

	test('a path in no entry opens as its directory, saying which registry passed it over', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const ws = await create_ws_transport({
			base_url: handle.config.base_url,
			ws_path: handle.config.ws_path,
			cookies: fixture.transport.cookies()
		});
		try {
			await ws.request('_warmup', 'ping', undefined);
			const opened = await open_project(fixture, join(dev, 'scratch', 'x.txt'));
			const fallback = { kind: 'unregistered', registry_path: join(dev, 'repos.toml') };
			assert.strictEqual(opened.project.root, `${dev}/scratch/`);
			assert.strictEqual(opened.project.kind, 'plain_dir');
			assert.deepEqual(opened.project.fallback, fallback as typeof opened.project.fallback);
			assert.deepEqual(file_ids(opened), [join(dev, 'scratch', 'x.txt')]);

			const notification = await ws.wait_for<Record<string, unknown>>(
				is_notification('project_changed'),
				5_000
			);
			const params = parse(ProjectChangedInput, notification.params);
			assert.ok(params.ok, JSON.stringify(params));
			assert.strictEqual(params.value.type, 'open');
			assert.deepEqual(params.value.project.fallback, opened.project.fallback);
		} finally {
			await ws.close();
		}
	});

	test('an invalid registry in a checkout opens the checkout, naming why', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const tool = join(dev, 'tool');
		for (const dir of [tool, join(tool, '.git'), join(tool, 'src')]) {
			await mkdir(dir);
			await chmod(dir, 0o755);
		}
		for (const [path, text] of [
			[join(tool, 'repos.toml'), 'this is not [[ toml'],
			[join(tool, 'src', 'c.ts'), 'c']
		] as const) {
			await writeFile(path, text, 'utf-8');
			await chmod(path, 0o644);
		}
		const opened = await open_project(fixture, join(tool, 'src'));
		assert.strictEqual(opened.project.root, `${tool}/`);
		assert.strictEqual(opened.project.kind, 'git_repo');
		assert.deepEqual(opened.project.fallback, {
			kind: 'registry_refused',
			registry_path: join(tool, 'repos.toml'),
			reason: 'registry_invalid'
		} as typeof opened.project.fallback);
		assert.deepEqual(file_ids(opened), [join(tool, 'repos.toml'), join(tool, 'src', 'c.ts')]);
	});

	test('a checkout holding its own registry, nothing cloned, opens as the checkout from its root too', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const tool = join(dev, 'tool');
		for (const dir of [tool, join(tool, '.git'), join(tool, 'src')]) {
			await mkdir(dir);
			await chmod(dir, 0o755);
		}
		for (const [path, text] of [
			[join(tool, 'repos.toml'), REGISTRY],
			[join(tool, 'src', 'c.ts'), 'c']
		] as const) {
			await writeFile(path, text, 'utf-8');
			await chmod(path, 0o644);
		}
		const fallback = { kind: 'unregistered', registry_path: join(tool, 'repos.toml') };
		const from_src = await open_project(fixture, join(tool, 'src'));
		assert.strictEqual(from_src.project.root, `${tool}/`);
		assert.strictEqual(from_src.project.kind, 'git_repo');
		assert.deepEqual(from_src.project.fallback, fallback as typeof from_src.project.fallback);
		// a restart's reopen: the root, its one focus requested — the same kind
		const reopened = await open_project(fixture, tool, [`${tool}/`]);
		assert.strictEqual(reopened.project.root, `${tool}/`);
		assert.strictEqual(reopened.project.kind, 'git_repo');
		assert.deepEqual(reopened.project.fallback, fallback as typeof reopened.project.fallback);
		assert.deepEqual(reopened.project.focused, [`${tool}/`]);
		assert.deepEqual(reopened.refused, []);
	});

	test("a focused checkout carries git's ignored paths, refreshed by a .gitignore edit", async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const app_dir = `${dev}/app/`;
		await promisify(execFile)('git', ['init', '-q'], { cwd: join(dev, 'app') });
		for (const [path, text] of [
			[join(dev, 'app', '.gitignore'), '*.log\n'],
			[join(dev, 'app', 'x.log'), 'x']
		] as const) {
			await writeFile(path, text, 'utf-8');
			await chmod(path, 0o644);
		}
		const opened = await open_project(fixture, join(dev, 'app', 'a.ts'));
		assert.deepEqual(opened.project.focused, [app_dir]);
		assert.deepEqual(Object.keys(opened.project.ignored), [app_dir], 'the root has no entry');
		const ignored = opened.project.ignored[app_dir]!;
		assert.include(ignored.paths, 'x.log');
		assert.strictEqual(ignored.resyncs, 0);
		assert.notInclude(file_ids(opened), join(dev, 'app', 'x.log'));

		const ws = await create_ws_transport({
			base_url: handle.config.base_url,
			ws_path: handle.config.ws_path,
			cookies: fixture.transport.cookies()
		});
		try {
			await ws.request('_warmup', 'ping', undefined);
			const refreshed = ws.wait_for<Record<string, unknown>>(
				is_notification_with<{
					type: string;
					project: { ignored: Record<string, { paths: Array<string> }> };
				}>(
					'project_changed',
					(params) =>
						params.type === 'update' &&
						(params.project.ignored[app_dir]?.paths.includes('src/b.ts') ?? false)
				),
				10_000
			);
			await writeFile(join(dev, 'app', '.gitignore'), 'src/b.ts\n', 'utf-8');
			const notification = parse(ProjectChangedInput, (await refreshed).params);
			assert.ok(notification.ok, JSON.stringify(notification));
			const { project } = notification.value;
			assert.ok(project.rev > opened.project.rev, 'a newer rev');
			assert.notInclude(project.ignored[app_dir]!.paths, 'x.log');
			// a reply after it carries the new set too
			const again = await open_project(fixture, join(dev, 'app'));
			assert.include(again.project.ignored[app_dir]!.paths, 'src/b.ts');
			assert.include(file_ids(again), join(dev, 'app', 'x.log'));
			assert.notInclude(file_ids(again), join(dev, 'app', 'src', 'b.ts'));
		} finally {
			await ws.close();
		}
	});

	test('the client predicate agrees with what the daemon indexes under a focused checkout', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const app = join(dev, 'app');
		const app_dir = `${app}/`;
		await git(['init', '-q'], app);
		const gitignore = [
			'*.log',
			'build/',
			'logs/*',
			'!logs/keep.log',
			'target/',
			'.claude/settings.local.json',
			'only_ignored/',
			'deep/**/gen/',
			'Case.txt',
			'é.tmp',
			'sp ace/',
			'dist_ignored/'
		].join('\n');
		const files: Array<string> = [
			'.gitignore',
			'x.log',
			'a/b/c/y.log',
			'x.log.d/keep.txt', // a dir `*.log` doesn't name
			'dirlog.log/inner.txt', // a dir `*.log` names
			'build/out.js',
			'src/build/out.js',
			'logs/a.log',
			'logs/keep.log',
			'logs/other.txt',
			'target/debug/bin',
			'.claude/settings.local.json',
			'.claude/other.json',
			'only_ignored/x',
			'deep/a/gen/x.ts',
			'deep/gen/y.ts',
			'Case.txt',
			'case.txt',
			'CASE.TXT',
			'é.tmp',
			'e\u0301.tmp',
			'sp ace/f',
			'tab\there',
			'quo"te/f',
			'back\\slash',
			'nl\nname',
			'😀/f.log',
			'😀/g',
			'node_modules/pkg/index.js', // untracked and not ignored: indexed under git
			'dist/tracked.js',
			'.svelte-kit/gen.js',
			'pkg/node_modules/x.js',
			'node_modules_file_dir/node_modules', // a file named `node_modules`
			'dist_ignored/x',
			'.ssh/id',
			'sub/.aws/creds',
			'.zzz-tmp-foo',
			'sub/.zzz-tmp-bar',
			'.zzz/state',
			'nested/.git/HEAD', // a repo of its own, by a `.git` dir
			'nested/inner.txt',
			'gitfile/.git', // a repo of its own, by a gitfile
			'gitfile/f.txt',
			'NODE_MODULES/x.js',
			'Dist/x.js'
		];
		for (const rel of files) {
			const path = join(app, rel);
			await mkdir(join(path, '..'), { recursive: true });
			await writeFile(path, rel === '.gitignore' ? gitignore : 'x', 'utf-8');
		}
		await git(['add', '.gitignore', 'dist/tracked.js'], app);
		const opened = await open_project(fixture, join(app, 'a', 'b'));
		const entry = opened.project.ignored[app_dir];
		assert.ok(entry, 'a focused checkout has an `ignored` entry');
		assert.deepEqual(entry.nested, ['gitfile/', 'nested/']);
		const rule: FileIndexIgnoreRule = {
			kind: 'git',
			paths: new Set(entry.paths),
			nested: new Set(entry.nested)
		};
		const indexed = new Set(file_ids(opened));
		const disk_files: Array<string> = [];
		const disk_dirs: Array<string> = [];
		const walk = async (dir: string): Promise<void> => {
			for (const name of await readdir(dir)) {
				const path = join(dir, name);
				const stat = await lstat(path);
				if (stat.isDirectory()) {
					disk_dirs.push(path + '/');
					await walk(path);
				} else if (stat.isFile()) {
					disk_files.push(path);
				}
			}
		};
		await walk(app);
		const disagreements: Array<string> = [];
		for (const file of disk_files) {
			const skipped = to_unindexed_part(file, app_dir, rule) !== null;
			if (skipped === indexed.has(file)) {
				disagreements.push(`${JSON.stringify(file)}: skipped ${skipped}, indexed ${!skipped}`);
			}
		}
		// a folder the client skips holds no indexed file
		for (const dir of disk_dirs) {
			if (to_unindexed_part(dir, app_dir, rule) === null) continue;
			for (const file of indexed) {
				if (file.startsWith(dir)) disagreements.push(`${dir} skipped, but holds ${file}`);
			}
		}
		assert.deepEqual(disagreements, []);
	});

	test('a plain dir holding a focused checkout indexes what git ignores in it', async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const scratch = join(dev, 'scratch');
		const inner = join(scratch, 'inner');
		await mkdir(join(inner, 'build'), { recursive: true });
		await git(['init', '-q'], inner);
		await writeFile(join(inner, '.gitignore'), 'build/\n', 'utf-8');
		await writeFile(join(inner, 'build', 'x.js'), 'x', 'utf-8');
		await writeFile(join(inner, 'a.ts'), 'a', 'utf-8');
		const checkout = await open_project(fixture, join(inner, 'a.ts'));
		const plain = await open_project(fixture, scratch);
		assert.strictEqual(checkout.project.kind, 'git_repo');
		assert.strictEqual(plain.project.kind, 'plain_dir');
		const built = join(inner, 'build', 'x.js');
		assert.notInclude(file_ids(checkout), built);
		assert.include(file_ids(plain), built, 'the plain dir’s filer indexes it');
		// the client reads it as indexed by the union of the filers, not the innermost
		const rules: ReadonlyMap<string, FileIndexIgnoreRule> = new Map(
			Object.entries(checkout.project.ignored).map(([dir, { paths, nested }]) => [
				dir,
				{ kind: 'git', paths: new Set(paths), nested: new Set(nested) }
			])
		);
		const roots = [checkout.project.root, plain.project.root];
		assert.isNull(to_innermost_unindexed_part(built, roots, [], rules));
		assert.deepEqual(to_innermost_unindexed_part(built, [checkout.project.root], [], rules), {
			by: 'git',
			path: `${inner}/build/`
		});
	});
	test("project_status fills in each entry's git status and follows an edit", async () => {
		const fixture = await setup_test();
		const { dev } = await create_registry_root();
		const app = join(dev, 'app');
		const commit = [
			'-c',
			'user.name=t',
			'-c',
			'user.email=t@example.com',
			'-c',
			'commit.gpgsign=false'
		];
		await git(['init', '-q', '-b', 'main'], app);
		await git(['add', '.'], app);
		await git([...commit, 'commit', '-q', '-m', 'one'], app);
		const root = `${dev}/`;
		await open_project(fixture, join(app, 'a.ts'));

		const settled = await poll_status(fixture, root, (entries) =>
			entries.every((e) => !e.probing && e.state !== 'pending')
		);
		assert.deepEqual(
			settled.map((e) => [e.key, e.state]),
			[
				['app', 'ok'],
				['site', 'missing']
			],
			'the refused entry is left out'
		);
		// one entry alone, by key; a key that's none of its entries is refused
		const keyed = await call(fixture, 'project_status', { root, key: 'site' });
		assert.ok(keyed.ok, JSON.stringify(keyed));
		const keyed_parsed = parse(ProjectStatusOutput, keyed.result);
		assert.ok(keyed_parsed.ok);
		assert.deepEqual(
			keyed_parsed.value.entries.map((e) => e.key),
			['site']
		);
		const unknown = await call(fixture, 'project_status', { root, key: 'nope' });
		assert.ok(!unknown.ok);
		assert.include(JSON.stringify(unknown), 'repo_not_in_project');

		const status = settled[0]!;
		assert.strictEqual(status.branch, 'main');
		assert.strictEqual(status.uncommitted.unstaged, 0);
		assert.isNotNull(status.probed_at);

		// an edit in the focused checkout moves nothing under .git: its filer's
		// hint re-probes it
		await writeFile(join(app, 'a.ts'), 'edited', 'utf-8');
		const edited = await poll_status(
			fixture,
			root,
			(entries) => entries[0]!.uncommitted.unstaged === 1 && !entries[0]!.probing
		);
		assert.strictEqual(edited[0]!.state, 'ok');

		// a plain directory holds no repo, and a closed root isn't open
		const scratch = await open_project(fixture, join(dev, 'scratch'));
		assert.strictEqual(scratch.project.kind, 'plain_dir');
		const plain = await call(fixture, 'project_status', { root: scratch.project.root });
		assert.ok(!plain.ok);
		assert.include(JSON.stringify(plain), 'project_not_repo');
		const closed = await call(fixture, 'project_close', { root });
		assert.ok(closed.ok, JSON.stringify(closed));
		const gone = await call(fixture, 'project_status', { root });
		assert.ok(!gone.ok);
		assert.include(JSON.stringify(gone), 'project_not_open');
	});
	test("project_status reads a checkout project's one entry and follows an edit", async () => {
		const fixture = await setup_test();
		const repo = join(home, `checkout_${randomUUID()}`);
		onTestFinished(() => rm(repo, { recursive: true, force: true }));
		await mkdir(repo, { recursive: true });
		await chmod(repo, 0o755);
		await writeFile(join(repo, 'a.ts'), 'a', 'utf-8');
		await git(['init', '-q', '-b', 'main'], repo);
		await git(['add', '.'], repo);
		await git(
			[
				'-c',
				'user.name=t',
				'-c',
				'user.email=t@example.com',
				'-c',
				'commit.gpgsign=false',
				'commit',
				'-q',
				'-m',
				'one'
			],
			repo
		);
		const { project } = await open_project(fixture, join(repo, 'a.ts'));
		assert.strictEqual(project.kind, 'git_repo');

		const settled = await poll_status(fixture, project.root, (entries) =>
			entries.every((e) => !e.probing && e.state !== 'pending')
		);
		assert.strictEqual(settled.length, 1);
		const status = settled[0]!;
		assert.strictEqual(
			status.key,
			repo.slice(repo.lastIndexOf('/') + 1),
			"keyed by the root's name"
		);
		assert.strictEqual(status.state, 'ok');
		assert.strictEqual(status.branch, 'main');
		assert.isNull(status.on_branch);
		assert.strictEqual(status.followed?.kind, 'untracked', 'no upstream');
		assert.deepEqual(status.needs_human, []);

		await writeFile(join(repo, 'a.ts'), 'edited', 'utf-8');
		const edited = await poll_status(
			fixture,
			project.root,
			(entries) => entries[0]!.uncommitted.unstaged === 1 && !entries[0]!.probing
		);
		assert.strictEqual(edited[0]!.state, 'ok');
	});
});
