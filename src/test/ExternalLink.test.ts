// @vitest-environment jsdom

import { test, assert, afterEach } from 'vitest';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';

import ExternalLink from '#lib/ExternalLink.svelte';
import ExternalLinkIcon from '#lib/ExternalLinkIcon.svelte';

const cleanups: Array<() => void> = [];

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The accessible names of the svgs assistive tech reads in `target`. */
const icon_names = (target: HTMLElement): Array<string | null> =>
	Array.from(target.querySelectorAll('svg:not([aria-hidden="true"])')).map((svg) =>
		svg.getAttribute('aria-label')
	);

test("a link with no known logo names its icon, as `ExternalLinkIcon`'s own does", () => {
	const target = document.createElement('div');
	const link = mount(ExternalLink, {
		target,
		props: {
			href: 'https://example.com/',
			children: createRawSnippet(() => ({ render: () => '<span>example</span>' }))
		}
	});
	const icon_target = document.createElement('div');
	const icon = mount(ExternalLinkIcon, { target: icon_target });
	cleanups.push(
		() => void unmount(link),
		() => void unmount(icon)
	);
	flushSync();

	assert.deepEqual(icon_names(icon_target), ['external link']);
	assert.deepEqual(icon_names(target), ['external link']);
});
