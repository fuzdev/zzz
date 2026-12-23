import {
	array,
	parse,
	with_default_fn,
	type Infer,
	type InferInput
} from '@fuzdev/fuz_schema/schema.ts';
import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { Cell, type CellOptions } from './cell.svelte.ts';
import { Terminal, TerminalJson, type TerminalJsonInput } from './terminal.svelte.ts';
import { create_collection_decoder } from './cell_helpers.ts';
import { IndexedCollection } from './indexed_collection.svelte.ts';
import { cell_json_schema } from './cell_types.ts';
import { TerminalOutputBuffer } from './terminal_helpers.ts';
import { to_project_terminal_cwd } from './repo_status_poll.svelte.ts';
import { TerminalDisplay, type TerminalInfo } from './action_specs.ts';
import type { DiskfileDirectoryPath } from './diskfile_types.ts';
import { to_home_path } from './diskfile_helpers.ts';

export const TerminalsJson = cell_json_schema(
	{
		items: with_default_fn(array(TerminalJson), () => [])
	},
	'Terminals'
);
export type TerminalsJson = Infer<typeof TerminalsJson>;
export type TerminalsJsonInput = InferInput<typeof TerminalsJson>;

export interface TerminalsOptions extends CellOptions<typeof TerminalsJson> {}

/** What a new terminal is made from: its command, where it starts, and its preset. */
export type TerminalCreateJson = Pick<
	TerminalJsonInput,
	'name' | 'command' | 'args' | 'cwd' | 'preset_id'
>;

/** Max terminal ids whose early output is held while a spawn is in flight. */
const UNCLAIMED_MAX = 16;

/**
 * Max characters of early output held per unknown terminal id — enough for a
 * shell's first prompt, small enough that other clients' output stays cheap.
 */
const UNCLAIMED_OUTPUT_MAX_LENGTH = 64 * 1024;

/** Max terminal ids remembered as gone, so a snapshot listing one is never adopted back. */
const GONE_MAX = 256;

/** Max earlier `terminal_id`s remembered for the terminals restarted from them (`find_by_past_terminal_id`). */
const PAST_MAX = 64;

/** Output and exit that arrived for a terminal id before its `terminal_create` resolved. */
interface UnclaimedTerminal {
	output: TerminalOutputBuffer;
	/** The `sent_bytes` of the newest output held. */
	sent_bytes: number;
	exited: boolean;
	exit_code: number | null;
}

/**
 * Every terminal, in the order they were added — app-level, so they outlive
 * the views that render them. A terminal has one view: the panel's, or an
 * editor tab's (`EditorArea.terminal_ids`). The panel lists some of its own
 * (`listed`) and shows one of those (`active`).
 *
 * A terminal with a command line spawns `sh` and types the line into it, so
 * the session stays alive for follow-up input. One with none spawns the
 * user's own shell.
 *
 * Each `session_load` snapshot reconciles them (`reconcile`): a terminal the
 * backend no longer has becomes `lost`, and one it lists that none here has —
 * a reload's, another window's — is adopted, so no process runs unseen.
 */
export class Terminals extends Cell<typeof TerminalsJson> {
	readonly items: IndexedCollection<Terminal> = new IndexedCollection({
		dispose_item: (terminal) => terminal.dispose()
	});

	/**
	 * The terminals whose view is the panel's, in `items`' order — every one
	 * no open workspace shows in an editor tab (`EditorArea.terminal_ids`).
	 */
	readonly in_panel: Array<Terminal> = $derived.by(() => {
		const in_editor = this.app.editor.terminal_ids;
		return this.items.values.filter((terminal) => !in_editor.has(terminal.id));
	});

	/**
	 * The terminals the panel lists, in `items`' order: of those in it
	 * (`in_panel`), the ones whose cwd the active project's root holds —
	 * nested open projects' included — and those no open project holds
	 * (`is_terminal_listed`).
	 */
	readonly listed: Array<Terminal> = $derived.by(() => {
		const roots = this.app.projects.items.values.map((project) => project.root);
		const active_root = this.app.projects.active?.root ?? null;
		return this.in_panel.filter((terminal) => is_terminal_listed(terminal.cwd, active_root, roots));
	});

	/**
	 * The panel's shown terminal: the window's workspace's pick
	 * (`Workspace.active_terminal_id`) while it's listed, else the first listed.
	 */
	readonly active: Terminal | undefined = $derived.by(() => {
		const id = this.app.workspace.active_terminal_id;
		return (id && this.listed.find((terminal) => terminal.id === id)) || this.listed[0];
	});

