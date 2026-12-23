/**
 * What a file's diff (`DiskfileCompareView`) compares against, and the length
 * above which it renders less.
 *
 * @module
 */

import { literal, union, type Infer } from '@fuzdev/fuz_schema/schema.ts';
import { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

/**
 * What a file's content is compared against: `'disk'`, the version on disk,
 * or a history entry's id (`DiskfileEditorState.content_history`).
 */
export const DiskfileCompareBase = union([literal('disk'), Uuid]);
export type DiskfileCompareBase = Infer<typeof DiskfileCompareBase>;

/**
 * The text length (UTF-16 code units, either side's) above which a diff
 * omits its unchanged regions instead of folding them into `<details>`:
 * folded, every unchanged line is still rendered, so a file of a few MB with
 * a small change makes tens of MB of HTML; omitted, the HTML grows with the
 * change alone. Above it the lines aren't highlighted either, for less HTML
 * when the whole file is rewritten.
 */
export const DISKFILE_COMPARE_FOLD_MAX_LENGTH = 256 * 1024;
