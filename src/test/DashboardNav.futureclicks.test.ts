import { describe, test, assert } from 'vitest';

import { Futureclicks } from '#lib/DashboardNav.svelte';

/** What `Futureclicks.navigated` reads of a navigation. */
const navigation = (from: string | null, to: string | null) =>
	({
		from: from === null ? null : { route: { id: from } },
		to: to === null ? null : { route: { id: to } }
	}) as Parameters<Futureclicks['navigated']>[0];

describe('Futureclicks', () => {
	test('the third click switches futuremode, then each click on home does', () => {
		const clicks = new Futureclicks();
		assert.isFalse(clicks.clicked(true));
		assert.isFalse(clicks.clicked(false));
		assert.isTrue(clicks.clicked(false), 'the third, wherever it lands');
		assert.isTrue(clicks.activated);
		assert.isTrue(clicks.clicked(true));
		assert.isFalse(clicks.clicked(false), 'once switched, only on home');
	});

	test('leaving home before the switch starts the count over', () => {
		const clicks = new Futureclicks();
		clicks.clicked(true);
		clicks.clicked(true);
		clicks.navigated(navigation('/', '/chats'));
		assert.strictEqual(clicks.count, 0);
		assert.isFalse(clicks.clicked(true));
		clicks.clicked(true);
		clicks.navigated(navigation('/chats', '/files'));
		assert.strictEqual(clicks.count, 2, 'only leaving home resets');
		assert.isTrue(clicks.clicked(true));
		clicks.navigated(navigation('/', '/chats'));
		assert.isTrue(clicks.activated, 'kept once switched');
	});
});
