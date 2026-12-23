import { describe, test, assert } from 'vitest';
import { mdz_parse } from '@fuzdev/mdz/mdz.ts';

import {
	resolve_markdown_link,
	to_directory_readme_path,
	to_markdown_headings,
	to_markdown_link_mark,
	to_markdown_link_status,
	to_markdown_link_title,
	to_markdown_links,
	to_root_dir,
	type MarkdownLinkIndex,
	type MarkdownLinkTarget
} from '#lib/markdown_links.ts';
import type { FileIndexIgnoreRule } from '#lib/diskfile_helpers.ts';

const FILE = '/w/docs/guide.md';
const OPTIONS = { file_path: FILE, root_dir: '/w/' };

const path_target = (
	path: string,
	extra: Partial<Extract<MarkdownLinkTarget, { kind: 'path' }>> = {}
): MarkdownLinkTarget => ({
	kind: 'path',
	path,
	directory: false,
	fragment: null,
	root_relative: false,
	...extra
});

describe('resolve_markdown_link', () => {
	const cases: Array<[href: string, expected: MarkdownLinkTarget]> = [
		['./x.md', path_target('/w/docs/x.md')],
		['x.md', path_target('/w/docs/x.md')],
		['../README.md', path_target('/w/README.md')],
		['./a/../b/./c.md', path_target('/w/docs/b/c.md')],
		['a//b.md', path_target('/w/docs/a/b.md')],
		['X.MD', path_target('/w/docs/X.MD')],
		['sub/', path_target('/w/docs/sub/', { directory: true })],
		['sub', path_target('/w/docs/sub')],
		['.', path_target('/w/docs/', { directory: true })],
		['./', path_target('/w/docs/', { directory: true })],
		['..', path_target('/w/', { directory: true })],
		['../..', path_target('/', { directory: true })],
		['a%20b.md', path_target('/w/docs/a b.md')],
		['x.md?plain=1', path_target('/w/docs/x.md')],
		['x.md#Some%20Heading', path_target('/w/docs/x.md', { fragment: 'Some Heading' })],
		['x.md?q=1#frag', path_target('/w/docs/x.md', { fragment: 'frag' })],
		['x.md#', path_target('/w/docs/x.md')],
		['/src/a.md', path_target('/w/src/a.md', { root_relative: true })],
		['/', path_target('/w/', { directory: true, root_relative: true })],
		['#later', { kind: 'fragment', fragment: 'later' }],
		['#a%20b', { kind: 'fragment', fragment: 'a b' }],
		['#a%zz', { kind: 'fragment', fragment: 'a%zz' }],
		['https://example.com/x', { kind: 'external', href: 'https://example.com/x' }],
		['HTTP://example.com', { kind: 'external', href: 'HTTP://example.com' }],
		['', { kind: 'inert' }],
		['#', { kind: 'inert' }],
		['?q=1', { kind: 'inert' }],
		['?q#frag', { kind: 'inert' }],
		['mailto:a@b.c', { kind: 'inert' }],
		// eslint-disable-next-line no-script-url
		['javascript:alert(1)', { kind: 'inert' }],
		['//evil.example/x', { kind: 'inert' }],
		['a\\b.md', { kind: 'inert' }],
		['../../../x.md', { kind: 'inert' }],
		['/../x.md', { kind: 'inert' }],
		['a%2Fb.md', { kind: 'inert' }],
		['a%00.md', { kind: 'inert' }],
		['a%zz.md', { kind: 'inert' }]
	];
	for (const [href, expected] of cases) {
		test(JSON.stringify(href), () => {
			assert.deepEqual(resolve_markdown_link(href, OPTIONS), expected);
		});
	}

	test('without a file, path links are inert, and fragments and external links still resolve', () => {
		assert.deepEqual(resolve_markdown_link('./x.md'), { kind: 'inert' });
		assert.deepEqual(resolve_markdown_link('/x.md', { file_path: null }), { kind: 'inert' });
		assert.deepEqual(resolve_markdown_link('#a'), { kind: 'fragment', fragment: 'a' });
		assert.strictEqual(resolve_markdown_link('https://x.dev').kind, 'external');
	});

	test('without a root, root-relative links are inert and relative ones resolve', () => {
		assert.deepEqual(resolve_markdown_link('/x.md', { file_path: FILE }), { kind: 'inert' });
		assert.deepEqual(
			resolve_markdown_link('x.md', { file_path: FILE }),
			path_target('/w/docs/x.md')
		);
	});

	test('a file at the filesystem root resolves beside it', () => {
		assert.deepEqual(resolve_markdown_link('x.md', { file_path: '/a.md' }), path_target('/x.md'));
		assert.deepEqual(resolve_markdown_link('../x.md', { file_path: '/a.md' }), { kind: 'inert' });
	});
});

