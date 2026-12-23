/**
 * What a file is, as far as picking a view for it goes — from its name
 * alone, since the file index says nothing about a file's type.
 *
 * @module
 */

import { TRANSCRIPT_SIDECAR_SUFFIX } from './transcript_types.ts';
import { to_path_extension } from './path_lang.ts';

/**
 * `audio` gets the player, `image` the image, `transcript` (a
 * transcription's sidecar) the segment view, `markdown` the source beside its
 * preview, and `other` the text editor.
 */
export type DiskfileContentKind = 'audio' | 'image' | 'transcript' | 'markdown' | 'other';

/**
 * Extensions viewed as audio. Each is one the backend serves with a media
 * type (twin of `media_content_type` in `zzz_server`'s `file_bytes.rs`), so
 * an `<audio>` element can play it from the byte route. `webm` is here
 * because that's what a recording is; a `.webm` holding video plays as its
 * audio track.
 */
export const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
	'webm',
	'weba',
	'ogg',
	'oga',
	'opus',
	'mp3',
	'wav',
	'flac',
	'm4a',
	'aac'
]);

/**
 * Extensions viewed as images: the raster types the backend serves with a
 * media type (twin of `media_content_type` in `zzz_server`'s
 * `file_bytes.rs`), so an `<img>` can show it from the byte route. Never SVG,
 * which the route won't serve as an image: on zzz's origin it could run
 * script.
 */
export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
	'png',
	'jpg',
	'jpeg',
	'gif',
	'webp',
	'avif',
	'bmp',
	'ico'
]);

export const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set(['md', 'markdown']);

/**
 * The content kind of the file at `path`, by its extension
 * (case-insensitive) or a transcript's name suffix (case-sensitive).
 *
 * @param path - the file's path or name
 */
export const to_diskfile_content_kind = (path: string): DiskfileContentKind => {
	const name = path.slice(path.lastIndexOf('/') + 1);
	if (name.endsWith(TRANSCRIPT_SIDECAR_SUFFIX)) return 'transcript';
	const extension = to_path_extension(name);
	if (extension === null) return 'other';
	if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
	if (IMAGE_EXTENSIONS.has(extension)) return 'image';
	if (MARKDOWN_EXTENSIONS.has(extension)) return 'markdown';
	return 'other';
};
