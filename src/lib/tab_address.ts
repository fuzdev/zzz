/**
 * Helpers for `TabAddress`, what an editor tab shows (`action_specs.ts`).
 *
 * @module
 */

import type { EditorTabAddress, FileTabAddress, TabAddress } from './action_specs.ts';
import type { DiskfilePath } from './diskfile_types.ts';

/** The address of the file at `path`'s tab. */
export const to_file_tab_address = (path: DiskfilePath): FileTabAddress => ({ kind: 'file', path });

/**
 * A string naming `address` — equal for equal addresses, distinct across
 * kinds — for keying maps by address (a group has one tab per key).
 */
export const to_tab_key = (address: TabAddress): string => {
	switch (address.kind) {
		case 'file':
			return 'file:' + address.path;
		case 'chat':
			return 'chat:' + address.id;
		case 'terminal':
			return 'terminal:' + address.id;
		case 'view':
			return address.id === undefined
				? 'view:' + address.view
				: `view:${address.view}:${address.id}`;
	}
};

/** Whether `a` and `b` address the same tab. */
export const tab_address_equals = (a: TabAddress, b: TabAddress): boolean =>
	to_tab_key(a) === to_tab_key(b);

/** The file path `address` shows, `null` for a tab that isn't a file's. */
export const to_tab_address_path = (address: EditorTabAddress): DiskfilePath | null =>
	address.kind === 'file' ? address.path : null;
