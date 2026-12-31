// @vitest-environment jsdom

import { test, assert, afterEach, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';

import NavLink from '#lib/NavLink.svelte';

/** A nav link's highlight: the page's path against its href's path, any query aside. */

const page = vi.hoisted(() => ({ url: new URL('http://localhost/jobs') }));
vi.mock('$app/state', () => ({ page }));

let mounted: ReturnType<typeof mount> | null = null;
const target = document.body;

afterEach(() => {
	if (mounted) void unmount(mounted);
	mounted = null;
	target.replaceChildren();
});

const children = createRawSnippet(() => ({ render: () => '<span>x</span>' }));

const mount_link = (href: string): HTMLAnchorElement => {
	mounted = mount(NavLink, { target, props: { href, children } });
	flushSync();
	return target.querySelector('a')!;
};

test('an href carrying the project param is selected on its path', () => {
	page.url = new URL('http://localhost/jobs?project=~/w');
	assert.isTrue(mount_link('/jobs?project=~/w').classList.contains('selected'));
});

test('a descendant path marks a parameterized href’s link', () => {
	page.url = new URL('http://localhost/prompts/abc?project=~/w');
	const a = mount_link('/prompts?project=~/w');
	assert.isFalse(a.classList.contains('selected'));
	assert.isTrue(a.classList.contains('selected-descendent'));
});

// home's href path is '/', excluded by name, and a '//' prefix would match no page either
test('home is never a descendant’s parent', () => {
	page.url = new URL('http://localhost/jobs?project=~/w');
	assert.isFalse(mount_link('/?project=~/w').classList.contains('selected-descendent'));
});

test('a passed class can be an array or an object, and adds to its own', () => {
	mounted = mount(NavLink, {
		target,
		props: { href: '/other', children, class: ['a', { b: true, c: false }] }
	});
	flushSync();
	const { classList } = target.querySelector('a')!;
	for (const name of ['nav-link', 'a', 'b']) assert.isTrue(classList.contains(name), name);
	assert.isFalse(classList.contains('c'));
});
