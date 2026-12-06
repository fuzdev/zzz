import { vi } from 'vitest';

// SvelteKit's `$app/state` has no page outside a started app, so code that reads it — an
// intent's `show_editor_area` reads `page.route` — sees a workbench route at `/` unless a test
// file mocks `$app/state` itself, which takes precedence
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/'), route: { id: '/' }, params: {}, state: {} },
	navigating: { type: null }
}));