	/**
	 * Bumped to ask the panel to focus its shown terminal's view
	 * (`request_focus`) — focus is the DOM's, so the panel answers it.
	 * Transient, not serialized.
	 */
	focus_requests: number = $state.raw(0);

	/** Terminals by their current backend `terminal_id`, for routing notifications. */
	readonly #by_terminal_id: Map<Uuid, Terminal> = new Map();

	/** Count of `terminal_create` calls in flight. */
	#creating = 0;

	/**
	 * Output and exits for unknown terminal ids, held only while a spawn is in
	 * flight — the backend can send a new shell's first output before the
	 * `terminal_create` response arrives. Notifications reach every socket of
	 * the creating account, so another tab's terminals show up here too.
	 */
	readonly #unclaimed: Map<Uuid, UnclaimedTerminal> = new Map();

	/**
	 * Backend ids known gone here: let go by this client (removed,
	 * restarted, or abandoned mid-spawn), or ended while no terminal here
	 * held them — a snapshot read before may still list them, and they're
	 * never adopted back. Bounded (`GONE_MAX`), oldest forgotten first.
	 */
	readonly #gone: Set<Uuid> = new Set();

	/**
	 * The terminals restarted here, by the `terminal_id`s they had before —
	 * what a URL written before a restart still names. Bounded
	 * (`PAST_MAX`), oldest forgotten first.
	 */
	readonly #past: Map<Uuid, Terminal> = new Map();

	/** The latest snapshot's terminals, held for adoption while a spawn is in flight. */
	#adoption_pending: ReadonlyArray<TerminalInfo> | null = null;

	constructor(options: TerminalsOptions) {
		super(TerminalsJson, options);

		this.decoders = {
			items: create_collection_decoder(
				() => this.clear(),
				(json) => this.add(json)
			)
		};

		this.init();
	}

	/** Looks up a terminal by its backend `terminal_id`. */
	get_by_terminal_id(terminal_id: Uuid): Terminal | undefined {
		return this.#by_terminal_id.get(terminal_id);
	}

	/**
	 * Looks up a terminal still here by a `terminal_id` it had before a
	 * restart — see `#past`. Never for routing: the old process's output
	 * isn't its.
	 */
	find_by_past_terminal_id(terminal_id: Uuid): Terminal | undefined {
		const terminal = this.#past.get(terminal_id);
		return terminal && this.items.by_id.get(terminal.id) === terminal ? terminal : undefined;
	}

