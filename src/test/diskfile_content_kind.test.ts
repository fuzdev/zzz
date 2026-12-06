import { test, describe, assert } from 'vitest';

import {
	AUDIO_EXTENSIONS,
	IMAGE_EXTENSIONS,
	MARKDOWN_EXTENSIONS,
	to_diskfile_content_kind
} from '#lib/diskfile_content_kind.ts';
import { lang_for_path } from '#lib/path_lang.ts';
import { RECORDING_FORMATS } from '#lib/recording_helpers.ts';

describe('to_diskfile_content_kind', () => {
	test('reads audio from the extension, whatever its case', () => {
		for (const path of ['/w/a.webm', '/w/a.OGG', '/w/a.b.mp3', 'clip.wav', '/w/.hidden.flac']) {
			assert.strictEqual(to_diskfile_content_kind(path), 'audio', path);
		}
	});

	test('reads a raster image from the extension, whatever its case', () => {
		for (const path of ['/w/a.png', '/w/a.JPG', '/w/a.b.jpeg', 'icon.ico', '/w/.hidden.webp']) {
			assert.strictEqual(to_diskfile_content_kind(path), 'image', path);
		}
	});

	test("the image extensions are the byte route's raster types, `media_content_type` in file_bytes.rs", () => {
		assert.sameMembers(Array.from(IMAGE_EXTENSIONS), [
			'png',
			'jpg',
			'jpeg',
			'gif',
			'webp',
			'avif',
			'bmp',
			'ico'
		]);
	});

	test('no image extension is one the byte route refuses to serve as an image', () => {
		// SVG runs script on zzz's origin, so the route never serves it inline (`file_bytes.rs`)
		assert.isFalse(IMAGE_EXTENSIONS.has('svg'));
		assert.strictEqual(to_diskfile_content_kind('/w/a.svg'), 'other');
	});

	test('reads markdown from the extension, whatever its case', () => {
		for (const path of ['/w/README.md', '/w/a.MD', '/w/a.b.markdown', 'notes.Markdown', '/w/.md']) {
			assert.strictEqual(to_diskfile_content_kind(path), 'markdown', path);
		}
	});

	test('every markdown extension is highlighted as markdown', () => {
		for (const extension of MARKDOWN_EXTENSIONS) {
			assert.strictEqual(lang_for_path(`a.${extension}`), 'md', extension);
		}
	});

	test('everything else is other', () => {
		for (const path of [
			'/w/a.txt',
			'/w/a.mdx',
			'/w/md',
			'/w/a.md/readme',
			'/w/a.json',
			'/w/a.mp4',
			'/w/webm',
			'/w/a.webm/readme',
			'/w/a.',
			'/w.ogg/a',
			''
		]) {
			assert.strictEqual(to_diskfile_content_kind(path), 'other', path);
		}
	});

	test('a transcript sidecar is a transcript, whatever it sits beside', () => {
		for (const path of ['/w/a.webm.base.en.transcript.json', 'x.transcript.json']) {
			assert.strictEqual(to_diskfile_content_kind(path), 'transcript', path);
		}
		assert.strictEqual(to_diskfile_content_kind('/w/a.transcript.json.webm'), 'audio');
	});

	test('every format the recorder writes is viewed as audio', () => {
		for (const format of RECORDING_FORMATS) {
			assert.ok(AUDIO_EXTENSIONS.has(format.extension), format.extension);
		}
	});
});
