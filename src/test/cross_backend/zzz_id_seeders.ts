/**
 * zzz's id seeders for `describe_spine_cross_suites`' seeded-foreign runner:
 * a terminal world, and the masked method it can't seed.
 *
 * @module
 */

import type { IdSeeder, IdWorldSeeder } from '@fuzdev/fuz_app/testing/cross_backend/id_seeding.ts';
import { rpc_call } from '@fuzdev/fuz_app/testing/rpc_helpers.ts';

/** A fresh account with a live `cat` terminal it spawned. */
const terminal_world: IdWorldSeeder = async (fixture, context) => {
	const owner = await fixture.create_account();
	const res = await rpc_call({
		app: fixture.fresh_transport(),
		path: context.rpc_path,
		method: 'terminal_create',
		params: { command: 'cat', args: [] },
		headers: owner.create_session_headers()
	});
	if (!res.ok) throw new Error(`id seeding: terminal_create failed: ${JSON.stringify(res)}`);
	const { terminal_id } = res.result as { terminal_id: string };
	return { owner, rows: { terminal_id } };
};

const terminal = (params: Record<string, unknown>): IdSeeder => ({
	world: terminal_world,
	params: (w) => ({ terminal_id: w.rows.terminal_id, ...params })
});

/** zzz's own masked methods, each over a terminal world. */
export const ZZZ_ID_SEEDERS: Readonly<Record<string, IdSeeder>> = {
	terminal_data_send: terminal({ data: 'seeded\n' }),
	terminal_resize: terminal({ cols: 100, rows: 30 }),
	terminal_ack: terminal({ bytes: 1 }),
	terminal_close: terminal({})
};

/** zzz's masked methods with no seeder, each with why. */
export const ZZZ_ID_SEEDING_SKIPS: Readonly<Record<string, string>> = {
	job_cancel:
		'a job is a transcription, which needs ffmpeg, whisper-cli and a model the cross binary does not assume; media.cross.test.ts drives it where they are present'
};