describe('to_root_dir', () => {
	test('picks the innermost root holding the path', () => {
		assert.strictEqual(to_root_dir('/w/a/b.md', ['/w/', '/w/a/', '/x/']), '/w/a/');
		assert.strictEqual(to_root_dir('/w/b.md', ['/w/a/', '/w/']), '/w/');
	});

	test('a sibling sharing a prefix is no root', () => {
		assert.isNull(to_root_dir('/work/b.md', ['/w/']));
	});
});

const create_index = (
	files: Array<string>,
	roots: Array<string> = ['/w/'],
	top_level_roots: Array<string> = [],
	unfocused_dirs: Array<string> = [],
	ignore_rules: ReadonlyMap<string, FileIndexIgnoreRule> = new Map()
): MarkdownLinkIndex => {
	const file_set = new Set(files);
	return {
		has_file: (path) => file_set.has(path),
		has_directory: (path) => files.some((f) => f.startsWith(path)),
		roots,
		top_level_roots,
		unfocused_dirs,
		ignore_rules
	};
};

describe('to_markdown_link_status', () => {
	const index = create_index(['/w/docs/x.md', '/w/docs/sub/README.md']);
	const status = (href: string): string => {
		const target = resolve_markdown_link(href, OPTIONS);
		assert.strictEqual(target.kind, 'path');
		return to_markdown_link_status(target as Extract<MarkdownLinkTarget, { kind: 'path' }>, index);
	};

	test('an indexed file', () => {
		assert.strictEqual(status('./x.md'), 'file');
	});

	test('a folder holding indexed files, with or without a trailing slash', () => {
		assert.strictEqual(status('sub/'), 'directory');
		assert.strictEqual(status('sub'), 'directory');
		assert.strictEqual(status('..'), 'directory');
	});

	test('a file named with a trailing slash is no folder', () => {
		assert.strictEqual(status('x.md/'), 'broken');
	});

	test('missing inside a root is broken', () => {
		assert.strictEqual(status('./missing.md'), 'broken');
		assert.strictEqual(status('./X.MD'), 'broken', 'case-sensitive');
	});

	test('outside every root is never broken', () => {
		assert.strictEqual(status('../../elsewhere.md'), 'outside');
	});

	test('inside a folder the index skips is never broken', () => {
		assert.strictEqual(status('../node_modules/pkg/README.md'), 'skipped');
		assert.strictEqual(status('../.git/config'), 'skipped');
		assert.strictEqual(status('./target/'), 'skipped');
		assert.strictEqual(status('./.zzz-tmp-abc'), 'skipped');
	});

	test('a skipped name above the root is no reason to doubt', () => {
		const deep = create_index([], ['/home/u/dist/w/']);
		const target = resolve_markdown_link('./missing.md', { file_path: '/home/u/dist/w/a.md' });
		assert.strictEqual(
			to_markdown_link_status(target as Extract<MarkdownLinkTarget, { kind: 'path' }>, deep),
			'broken'
		);
	});

	describe('under a focused git root', () => {
		// `/dev/` is a registry root on fixed names, `/dev/app/` a focused repo on git's rule
		const git = create_index(
			['/dev/app/a.md', '/dev/app/dist/x.js'],
			['/dev/app/'],
			['/dev/'],
			[],
			new Map([
				[
					'/dev/app/',
					{
						kind: 'git',
						paths: new Set(['out/', 'x.log', 'docs/build/']),
						nested: new Set(['vendor/lib/'])
					}
				]
			])
		);
		const status_in = (href: string): string => {
			const target = resolve_markdown_link(href, { file_path: '/dev/app/a.md' });
			assert.strictEqual(target.kind, 'path');
			return to_markdown_link_status(target as Extract<MarkdownLinkTarget, { kind: 'path' }>, git);
		};

		test('a link into what git ignores is not indexed, never broken', () => {
			assert.strictEqual(status_in('./out/gen.js'), 'skipped');
			assert.strictEqual(status_in('./out/'), 'skipped');
			assert.strictEqual(status_in('./out'), 'skipped', 'a folder entry without its slash');
			assert.strictEqual(status_in('./x.log'), 'skipped', 'a file entry');
			assert.strictEqual(status_in('./docs/build/a/b.html'), 'skipped');
		});

		test('git, not the fixed names, decides', () => {
			assert.strictEqual(status_in('./dist/x.js'), 'file', 'a tracked dist is indexed');
			assert.strictEqual(status_in('./dist/gone.js'), 'broken');
			assert.strictEqual(
				status_in('./node_modules/x/README.md'),
				'broken',
				'git doesn’t ignore it'
			);
			assert.strictEqual(status_in('./x.log/'), 'broken', 'a file entry names no folder');
			assert.strictEqual(status_in('./docs/gone.md'), 'broken');
		});

		test('the names ignored under every rule still are', () => {
			assert.strictEqual(status_in('./.git/config'), 'skipped');
			assert.strictEqual(status_in('./.zzz-tmp-a'), 'skipped');
		});

		test('a repo nested in the git root is not indexed, never broken', () => {
			assert.strictEqual(status_in('./vendor/lib/README.md'), 'skipped');
			assert.strictEqual(status_in('./vendor/lib'), 'skipped');
			assert.strictEqual(status_in('./vendor/gone.md'), 'broken');
		});
	});

	test('a path an outer filer indexes is broken where the inner one skips it', () => {
		// a plain dir `/s/` around a checkout `/s/repo/` whose `build/` git ignores
		const overlapping = create_index(
			['/s/repo/a.md'],
			['/s/', '/s/repo/'],
			[],
			[],
			new Map([['/s/repo/', { kind: 'git', paths: new Set(['build/']), nested: new Set() }]])
		);
		const status_of = (href: string): string => {
			const target = resolve_markdown_link(href, { file_path: '/s/repo/a.md' });
			assert.strictEqual(target.kind, 'path');
			return to_markdown_link_status(
				target as Extract<MarkdownLinkTarget, { kind: 'path' }>,
				overlapping
			);
		};
		assert.strictEqual(status_of('./build/x.js'), 'broken');
		// every filer skips `.git`
		assert.strictEqual(status_of('./.git/config'), 'skipped');
	});

	test('a root-relative miss is unconfirmed, a hit is found', () => {
		assert.strictEqual(status('/nope.md'), 'root_relative');
		assert.strictEqual(status('/docs/x.md'), 'file');
	});

	describe('under a registry root indexed at its top level', () => {
		// `/dev/` is the registry root, `/dev/app/` its one focused repo
		const registry = create_index(
			['/dev/README.md', '/dev/app/a.md'],
			['/dev/app/'],
			['/dev/'],
			['/dev/site/']
		);
		const status_from = (href: string, file_path: string): string => {
			const target = resolve_markdown_link(href, { file_path });
			assert.strictEqual(target.kind, 'path');
			return to_markdown_link_status(
				target as Extract<MarkdownLinkTarget, { kind: 'path' }>,
				registry
			);
		};

		test('an unfocused repo is out of sight, never broken', () => {
			assert.strictEqual(status_from('../site/x.md', '/dev/app/a.md'), 'unfocused');
			assert.strictEqual(status_from('../site/', '/dev/app/a.md'), 'unfocused');
			assert.strictEqual(status_from('./site/x.md', '/dev/README.md'), 'unfocused');
		});

		test('a registry entry linked without a trailing slash is out of sight too', () => {
			assert.strictEqual(status_from('./site', '/dev/README.md'), 'unfocused');
			assert.strictEqual(status_from('../site', '/dev/app/README.md'), 'unfocused');
			assert.strictEqual(status_from('../site/deep/x.md', '/dev/app/README.md'), 'unfocused');
		});

		test('an unregistered dir in the root linked without a slash reads as a missing loose file', () => {
			// the index can't tell `./scratch` from a file, and lists no unregistered dir
			assert.strictEqual(status_from('./scratch', '/dev/README.md'), 'broken');
		});

		test('a loose file at the root is indexed, so a missing one is broken', () => {
			assert.strictEqual(status_from('../README.md', '/dev/app/a.md'), 'file');
			assert.strictEqual(status_from('../GONE.md', '/dev/app/a.md'), 'broken');
		});

		test('a loose file the root’s fixed names skip is not indexed, never broken', () => {
			assert.strictEqual(status_from('./dist', '/dev/README.md'), 'skipped');
			assert.strictEqual(status_from('../node_modules', '/dev/app/a.md'), 'skipped');
		});

		test('a focused repo is covered whole', () => {
			assert.strictEqual(status_from('./gone.md', '/dev/app/a.md'), 'broken');
		});

		test('root-relative links resolve against the focused repo, or the root for its loose files', () => {
			const links = to_markdown_links(mdz_parse('[a](/a.md)'), {
				file_path: '/dev/app/docs/x.md',
				index: registry
			});
			assert.strictEqual(links[0]!.status, 'file');
			const loose = to_markdown_links(mdz_parse('[r](/README.md)'), {
				file_path: '/dev/notes.md',
				index: registry
			});
			assert.strictEqual(loose[0]!.status, 'file');
		});
	});
});

