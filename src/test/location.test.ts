/** The location's halves: an address to a URL path, and a route back (`location.ts`). */

import { describe, test, assert } from 'vitest';
import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { create_uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { DiskfileDirectoryPath, DiskfilePath } from '#lib/diskfile_types.ts';
import {
	parse_file_location_param,
	to_file_location_path,
	to_location_href,
	to_location_path,
	to_location_request
} from '#lib/location.ts';

const dir = (path: string): DiskfileDirectoryPath => parse_or_throw(DiskfileDirectoryPath, path);
const file = (path: string): DiskfilePath => parse_or_throw(DiskfilePath, path);

const HOME = dir('/home/me/');
const ROOT = dir('/home/me/dev/zzz/');

/** The rest param SvelteKit's `/files/[...path]` would give the path, decoded. */
const to_param = (pathname: string): string =>
	pathname.slice('/files/'.length).split('/').map(decodeURIComponent).join('/');

describe('a file’s URL', () => {
	const cases: Array<[label: string, path: string, pathname: string]> = [
		['under the root, relative to it', '/home/me/dev/zzz/src/a.ts', '/files/src/a.ts'],
		['under the home, ~-relative', '/home/me/notes/b.md', '/files/~/notes/b.md'],
		['outside both, absolute', '/srv/c.txt', '/files//srv/c.txt'],
		[
			'under the root but read as the home’s, the long form',
			'/home/me/dev/zzz/~/d.md',
			'/files/~/dev/zzz/~/d.md'
		],
		['every segment encoded', '/home/me/dev/zzz/a b/c#d?e%f.md', '/files/a%20b/c%23d%3Fe%25f.md']
	];
	for (const [label, path, pathname] of cases) {
		test(label + ', reading back', () => {
			assert.strictEqual(to_file_location_path(file(path), ROOT, HOME), pathname);
			assert.strictEqual(parse_file_location_param(to_param(pathname), ROOT, HOME), path);
		});
	}

	test('with no project, ~-relative or absolute', () => {
		assert.strictEqual(
			to_file_location_path(file('/home/me/dev/zzz/a.ts'), null, HOME),
			'/files/~/dev/zzz/a.ts'
		);
		assert.strictEqual(
			to_file_location_path(file('/home/me/a.ts'), null, null),
			'/files//home/me/a.ts'
		);
	});

	test('a name ending in a space reads back as written', () => {
		const path = file('/home/me/dev/zzz/a.ts ');
		assert.strictEqual(to_file_location_path(path, ROOT, HOME), '/files/a.ts%20');
		assert.strictEqual(parse_file_location_param('a.ts ', ROOT, HOME), path);
	});

	test('a param naming no path reads as none', () => {
		assert.isNull(parse_file_location_param('', ROOT, HOME));
		assert.isNull(parse_file_location_param('a.ts', null, HOME), 'relative with no project');
		assert.isNull(parse_file_location_param('~/a.ts', ROOT, null), '~ with no home known');
		assert.isNull(parse_file_location_param('~other/a.ts', null, HOME), 'relative, no project');
		assert.strictEqual(
			parse_file_location_param('~other/a.ts', ROOT, HOME),
			'/home/me/dev/zzz/~other/a.ts',
			'under a project, a file named so'
		);
	});
});

describe('the location’s path', () => {
	test('of each tab kind, and of none', () => {
		const id = create_uuid();
		assert.strictEqual(to_location_path(null, ROOT, HOME), '/');
		assert.strictEqual(to_location_path({ kind: 'chat', id }, ROOT, HOME), `/chats/${id}`);
		assert.strictEqual(to_location_path({ kind: 'terminal', id }, ROOT, HOME), `/terminals/${id}`);
		assert.strictEqual(to_location_path({ kind: 'view', view: 'home' }, ROOT, HOME), '/');
		assert.strictEqual(to_location_path({ kind: 'view', view: 'jobs' }, ROOT, HOME), '/jobs');
		assert.strictEqual(
			to_location_path({ kind: 'view', view: 'prompts', id }, ROOT, HOME),
			`/prompts/${id}`
		);
		assert.strictEqual(
			to_location_path({ kind: 'view', view: 'models', id: 'claude x' }, ROOT, HOME),
			'/models/claude%20x'
		);
		assert.strictEqual(
			to_location_path({ kind: 'view', view: 'providers', id: 'org/x?y#z' }, ROOT, HOME),
			'/providers/org%2Fx%3Fy%23z'
		);
		assert.strictEqual(
			to_location_path({ kind: 'file', path: file('/home/me/dev/zzz/a.ts') }, ROOT, HOME),
			'/files/a.ts'
		);
	});
});

describe('a location’s href', () => {
	test('names the window’s project, `~`-relative under home, the encoded path kept', () => {
		assert.strictEqual(
			to_location_href('/files/a%20b.md', ROOT, HOME),
			'/files/a%20b.md?project=~/dev/zzz'
		);
		assert.strictEqual(to_location_href('/jobs', ROOT, null), '/jobs?project=/home/me/dev/zzz');
		assert.strictEqual(to_location_href('/jobs', null, HOME), '/jobs', 'no project, no param');
		assert.strictEqual(to_location_href('/', ROOT, HOME), '/?project=~/dev/zzz');
	});
});

describe('what a route asks', () => {
	test('a tab, home, a sidebar view, or nothing', () => {
		const id = create_uuid();
		assert.deepEqual(to_location_request('/', {}, ROOT, HOME), { kind: 'home' });
		assert.deepEqual(to_location_request('/files', {}, ROOT, HOME), {
			kind: 'sidebar',
			view: 'files'
		});
		assert.deepEqual(to_location_request('/chats', {}, ROOT, HOME), {
			kind: 'sidebar',
			view: 'chats'
		});
		assert.deepEqual(to_location_request('/projects', {}, ROOT, HOME), {
			kind: 'sidebar',
			view: 'projects'
		});
		assert.deepEqual(to_location_request('/about', {}, ROOT, HOME), { kind: 'outside' });
		assert.deepEqual(to_location_request('/tabs', {}, ROOT, HOME), { kind: 'outside' });
		assert.deepEqual(to_location_request('/settings', {}, ROOT, HOME), {
			kind: 'tab',
			address: { kind: 'view', view: 'settings' }
		});
		assert.deepEqual(to_location_request('/chats/[chat_id=uuid]', { chat_id: id }, ROOT, HOME), {
			kind: 'tab',
			address: { kind: 'chat', id }
		});
		assert.deepEqual(
			to_location_request('/terminals/[terminal_id=uuid]', { terminal_id: id }, ROOT, HOME),
			{ kind: 'tab', address: { kind: 'terminal', id } }
		);
		assert.deepEqual(
			to_location_request('/prompts/[prompt_id=uuid]', { prompt_id: id }, ROOT, HOME),
			{ kind: 'tab', address: { kind: 'view', view: 'prompts', id } }
		);
		assert.deepEqual(to_location_request('/models/[slug]', { slug: 'x' }, ROOT, HOME), {
			kind: 'tab',
			address: { kind: 'view', view: 'models', id: 'x' }
		});
		assert.deepEqual(to_location_request('/files/[...path]', { path: 'a.ts' }, ROOT, HOME), {
			kind: 'tab',
			address: { kind: 'file', path: file('/home/me/dev/zzz/a.ts') }
		});
	});

	test('no route, or a param naming nothing, asks nothing', () => {
		assert.isNull(to_location_request(null, {}, ROOT, HOME));
		assert.isNull(to_location_request('/chats/[chat_id=uuid]', { chat_id: 'nope' }, ROOT, HOME));
		assert.isNull(
			to_location_request('/terminals/[terminal_id=uuid]', { terminal_id: 'nope' }, ROOT, HOME)
		);
		assert.isNull(to_location_request('/files/[...path]', { path: '' }, ROOT, HOME));
		assert.isNull(to_location_request('/nowhere', {}, ROOT, HOME));
	});
});
