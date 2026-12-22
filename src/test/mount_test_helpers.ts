/**
 * Mounting a component in an app's context for the DOM tests, and the Web
 * Animations stub jsdom needs for one with transitions.
 *
 * @module
 */

import { flushSync, mount, unmount, type ComponentProps } from 'svelte';

import type { Frontend } from '#lib/frontend.svelte.ts';

import FrontendContextHarness from './FrontendContextHarness.svelte';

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