describe('to_markdown_link_mark', () => {
	test('broken is marked broken, what the index can not see unknown, the rest unmarked', () => {
		assert.strictEqual(to_markdown_link_mark('broken'), 'broken');
		for (const status of ['outside', 'unfocused', 'skipped', 'root_relative'] as const) {
			assert.strictEqual(to_markdown_link_mark(status), 'unknown');
		}
		for (const status of ['file', 'directory', null] as const) {
			assert.isNull(to_markdown_link_mark(status));
		}
	});
});

describe('to_directory_readme_path', () => {
	test('finds a README, first name first', () => {
		const index = create_index(['/w/a/readme.md', '/w/a/README.md', '/w/b/Readme.md']);
		assert.strictEqual(to_directory_readme_path('/w/a/', index), '/w/a/README.md');
		assert.strictEqual(to_directory_readme_path('/w/b/', index), '/w/b/Readme.md');
		assert.isNull(to_directory_readme_path('/w/c/', index));
	});

	test('a folder with no trailing slash finds the same README', () => {
		const index = create_index(['/w/a/README.md', '/w/bREADME.md']);
		assert.strictEqual(to_directory_readme_path('/w/a', index), '/w/a/README.md');
		assert.isNull(to_directory_readme_path('/w/b', index));
	});
});