	/**
	 * The `terminal_id` a terminal restarting here had last (`#past`) — what
	 * a snapshot taken while its new process starts keeps for it, so its tab
	 * isn't left out (it reads as ended after a reload). `undefined` for one
	 * with no earlier id, or whose last was forgotten (`PAST_MAX`).
	 */
	find_past_terminal_id(terminal: Terminal): Uuid | undefined {
		let found: Uuid | undefined;
		for (const [terminal_id, past] of this.#past) if (past === terminal) found = terminal_id;
		return found;
	}

	/** Adds a terminal cell without spawning a process. See `create` to spawn one. */
	add(json?: TerminalJsonInput): Terminal {
		const terminal = new Terminal({ app: this.app, json });
		this.items.add(terminal);
		if (terminal.terminal_id) this.#by_terminal_id.set(terminal.terminal_id, terminal);
		return terminal;
	}

	/**
	 * Adds a terminal and spawns its process. A spawn failure is recorded on the
	 * terminal (`status: 'failed'` + `error_message`), so this doesn't reject.
	 */
	async create(json: TerminalCreateJson): Promise<Terminal> {
		const { terminal, spawned } = this.#start(json);
		await spawned;
		return terminal;
	}

	/**
	 * Adds a terminal, spawning its process without waiting on it, and shows
	 * it (`show`). The `terminal_open` intent's implementation — UI calls
	 * `app.intents.terminal_open`, not this.
	 *
	 * @param json - with no `cwd`, the active project's (`default_cwd`)
	 */
	open(json: TerminalCreateJson = {}): Terminal {
		const { terminal } = this.#start({ ...json, cwd: json.cwd ?? this.default_cwd() });
		this.show(terminal);
		return terminal;
	}

	/**
	 * Runs a preset as the terminal named for it — one per project,
	 * the project its `cwd` (else `default_cwd`) is in: shows its terminal
	 * if it's running or starting, restarts it if it ended, else opens one.
	 * The `terminal_preset_run` intent's implementation — UI calls
	 * `app.intents.terminal_preset_run`, not this.
	 *
	 * @returns the preset's terminal, or `undefined` for an unknown preset
	 */
	run_preset(preset_id: Uuid): Terminal | undefined {
		const preset = this.app.terminal_presets.items.get(preset_id);
		if (!preset) return undefined;
		// one per preset in each project — the project its terminal starts in, shown first
		const cwd = preset.cwd ?? this.default_cwd();
		this.#activate_project_of(cwd);
		// by innermost root, so another project's, or one of no project's, is never taken for it
		const roots = this.app.projects.items.values.map((project) => project.root);
		const project_root = to_terminal_project_root(cwd, roots);
		const ran = this.items.values.filter(
			(terminal) =>
				terminal.preset_id === preset_id &&
				to_terminal_project_root(terminal.cwd, roots) === project_root
		);
		// one closing is on its way out (a remove, a restart), so it's not the one to show
		const live = ran.find(
			(terminal) =>
				!terminal.closing && (terminal.status === 'running' || terminal.status === 'starting')
		);
		if (live) {
			this.show(live);
			return live;
		}
		const ended = ran.find((terminal) => !terminal.closing);
		if (ended) {
			void this.restart(ended);
			this.show(ended);
			return ended;
		}
		return this.open({
			name: preset.name,
			command: preset.command,
			args: preset.args,
			cwd,
			preset_id: preset.id
		});
	}

	/**
	 * Shows `terminal` and asks for its view to be focused, switching project
	 * first when the active one's workspace or panel doesn't have it:
	 *
	 * - in an editor tab (`EditorArea.terminal_ids`), by selecting the tab
	 * - else in the panel, by opening it with `terminal` as its shown one
	 */
	show(terminal: Terminal): void {
		const tab = this.app.editor.terminal_ids.has(terminal.id)
			? this.app.editor.find_terminal_tab(terminal.id)
			: undefined;
		if (tab) {
			const { editor, projects } = this.app;
			const workspace = editor.to_workspace(tab.group);
			if (workspace && workspace !== this.app.workspace && workspace.root !== null) {
				projects.activate_root(workspace.root, { navigation: true });
			}
			tab.group.select_tab(tab.id);
			editor.to_workspace(tab.group)?.focus_group(tab.group);
			// the tab's location, a new entry, as `tab_select`'s
			this.app.mark_location_push();
			this.app.ui.request_element_focus(tab.id);
			return;
		}
		this.#activate_project_of(terminal.cwd);
		const { workspace } = this.app;
		workspace.active_terminal_id = terminal.id;
		workspace.toggle_panel(true);
		this.request_focus();
	}

	/**
	 * Makes the project holding `cwd` the active one when the active
	 * project's panel wouldn't list a terminal there — its innermost open
	 * root (`to_terminal_project_root`).
	 */
	#activate_project_of(cwd: string | undefined): void {
		const { projects } = this.app;
		const roots = projects.items.values.map((project) => project.root);
		if (is_terminal_listed(cwd, projects.active?.root ?? null, roots)) return;
		const root = to_terminal_project_root(cwd, roots);
		if (root) projects.activate_root(root, { navigation: true });
	}

	/** Asks the panel to focus its shown terminal's view (`focus_requests`). */
	request_focus(): void {
		this.focus_requests++;
	}

	/**
	 * Where a terminal starts when nothing says: the active project's
	 * focused repo, else its root (`to_project_terminal_cwd`); `undefined`
	 * without one, the daemon's own folder.
	 */
	default_cwd(): string | undefined {
		const project = this.app.projects.active;
		return project && to_project_terminal_cwd(project);
	}

	/**
	 * Closes the terminal's process if it's running, then spawns a fresh one
	 * with a new `terminal_id` and cleared output. Does nothing while the
	 * terminal is starting. Spawns nothing if the close fails (the error is on
	 * the terminal) or another close is in flight, to avoid orphaning a live
	 * process. A spawn failure is recorded as in `create`.
	 */
	async restart(terminal: Terminal): Promise<void> {
		if (terminal.status === 'running') await terminal.close();
		if (terminal.status === 'running' || terminal.status === 'starting') return;
		if (!this.items.has(terminal.id)) return;
		if (terminal.terminal_id) this.#remember_past(terminal.terminal_id, terminal);
		this.#unindex(terminal);
		terminal.reset();
		this.#queue_command_line(terminal);
		await this.#spawn(terminal);
	}

