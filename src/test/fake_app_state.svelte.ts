/**
 * A reactive stand-in for SvelteKit's `$app/state` `page`, with a history
 * that `fake_goto` moves as SvelteKit's `goto` does for a shallow entry
 * (`page.shallow.url`, `page.url` left alone) or a full one.
 */

export interface FakePage {
	url: URL;
	shallow: { url: URL } | null;
	state: Record<string, unknown>;
}

export const fake_page: FakePage = $state({
	url: new URL('http://localhost/'),
	shallow: null,
	state: {}
});

interface FakeEntry {
	url: URL;
	shallow: boolean;
}

let entries: Array<FakeEntry> = [];
let index = 0;

const show = (entry: FakeEntry): void => {
	if (entry.shallow) {
		fake_page.shallow = { url: entry.url };
	} else {
		fake_page.url = entry.url;
		fake_page.shallow = null;
	}
};

/** Starts the history at `href`, a loaded page. */
export const reset_fake_history = (href: string): void => {
	entries = [{ url: new URL(href), shallow: false }];
	index = 0;
	show(entries[0]!);
};

/** What `goto` does: a new entry, or the current one replaced; shallow keeps the page. */
export const fake_goto = (
	url: string | URL,
	options?: { shallow?: boolean; replace?: boolean }
): Promise<void> => {
	const entry: FakeEntry = {
		url: new URL(String(url), 'http://localhost/'),
		shallow: !!options?.shallow
	};
	if (options?.replace) {
		entries[index] = entry;
	} else {
		entries = entries.slice(0, index + 1);
		entries.push(entry);
		index++;
	}
	show(entry);
	return Promise.resolve();
};

/** The browser's back button. */
export const fake_back = (): void => {
	if (index === 0) return;
	index--;
	show(entries[index]!);
};

/** The history's hrefs, and which is current. */
export const fake_history = (): { hrefs: Array<string>; index: number } => ({
	hrefs: entries.map((entry) => entry.url.href),
	index
});
