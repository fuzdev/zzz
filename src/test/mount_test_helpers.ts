/**
 * Mounting a component in an app's context for the DOM tests, driving it as a
 * user would, and the stubs jsdom needs for one with transitions.
 *
 * @module
 */

import { flushSync, mount, unmount, type ComponentProps } from 'svelte';
import { assert, vi } from 'vitest';

import type { Frontend } from '#lib/frontend.svelte.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';
import { to_visible_text } from './test_helpers.ts';

export interface MountedInApp {
	target: HTMLElement;
	/** Unmounts it, once, however often it's called. */
	destroy: () => void;
}

/**
 * Mounts `component` in `app`'s context, its `destroy` pushed onto `cleanups`
 * for the test's `afterEach`.
 */
export const mount_in_app = (
	app: Frontend,
	cleanups: Array<() => void>,
	component: ComponentProps<typeof FrontendContextHarness>['component'],
	props: Record<string, unknown> = {}
): MountedInApp => {
	const target = document.createElement('div');
	document.body.append(target);
	// ahead of the mount, which can throw
	cleanups.push(() => target.remove());
	const mounted = mount(FrontendContextHarness, { target, props: { app, component, props } });
	flushSync();
	let destroyed = false;
	const destroy = (): void => {
		if (destroyed) return;
		destroyed = true;
		void unmount(mounted);
		target.remove();
		flushSync();
	};
	cleanups.push(destroy);
	return { target, destroy };
};

/**
 * Lets pending promise continuations run, enough for an open or a navigation to
 * land, then flushes what they changed.
 */
export const settle = async (): Promise<void> => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
	flushSync();
};

export const textarea_of = (target: HTMLElement): HTMLTextAreaElement => {
	const textarea = target.querySelector('textarea');
	assert.ok(textarea, 'renders a textarea');
	return textarea;
};

/** Replaces the field's text with `value`, as typing it would. */
export const type_into = (field: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
	field.value = value;
	field.dispatchEvent(new Event('input', { bubbles: true }));
	flushSync();
};

/** The first button whose visible text is exactly `text`. */
export const find_button = (target: HTMLElement, text: string): HTMLButtonElement => {
	const button = Array.from(target.querySelectorAll('button')).find(
		(b) => to_visible_text(b) === text
	);
	assert.ok(button, `a "${text}" button`);
	return button;
};

export const click_button = (target: HTMLElement, text: string): void => {
	find_button(target, text).click();
	flushSync();
};

/**
 * Gives the details drawer's panel a transition, as a browser with motion allowed
 * computes it. `vi.restoreAllMocks` undoes it.
 */
export const allow_drawer_motion = (): void => {
	const original = window.getComputedStyle.bind(window);
	vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
		el.classList.contains('details-drawer-panel')
			? ({ transitionDuration: '0.2s' } as CSSStyleDeclaration)
			: original(el, pseudo)
	);
};

/**
 * Stubs `Element.prototype.animate`, which jsdom lacks and Svelte's transitions
 * call, with an animation that finishes in a microtask. Returns the restore.
 */
export const stub_element_animate = (): (() => void) => {
	const original = Element.prototype.animate as Element['animate'] | undefined;
	Element.prototype.animate = () => {
		const animation = {
			onfinish: null as (() => void) | null,
			cancel: () => {},
			finished: Promise.resolve()
		};
		queueMicrotask(() => animation.onfinish?.());
		return animation as unknown as Animation;
	};
	return () => {
		if (original) {
			Element.prototype.animate = original;
		} else {
			delete (Element.prototype as Partial<Element>).animate;
		}
	};
};