	/**
	 * Closes the terminal's process if it's running, then removes and disposes
	 * the terminal, its editor tab closing (`EditorArea.remove_address`).
	 * Keeps it if the close fails, so the process stays reachable, or if another
	 * close is in flight, even once that one succeeds. A terminal removed while
	 * starting has its process closed once spawned.
	 */
	async remove(terminal: Terminal): Promise<void> {
		if (terminal.status === 'running') {
			await terminal.close();
			if (terminal.status === 'running') return;
		}
		this.#unindex(terminal);
		if (this.active === terminal) {
			// the panel shows the next one, else the one before
			const { listed } = this;
			const index = listed.indexOf(terminal);
			this.app.workspace.active_terminal_id = (listed[index + 1] ?? listed[index - 1])?.id ?? null;
		}
		this.app.editor.remove_address({ kind: 'terminal', id: terminal.id });
		this.items.remove(terminal.id);
	}

	/** Removes and disposes every terminal without closing their processes. */
	clear(): void {
		this.items.clear();
		this.#by_terminal_id.clear();
	}

	/**
	 * Routes a `terminal_data` notification to its terminal, buffering it
	 * whether or not a view is mounted.
	 */
	receive_output(terminal_id: Uuid, data: string, sent_bytes: number): void {
		const terminal = this.#by_terminal_id.get(terminal_id);
		if (terminal) {
			terminal.receive_output(data, sent_bytes);
			return;
		}
		// otherwise another client's terminal, one closed or restarted here, or
		// (only while spawning) the output of a spawn whose response hasn't arrived
		// — never acked from here: an ack makes this connection one the backend
		// paces the terminal against, and dropping output isn't keeping up with it
		const unclaimed = this.#get_unclaimed(terminal_id);
		if (unclaimed) {
			unclaimed.output.push(data);
			if (sent_bytes > unclaimed.sent_bytes) unclaimed.sent_bytes = sent_bytes;
		}
	}

	/**
	 * Routes a `terminal_exited` notification to its terminal, recording the exit
	 * whether or not a view is mounted.
	 */
	receive_exited(terminal_id: Uuid, exit_code: number | null): void {
		const terminal = this.#by_terminal_id.get(terminal_id);
		if (terminal) {
			terminal.receive_exited(exit_code);
			return;
		}
		const unclaimed = this.#get_unclaimed(terminal_id);
		if (unclaimed) {
			unclaimed.exited = true;
			unclaimed.exit_code = exit_code;
		} else {
			// a snapshot already in flight may list it — it's not to be adopted
			this.#mark_gone(terminal_id);
		}
	}

	/** The backend ids of the running terminals. */
	running_terminal_ids(): Set<Uuid> {
		const ids: Set<Uuid> = new Set();
		for (const terminal of this.items.values) {
			if (terminal.status === 'running' && terminal.terminal_id) ids.add(terminal.terminal_id);
		}
		return ids;
	}

	/**
	 * Has each terminal announce its position to a new socket connection
	 * with the first chunk on it (see `Terminal.receive_socket_connect`) —
	 * called on every socket connect. Only this tab's terminals: the others' output is never
	 * acked from here.
	 */
	receive_socket_connect(): void {
		for (const terminal of this.items.values) terminal.receive_socket_connect();
	}

	/**
	 * Marks every running terminal as possibly missing output (see
	 * `Terminal.output_gap`) — called when the socket reconnects.
	 */
	mark_output_gap(): void {
		for (const terminal of this.items.values) terminal.mark_output_gap();
	}

	/**
	 * Reconciles with the backend's live terminals from a session snapshot: a
	 * running terminal it doesn't list is marked `lost`, since its
	 * `terminal_exited` (if any) was missed; one it lists that no terminal
	 * here has is adopted (`Terminal.adopt`), in the snapshot's order after
	 * the ones held, unless its process is known gone here (`#gone`). While a
	 * spawn is in flight, adoption waits for it to settle — the snapshot may
	 * list the spawning terminal before its `terminal_create` reply names it —
	 * and then takes the latest snapshot's.
	 *
	 * @param live - the snapshot's `terminals`
	 * @param known_terminal_ids - the ids running when the snapshot was
	 *   requested; only these are judged, since a terminal started after the
	 *   request may postdate the snapshot
	 * @param reason - the lost terminals' `error_message`
	 */
	reconcile(
		live: ReadonlyArray<TerminalInfo>,
		known_terminal_ids: ReadonlySet<Uuid>,
		reason: string
	): void {
		const live_terminal_ids: Set<Uuid> = new Set(live.map((info) => info.terminal_id));
		for (const terminal of this.items.values) {
			const { terminal_id } = terminal;
			if (
				terminal.status === 'running' &&
				terminal_id &&
				known_terminal_ids.has(terminal_id) &&
				!live_terminal_ids.has(terminal_id)
			) {
				terminal.mark_lost(reason);
			}
		}
		if (this.#creating > 0) {
			this.#adoption_pending = live;
		} else {
			this.#adopt(live);
		}
	}