describe('to_markdown_headings', () => {
	test('lists headings in order with their level, id, text, and offset', () => {
		const source = '# Title\n\ntext\n\n## Sub **bold** `code`\n\n> ### quoted\n';
		const headings = to_markdown_headings(mdz_parse(source));
		assert.deepEqual(
			headings.map(({ level, text }) => [level, text]),
			[
				[1, 'Title'],
				[2, 'Sub bold code'],
				[3, 'quoted']
			]
		);
		assert.strictEqual(headings[0]!.id, 'title');
		assert.strictEqual(source.slice(headings[1]!.start, headings[1]!.start + 6), '## Sub');
	});

	test('a document without headings has none', () => {
		assert.deepEqual(to_markdown_headings(mdz_parse('just text')), []);
	});
});

describe('to_markdown_links', () => {
	test('lists rendered links in order, resolved and checked', () => {
		const source = 'see [x](./x.md), [gone](./gone.md), ./bare.md, and [web](https://example.com)';
		const links = to_markdown_links(mdz_parse(source), {
			file_path: FILE,
			index: create_index(['/w/docs/x.md'])
		});
		assert.deepEqual(
			links.map(({ reference, text, status }) => [reference, text, status]),
			[
				['./x.md', 'x', 'file'],
				['./gone.md', 'gone', 'broken'],
				['./bare.md', './bare.md', 'broken'],
				['https://example.com', 'web', null]
			]
		);
		assert.strictEqual(source.slice(links[1]!.start, links[1]!.start + 6), '[gone]');
	});

	test('without an index nothing is checked; without a file paths are inert', () => {
		const nodes = mdz_parse('[x](./x.md)');
		assert.isNull(to_markdown_links(nodes, { file_path: FILE })[0]!.status);
		assert.deepEqual(to_markdown_links(nodes)[0]!.target, { kind: 'inert' });
	});

	test('root-relative links resolve against the innermost root holding the file', () => {
		const links = to_markdown_links(mdz_parse('[a](/src/a.md)'), {
			file_path: '/w/repo/docs/guide.md',
			index: create_index(['/w/repo/src/a.md'], ['/w/', '/w/repo/'])
		});
		assert.strictEqual(links[0]!.status, 'file');
	});

	test('a table cell past the column count is skipped, as the renderer drops it', () => {
		const source = '| a |\n| - |\n| [in](./in.md) | [out](./out.md) |\n';
		const links = to_markdown_links(mdz_parse(source), { file_path: FILE });
		assert.deepEqual(
			links.map((l) => l.reference),
			['./in.md']
		);
	});
});

