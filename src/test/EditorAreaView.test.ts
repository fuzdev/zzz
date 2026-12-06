// @vitest-environment jsdom

import { parse_or_throw } from '@fuzdev/fuz_schema/schema.ts';
import { describe, test, assert, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

import EditorAreaView from '#lib/EditorAreaView.svelte';
import { EDITOR_GROUP_ID_ATTRIBUTE, type EditorGroup } from '#lib/editor_group.svelte.ts';
import { Frontend } from '#lib/frontend.svelte.ts';
import { DiskfilePath, SerializableDisknode } from '#lib/diskfile_types.ts';
import { to_file_tab_address } from '#lib/tab_address.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { monkeypatch_zzz_for_tests } from './test_helpers.ts';
import { install_fake_disk, type FakeDisk } from './diskfile_test_helpers.ts';

/**
 * A `ResizeObserver` whose callbacks a test fires — jsdom lays nothing out,
 * so a test sets an element's size and reports it, as a resize would.
 */
const observers: Array<{ callback: ResizeObserverCallback; targets: Set<Element> }> = [];
class ResizeObserverFake {
	readonly #entry: { callback: ResizeObserverCallback; targets: Set<Element> };
	constructor(callback: ResizeObserverCallback) {
		this.#entry = { callback, targets: new Set() };
		observers.push(this.#entry);
	}
	observe(target: Element): void {
		this.#entry.targets.add(target);
	}
	unobserve(target: Element): void {
		this.#entry.targets.delete(target);
	}
	disconnect(): void {
		this.#entry.targets.clear();
	}
}

/** Gives `element` a `clientWidth` and reports the resize to its observers. */
const resize = (element: Element, width: number): void => {
	Object.defineProperty(element, 'clientWidth', { configurable: true, value: width });
	for (const { callback, targets } of observers) {
		if (targets.has(element)) {
			callback([{ target: element } as ResizeObserverEntry], null as never);
		}
	}
	flushSync();
};

/**
 * The editor area: the workspace's groups in a row with a splitter between
 * each two, the active one marked, a tab dragged from one dropping onto
 * another.
 */

// home, the empty state, ends in the footer, which needs the site's context
vi.mock('#lib/PageFooter.svelte', () => ({ default: () => undefined }));

const SOURCE_DIR = parse_or_throw(SerializableDisknode.def.source_dir, '/w/');
const A = parse_or_throw(DiskfilePath, '/w/a.txt');
const B = parse_or_throw(DiskfilePath, '/w/b.txt');

let app: Frontend;
let disk: FakeDisk;
const cleanups: Array<() => void> = [];

beforeEach(async () => {
	vi.stubGlobal('ResizeObserver', ResizeObserverFake);
	vi.spyOn(console, 'log').mockImplementation(() => undefined);
	app = monkeypatch_zzz_for_tests(new Frontend());
	disk = install_fake_disk(app, SOURCE_DIR);
	// a backend with a filesystem, so a file tab shows its file and nothing pings
	app.capabilities.backend = {
		name: 'backend',
		data: null,
		status: 'success',
		message_id: null,
		error_message: null,
		updated: 1
	};
	app.zzz_dir = '/w/';
	await disk.load(A, 'a');
	await disk.load(B, 'b');
});
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	app.dispose();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const render = (): HTMLElement => {
	const target = document.createElement('div');
	document.body.append(target);
	const mounted = mount(FrontendContextHarness, {
		target,
		props: { app, component: EditorAreaView, props: {} }
	});
	flushSync();
	cleanups.push(() => {
		void unmount(mounted);
		target.remove();
		flushSync();
	});
	return target;
};

const group_element = (target: HTMLElement, group: EditorGroup): HTMLElement => {
	const element = target.querySelector<HTMLElement>(`[${EDITOR_GROUP_ID_ATTRIBUTE}="${group.id}"]`);
	assert.ok(element, 'the group renders');
	return element;
};

/** Two groups: A and B in the first, B in the second, which is active. */
const split = (): [EditorGroup, EditorGroup] => {
	const first = app.editor.active_group;
	first.open(to_file_tab_address(A));
	first.open(to_file_tab_address(B));
	app.intents.group_split();
	const second = app.workspace.groups[1];
	assert.ok(second);
	return [first, second];
};

const drag = (element: Element, type: string): Event => {
	const event = new Event(type, { bubbles: true, cancelable: true });
	element.dispatchEvent(event);
	flushSync();
	return event;
};

describe('the editor area', () => {
	test('one group: no splitter, no active mark', () => {
		const target = render();
		assert.strictEqual(target.querySelectorAll(`[${EDITOR_GROUP_ID_ATTRIBUTE}]`).length, 1);
		assert.isNull(target.querySelector('[role="separator"]'));
		assert.isFalse(group_element(target, app.editor.active_group).classList.contains('active'));
	});

	test('a split renders both groups with a splitter between, the active one marked', () => {
		const [first, second] = split();
		const target = render();
		const separators = target.querySelectorAll('[role="separator"]');
		assert.strictEqual(separators.length, 1);
		assert.strictEqual(separators[0]!.getAttribute('aria-label'), 'resize the editor group');
		assert.isFalse(group_element(target, first).classList.contains('active'));
		assert.isTrue(group_element(target, second).classList.contains('active'));
	});

	test('each splitter works in its pair’s pixels, from the row’s width and the shares', () => {
		const [first, second] = split();
		app.intents.group_split({ group: first.id, tab: to_file_tab_address(A) }); // [0.25, 0.25, 0.5]
		const target = render();
		const row = target.querySelector('.editor-area');
		assert.ok(row);
		resize(row, 1000);
		const values = (): Array<[string | null, string | null, string | null]> =>
			Array.from(target.querySelectorAll('[role="separator"]')).map((el) => [
				el.getAttribute('aria-valuenow'),
				el.getAttribute('aria-valuemin'),
				el.getAttribute('aria-valuemax')
			]);
		assert.deepEqual(values(), [
			['250', '100', '400'],
			['250', '100', '650']
		]);
		const [, middle] = app.workspace.groups;
		const separators = target.querySelectorAll('[role="separator"]');
		separators[1]!.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
		);
		flushSync();
		assert.closeTo(middle!.size, 0.266, 1e-9, '+16px of 1000');
		assert.closeTo(second.size, 0.484, 1e-9);
		// the first group closing: the row's two left, the splitter's pair the whole row
		app.intents.tab_close({ tab: to_file_tab_address(A), group: first.id });
		app.intents.tab_close({ tab: to_file_tab_address(B), group: first.id });
		flushSync();
		assert.strictEqual(app.workspace.groups.length, 2);
		const [[now, min, max]] = values() as [[string, string, string]];
		assert.closeTo(Number(now), 516, 1e-6);
		assert.deepEqual([min, max], ['100', '900']);
	});

	test('a pointer coming into a group makes it the active one', () => {
		const [first] = split();
		const target = render();
		const element = group_element(target, first);
		element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		flushSync();
		assert.strictEqual(app.editor.active_group, first);
		assert.isTrue(element.classList.contains('active'));
		const before = app.recent_intents.entries.length;
		element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		flushSync();
		assert.strictEqual(app.recent_intents.entries.length, before, 'no call when already active');
	});

	test('a tab dragged from one group drops onto another, in front of the tab it drops on', () => {
		const [first, second] = split();
		const target = render();
		const a_item = group_element(target, first).querySelector('[data-tab-index="0"]');
		assert.ok(a_item);
		drag(a_item.firstElementChild!, 'dragstart');
		assert.strictEqual(app.editor.dragged_tab?.path, A);
		const b_item = group_element(target, second).querySelector('[data-tab-index="0"]');
		assert.ok(b_item);
		assert.ok(drag(b_item, 'dragover').defaultPrevented, 'the other group takes it');
		assert.ok(drag(b_item, 'drop').defaultPrevented);
		assert.isNull(app.editor.dragged_tab);
		assert.deepEqual(
			second.ordered_tabs.map((t) => t.path),
			[A, B]
		);
		assert.deepEqual(
			first.ordered_tabs.map((t) => t.path),
			[B]
		);
		assert.strictEqual(app.editor.active_group, second);
	});

	test('its own group leaves a drag to the strip’s reorder', () => {
		const [first] = split();
		const target = render();
		const element = group_element(target, first);
		const a_item = element.querySelector('[data-tab-index="0"]');
		assert.ok(a_item);
		drag(a_item.firstElementChild!, 'dragstart');
		drag(element, 'drop');
		assert.deepEqual(
			first.ordered_tabs.map((t) => t.path),
			[A, B]
		);
		drag(a_item.firstElementChild!, 'dragend');
		assert.isNull(app.editor.dragged_tab);
	});

	test('dropped onto a group’s view, the tab goes to the end, and the emptied group closes', () => {
		const [first, second] = split();
		app.intents.tab_close({ tab: to_file_tab_address(A), group: first.id });
		const target = render();
		const b_item = group_element(target, first).querySelector('[data-tab-index="0"]');
		assert.ok(b_item);
		drag(b_item.firstElementChild!, 'dragstart');
		drag(group_element(target, second), 'drop');
		assert.deepEqual(app.workspace.groups, [second]);
		assert.deepEqual(
			second.ordered_tabs.map((t) => t.path),
			[B]
		);
		assert.strictEqual(target.querySelectorAll(`[${EDITOR_GROUP_ID_ATTRIBUTE}]`).length, 1);
	});
});