	override dispose(): void {
		this.clear();
		this.#unclaimed.clear();
		this.#gone.clear();
		this.#past.clear();
		this.#adoption_pending = null;
		super.dispose();
	}

	/** Adds a terminal and starts spawning its process — `spawned` settles once the spawn did. */
	#start(json: TerminalCreateJson): { terminal: Terminal; spawned: Promise<void> } {
		const terminal = this.add({ ...json, status: 'starting' });
		this.#queue_command_line(terminal);
		return { terminal, spawned: this.#spawn(terminal) };
	}

	async #spawn(terminal: Terminal): Promise<void> {
		this.#creating++;
		try {
			const display = to_terminal_display(terminal);
			// a bare shell is the user's own; a command line is typed into a POSIX `sh`
			const result = await this.app.api.terminal_create({
				...(terminal.display_command ? { command: 'sh' } : {}),
				args: [],
				...(terminal.cwd === undefined ? {} : { cwd: terminal.cwd }),
				...(display ? { display } : {})
			});
			if (!result.ok) {
				const what = terminal.display_command
					? `run "${terminal.display_command}"`
					: `start a shell in ${terminal.cwd === undefined ? 'the daemon’s folder' : to_home_path(terminal.cwd, this.app.home_dir)}`;
				terminal.fail(`failed to ${what}: ${result.error.message}`);
				return;
			}
			const { terminal_id } = result.value;
			const unclaimed = this.#unclaimed.get(terminal_id);
			this.#unclaimed.delete(terminal_id);

			// removed while starting — don't leave the process running unreachable
			if (!this.items.has(terminal.id)) {
				this.#mark_gone(terminal_id);
				if (!unclaimed?.exited)
					void this.app.api.terminal_close({ terminal_id, signal: 'SIGTERM' });
				return;
			}

			this.#by_terminal_id.set(terminal_id, terminal);
			if (unclaimed) {
				terminal.receive_output(unclaimed.output.text, unclaimed.sent_bytes);
				if (unclaimed.output.dropped) terminal.output.mark_dropped();
			}
			// an exit that beat the reply means the queued input has nowhere to go
			terminal.start(terminal_id, unclaimed?.exited ? { exit_code: unclaimed.exit_code } : null);
		} finally {
			this.#creating--;
			if (this.#creating === 0) {
				// the waiting adoption takes what arrived for its terminals meanwhile
				const pending = this.#adoption_pending;
				this.#adoption_pending = null;
				if (pending) this.#adopt(pending);
				for (const [terminal_id, unclaimed] of this.#unclaimed) {
					if (unclaimed.exited) this.#mark_gone(terminal_id);
				}
				this.#unclaimed.clear();
			}
		}
	}

	/**
	 * Queues the terminal's command line while it's starting, so it's typed into
	 * the shell ahead of any input sent before the process starts.
	 */
	#queue_command_line(terminal: Terminal): void {
		const line = terminal.display_command;
		if (line) terminal.send_input(line + '\n');
	}

	#get_unclaimed(terminal_id: Uuid): UnclaimedTerminal | undefined {
		if (this.#creating === 0) return undefined;
		let unclaimed = this.#unclaimed.get(terminal_id);
		if (!unclaimed) {
			if (this.#unclaimed.size >= UNCLAIMED_MAX) {
				const oldest = this.#unclaimed.keys().next().value;
				if (oldest !== undefined) this.#unclaimed.delete(oldest);
			}
			unclaimed = {
				output: new TerminalOutputBuffer(UNCLAIMED_OUTPUT_MAX_LENGTH),
				sent_bytes: 0,
				exited: false,
				exit_code: null
			};
			this.#unclaimed.set(terminal_id, unclaimed);
		}
		return unclaimed;
	}

	#unindex(terminal: Terminal): void {
		if (terminal.terminal_id && this.#by_terminal_id.get(terminal.terminal_id) === terminal) {
			this.#by_terminal_id.delete(terminal.terminal_id);
			this.#mark_gone(terminal.terminal_id);
		}
	}

	#remember_past(terminal_id: Uuid, terminal: Terminal): void {
		this.#past.delete(terminal_id);
		this.#past.set(terminal_id, terminal);
		if (this.#past.size > PAST_MAX) {
			const oldest = this.#past.keys().next().value;
			if (oldest !== undefined) this.#past.delete(oldest);
		}
	}

	/** Remembers `terminal_id` as gone (`#gone`). */
	#mark_gone(terminal_id: Uuid): void {
		this.#gone.delete(terminal_id);
		this.#gone.add(terminal_id);
		if (this.#gone.size > GONE_MAX) {
			const oldest = this.#gone.values().next().value;
			if (oldest !== undefined) this.#gone.delete(oldest);
		}
	}

	/**
	 * Adopts each of `live` that no terminal here has and isn't known gone,
	 * with what arrived for it while a spawn was in flight (`#unclaimed`):
	 * its output, and its exit.
	 */
	#adopt(live: ReadonlyArray<TerminalInfo>): void {
		for (const { terminal_id, cwd, display } of live) {
			if (this.#by_terminal_id.has(terminal_id) || this.#gone.has(terminal_id)) continue;
			const unclaimed = this.#unclaimed.get(terminal_id);
			this.#unclaimed.delete(terminal_id);
			const terminal = this.add({
				name: display?.name ?? '',
				command: display?.command ?? '',
				args: display?.args ?? [],
				cwd,
				preset_id: display?.preset_id ?? null,
				status: 'starting'
			});
			this.#by_terminal_id.set(terminal_id, terminal);
			terminal.adopt(terminal_id, unclaimed?.exited ? { exit_code: unclaimed.exit_code } : null);
			// after the adopt, so its first chunk says where this connection's output starts
			if (unclaimed?.output.text) {
				terminal.receive_output(unclaimed.output.text, unclaimed.sent_bytes);
			}
		}
	}
}