describe('to_markdown_link_title', () => {
	const index = create_index(['/w/docs/sub/README.md', '/w/docs/empty/x.txt']);
	const titles = (source: string): Array<string | null> =>
		to_markdown_links(mdz_parse(source), { file_path: FILE, index }).map((link) =>
			to_markdown_link_title(
				link,
				link.status === 'directory' && link.target.kind === 'path'
					? to_directory_readme_path(link.target.path, index)
					: null
			)
		);

	test('says why a link is marked, and what a folder link does', () => {
		assert.deepEqual(
			titles(
				'[a](./gone.md) [b](../../far.md) [c](./node_modules/x) [d](/nope.md) [e](sub/) [f](empty/) [g](https://x.dev)'
			),
			[
				'not found: /w/docs/gone.md',
				'outside the open projects: /far.md',
				'not indexed, skipped by name: /w/docs/node_modules/x',
				'not found from the project root: /w/nope.md',
				"opens the folder's readme: /w/docs/sub/README.md",
				'a folder, which zzz has no view for: /w/docs/empty/',
				null
			]
		);
	});

	test('prints paths under the home `~`-relative', () => {
		const [link] = to_markdown_links(mdz_parse('[a](./gone.md)'), { file_path: FILE, index });
		assert.strictEqual(to_markdown_link_title(link!, null, '/w/'), 'not found: ~/docs/gone.md');
	});
});

describe('to_markdown_link_title for what the index skips', () => {
	test('says why: git, or a repo of its own', () => {
		const index = create_index(
			[],
			['/w/'],
			[],
			[],
			new Map([['/w/', { kind: 'git', paths: new Set(['out/']), nested: new Set(['lib/']) }]])
		);
		const links = to_markdown_links(mdz_parse('[a](./out/x) [b](./lib/y) [c](./.git/z)'), {
			file_path: '/w/a.md',
			index
		});
		assert.deepEqual(
			links.map((link) => to_markdown_link_title(link)),
			[
				'not indexed, ignored by git: /w/out/x',
				'not indexed, in a repo of its own: /w/lib/y',
				'not indexed, skipped by name: /w/.git/z'
			]
		);
	});
});

describe('to_markdown_link_title for an unfocused repo', () => {
	test('says the index does not cover it', () => {
		const index = create_index([], ['/dev/app/'], ['/dev/']);
		const links = to_markdown_links(mdz_parse('[s](../site/x.md)'), {
			file_path: '/dev/app/a.md',
			index
		});
		assert.strictEqual(
			to_markdown_link_title(links[0]!),
			"in a repo that isn't focused, which the file index doesn't cover: /dev/site/x.md"
		);
	});
});
