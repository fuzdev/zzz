// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import DiskfileImageView from '#lib/DiskfileImageView.svelte';
import { Frontend } from '#lib/frontend.svelte.ts';
import { SerializableDisknode } from '#lib/diskfile_types.ts';
import { to_file_bytes_url } from '#lib/file_bytes.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests, to_visible_text } from './test_helpers.ts';
import { install_fake_disk, with_file_tab, type FakeDisk } from './diskfile_test_helpers.ts';

/**
 * An image file shows the image from the byte route — its text never read —
 * with its size once it loads, and says so when the browser can't show it.
 */

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const API_URL = 'http://localhost:4460/api';

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend({ api_url: API_URL }));
	disk = install_fake_disk(app, SOURCE_DIR);
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
});

const render = (props: Record<string, unknown>): HTMLElement => {
	const target = document.createElement('div');
	document.body.append(target);
	const mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: DiskfileImageView, props: with_file_tab(app, props) }
	});
	flushSync();
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
		flushSync();
	});
	return target;
};

const image_of = (target: HTMLElement): HTMLImageElement => {
	const img = target.querySelector('img');
	assert.ok(img, 'an image');
	return img;
};

describe('the image view', () => {
	test('shows the image from the byte route, reading none of its text', async () => {
		const diskfile = await disk.load('/w/a b.png', null);
		const ensure_content = vi.spyOn(app.diskfiles, 'ensure_content');
		const target = render({ diskfile });

		const img = image_of(target);
		assert.strictEqual(img.getAttribute('src'), to_file_bytes_url(API_URL, '/w/a b.png'));
		assert.strictEqual(img.getAttribute('alt'), 'a b.png');
		assert.strictEqual(ensure_content.mock.calls.length, 0, 'no read of its content');
	});

	test('says its size once it loads', async () => {
		const diskfile = await disk.load('/w/a.png', null);
		const target = render({ diskfile });
		const img = image_of(target);
		Object.defineProperty(img, 'naturalWidth', { value: 640 });
		Object.defineProperty(img, 'naturalHeight', { value: 480 });

		img.dispatchEvent(new Event('load'));
		flushSync();

		assert.include(to_visible_text(target), '640 × 480');
	});

	test("says why when the browser can't show it, and drops the image", async () => {
		const diskfile = await disk.load('/w/a.png', null);
		const target = render({ diskfile });

		image_of(target).dispatchEvent(new Event('error'));
		flushSync();

		assert.include(to_visible_text(target), "the browser couldn't show this file");
		assert.isNull(target.querySelector('img'));
	});

	test('new bytes at the path get their own try after a failure', async () => {
		const diskfile = await disk.load('/w/a.png', null);
		const target = render({ diskfile });
		image_of(target).dispatchEvent(new Event('error'));
		flushSync();
		assert.isNull(target.querySelector('img'));

		await disk.load('/w/a.png', null, 'change');
		flushSync();

		assert.ok(target.querySelector('img'), 'the new bytes shown');
		assert.notInclude(to_visible_text(target), "the browser couldn't show this file");
	});

	test('toggles between fit to the view and its own size', async () => {
		const diskfile = await disk.load('/w/a.png', null);
		const target = render({ diskfile });
		const toggle = Array.from(target.querySelectorAll('button')).find(
			(button) => button.textContent.trim() === 'actual size'
		);
		assert.ok(toggle);
		assert.strictEqual(toggle.getAttribute('aria-pressed'), 'false');

		toggle.click();
		flushSync();

		assert.strictEqual(toggle.getAttribute('aria-pressed'), 'true');
		assert.ok(target.querySelector('.image-frame.actual-size'));
	});

	test('with no backend to load from, says so', async () => {
		app = monkeypatch_zzz_for_tests(new Frontend());
		disk = install_fake_disk(app, SOURCE_DIR);
		const diskfile = await disk.load('/w/a.png', null);
		const target = render({ diskfile });

		assert.isNull(target.querySelector('img'));
		assert.include(to_visible_text(target), 'no backend to load this image from');
	});
});