/**
 * What `terminal_create` keeps of a terminal to list it later
 * (`TerminalDisplay`): its name, command line, and preset. `undefined` for a
 * terminal with none of them, and for one past the daemon's bounds, so a long
 * command line still runs, coming back after a reload as a bare shell.
 */
export const to_terminal_display = (
	terminal: Pick<Terminal, 'name' | 'command' | 'args' | 'preset_id'>
): TerminalDisplay | undefined => {
	const { name, command, args, preset_id } = terminal;
	if (!name && !command && !args.length && !preset_id) return undefined;
	const parsed = parse(TerminalDisplay, {
		name,
		command,
		args,
		...(preset_id ? { preset_id } : {})
	});
	return parsed.ok ? parsed.value : undefined;
};

/** A terminal's cwd as a directory path, with its trailing `/`. */
const to_terminal_dir = (cwd: string): string => (cwd.endsWith('/') ? cwd : cwd + '/');

/**
 * Whether the panel of the project at `active_root` lists a terminal
 * started in `cwd`: the root holds it (a nested open project's root may
 * hold it too — it's listed in both), or no open root does (no `cwd`, the
 * daemon's folder, included).
 *
 * @param cwd - a directory, with or without its trailing `/`
 * @param active_root - the active project's root, `null` for none
 * @param roots - the open projects' roots, each with a trailing `/`
 */
export const is_terminal_listed = (
	cwd: string | undefined,
	active_root: DiskfileDirectoryPath | null,
	roots: ReadonlyArray<DiskfileDirectoryPath>
): boolean => {
	if (cwd === undefined) return true;
	const dir = to_terminal_dir(cwd);
	if (active_root !== null && dir.startsWith(active_root)) return true;
	return !roots.some((root) => dir.startsWith(root));
};

/**
 * The root of the innermost open project holding `cwd` — the project to
 * switch to for a terminal the active one doesn't list — or `null` for none: no `cwd` (the daemon's folder), or one
 * outside every root.
 *
 * @param cwd - a directory, with or without its trailing `/`
 * @param roots - the open projects' roots, each with a trailing `/`
 */
export const to_terminal_project_root = (
	cwd: string | undefined,
	roots: ReadonlyArray<DiskfileDirectoryPath>
): DiskfileDirectoryPath | null => {
	if (cwd === undefined) return null;
	const dir = to_terminal_dir(cwd);
	let found: DiskfileDirectoryPath | null = null;
	for (const root of roots) {
		if (dir.startsWith(root) && (!found || root.length > found.length)) found = root;
	}
	return found;
};
