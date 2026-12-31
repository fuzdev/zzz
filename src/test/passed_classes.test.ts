import { readdirSync, readFileSync } from 'node:fs';
import { test, assert } from 'vitest';

// the prop types come from `SvelteHTMLElements`, so a caller may pass an array or an object
test('no component writes a passed class into a string, where one that is an object breaks', () => {
	const offenders: Array<string> = [];
	let file_count = 0;
	for (const file of readdirSync('src/lib', { recursive: true, encoding: 'utf8' })) {
		if (!file.endsWith('.svelte')) continue;
		file_count++;
		for (const [match] of readFileSync(`src/lib/${file}`, 'utf8').matchAll(
			/class=(?:"[^"]*?\{[^"]*?|\{`[^`]*?)(?:attrs|rest|props)\??\.class\b/gu
		)) {
			offenders.push(`${file}: ${match}`);
		}
	}
	assert.isAbove(file_count, 0);
	assert.deepEqual(offenders, []);
});
