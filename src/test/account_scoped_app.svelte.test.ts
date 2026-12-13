import { test, assert } from 'vitest';

import { AccountScopedApp } from '#lib/account_scoped_app.svelte.ts';

interface FakeApp {
	account_id: string;
	disposed: boolean;
}

const create_holder = () => {
	const created: Array<FakeApp> = [];
	const holder = new AccountScopedApp<FakeApp>({
		create: (account_id) => {
			const app = { account_id, disposed: false };
			created.push(app);
			return app;
		},
		dispose: (app) => {
			// disposed only once it's no longer current
			assert.notStrictEqual(holder.current, app);
			app.disposed = true;
		}
	});
	return { holder, created };
};

test('no App until the session is verified and its account known', () => {
	const { holder, created } = create_holder();
	holder.sync(false, undefined);
	assert.isUndefined(holder.current);
	// a login sets `verified` before its `check_session` lands the account
	holder.sync(true, undefined);
	assert.isUndefined(holder.current);
	holder.sync(true, 'a');
	const app = holder.current as FakeApp | undefined; // `sync` moves it: widen the narrowing above
	assert.ok(app);
	assert.strictEqual(app.account_id, 'a');
	assert.strictEqual(created.length, 1);
});

test('the same account keeps its App', () => {
	const { holder, created } = create_holder();
	holder.sync(true, 'a');
	const first = holder.current;
	holder.sync(true, 'a');
	assert.strictEqual(holder.current, first);
	assert.strictEqual(created.length, 1);
});

test('the session ending disposes the App', () => {
	const { holder, created } = create_holder();
	holder.sync(true, 'a');
	holder.sync(false, undefined);
	assert.isUndefined(holder.current);
	assert.ok(created[0]!.disposed);
	// signing in again builds a fresh one
	holder.sync(true, 'a');
	assert.strictEqual(created.length, 2);
	assert.strictEqual(holder.current, created[1]);
});

test('another account signed in while verified rebuilds the App', () => {
	const { holder, created } = create_holder();
	holder.sync(true, 'a');
	const old = holder.current;
	// a recheck's `changed`: `recheck_session` sets the new account, `verified` still true
	holder.sync(true, 'b');
	assert.ok(old?.disposed);
	assert.ok(holder.current);
	assert.notStrictEqual(holder.current, old);
	assert.strictEqual(holder.current.account_id, 'b');
	assert.ok(!holder.current.disposed);
	assert.strictEqual(created.length, 2);
});

test('a verified session that loses its account drops the App', () => {
	const { holder, created } = create_holder();
	holder.sync(true, 'a');
	// a login over another identity clears the account until its own check lands
	holder.sync(true, null);
	assert.isUndefined(holder.current);
	assert.ok(created[0]!.disposed);
});

test('a session no longer verified drops the App even while its account lingers', () => {
	const { holder, created } = create_holder();
	holder.sync(true, 'a');
	// `verified` alone decides: an App never outlives a sign-out, even with an account still set
	holder.sync(false, 'a');
	assert.isUndefined(holder.current);
	assert.ok(created[0]!.disposed);
});
