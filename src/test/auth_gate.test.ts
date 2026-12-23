import { describe, test, assert } from 'vitest';

import {
	is_public_route,
	to_auth_gate_state,
	to_auth_redirect,
	type AuthGateInput
} from '#lib/auth_gate.ts';

describe('is_public_route', () => {
	test('about, and pages below it, are public', () => {
		for (const pathname of ['/about', '/about/', '/about/x']) {
			assert.ok(is_public_route(pathname), pathname);
		}
	});

	test('prerendered files served without clean URLs are public too', () => {
		for (const pathname of ['/about.html', '/about/x.html']) {
			assert.ok(is_public_route(pathname), pathname);
		}
	});

	test('everything else is gated', () => {
		for (const pathname of [
			'/',
			'/chats',
			'/chats.html',
			'/index.html',
			'/aboutx',
			'/aboutx.html',
			'/docs',
			'/docs/api',
			'/files/docs',
			'/settings'
		]) {
			assert.ok(!is_public_route(pathname), pathname);
		}
	});

	test('takes paths resolved against a base path', () => {
		assert.ok(is_public_route('/zzz/docs/api', ['/zzz/about', '/zzz/docs']));
		assert.ok(!is_public_route('/docs', ['/zzz/about', '/zzz/docs']));
	});
});

describe('to_auth_gate_state', () => {
	const settled: AuthGateInput = {
		session_checked: true,
		backend_checked: true,
		backend_reachable: true,
		verified: false,
		needs_bootstrap: false
	};

	test('checking until both the first session check and the backend probe settle', () => {
		assert.strictEqual(to_auth_gate_state({ ...settled, session_checked: false }), 'checking');
		assert.strictEqual(to_auth_gate_state({ ...settled, backend_checked: false }), 'checking');
	});

	test('a verified session is the app mounting, not a form', () => {
		assert.strictEqual(to_auth_gate_state({ ...settled, verified: true }), 'checking');
	});

	test('no backend says the daemon is needed, never a login form', () => {
		assert.strictEqual(
			to_auth_gate_state({ ...settled, backend_reachable: false }),
			'daemon_unreachable'
		);
		assert.strictEqual(
			to_auth_gate_state({ ...settled, backend_reachable: false, needs_bootstrap: true }),
			'daemon_unreachable'
		);
	});

	test('bootstrap when no account exists, else login', () => {
		assert.strictEqual(to_auth_gate_state({ ...settled, needs_bootstrap: true }), 'bootstrap');
		assert.strictEqual(to_auth_gate_state(settled), 'login');
	});

	test('a login or bootstrap in flight keeps its form (no spinner after the first check)', () => {
		// `AuthState.verifying` isn't an input: only the first check shows `checking`
		assert.strictEqual(to_auth_gate_state(settled), 'login');
		assert.strictEqual(to_auth_gate_state({ ...settled, needs_bootstrap: true }), 'bootstrap');
	});
});

describe('to_auth_redirect', () => {
	test('keeps the path, query, and hash of the page the gate replaced', () => {
		assert.strictEqual(
			to_auth_redirect(new URL('http://localhost:4460/projects?open=%2Fhome%2Fa#x')),
			'/projects?open=%2Fhome%2Fa#x'
		);
		assert.strictEqual(to_auth_redirect(new URL('http://localhost:4460/')), '/');
	});

	test('a protocol-relative path returns to the root, never another origin', () => {
		for (const href of [
			'http://localhost:4460//evil.example/x?q=1',
			'http://localhost:4460/\\evil.example/x',
			'http://localhost:4460///evil.example'
		]) {
			const url = new URL(href);
			assert.ok(url.pathname.startsWith('//'), `precondition: ${url.pathname}`);
			assert.strictEqual(to_auth_redirect(url), '/', href);
			assert.strictEqual(to_auth_redirect(url, '/base/'), '/base/', href);
		}
		// a double slash later in the path is just a path
		assert.strictEqual(to_auth_redirect(new URL('http://localhost:4460/a//b')), '/a//b');
	});

	test('a pathname starting with a slash and backslash falls back too', () => {
		// the URL parser normalizes `\` to `/` for http, so feed the pathname directly
		// eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
		const url = { pathname: '/\\evil.example', search: '', hash: '' } as URL;
		assert.strictEqual(to_auth_redirect(url), '/');
	});
});
