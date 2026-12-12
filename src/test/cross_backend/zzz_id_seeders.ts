/**
 * zzz's id seeders for `describe_spine_cross_suites`' seeded-foreign runner:
 * a terminal world, and the masked method it can't seed.
 *
 * @module
 */

import {
	id_seed_call,
	type IdSeeder,
	type IdWorldSeeder
} from '@fuzdev/fuz_app/testing/cross_backend/id_seeding.ts';

/** A fresh account with a live `cat` terminal it spawned. */
const terminal_world: IdWorldSeeder = async (fixture, context) => {
	const owner = await fixture.create_account();
	const { terminal_id } = (await id_seed_call(fixture, context, owner, 'terminal_create', {
		command: 'cat',
		args: []
	})) as { terminal_id: string };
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
