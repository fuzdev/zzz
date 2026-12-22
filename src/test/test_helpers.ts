/**
 * An element's text as a browser names it, which jsdom can't: without the subtrees
 * hidden by `aria-hidden` (like `SwapButton`'s form not shown) or an inline
 * `visibility: hidden`, whitespace collapsed.
 */
export const to_visible_text = (el: Element): string => {
	const parts: Array<string> = [];
	const walk = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			parts.push(node.textContent ?? '');
			return;
		}
		if (!(node instanceof HTMLElement)) return;
		if (node.getAttribute('aria-hidden') === 'true' || node.style.visibility === 'hidden') return;
		for (const child of node.childNodes) walk(child);
	};
	walk(el);
	return parts.join('').replace(/\s+/g, ' ').trim();
};

/** Lets pending promise continuations run. */
export const flush = async (): Promise<void> => {
	for (let i = 0; i < 10; i++) {
		await Promise.resolve();
	}
};
