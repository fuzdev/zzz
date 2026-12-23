import { JSONRPC_ERROR_CODES, ThrownJsonrpcError } from '@fuzdev/fuz_app/http/jsonrpc_errors.ts';
import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';

import type { Frontend } from './frontend.svelte.ts';
import { EDITOR_GROUP_ID_ATTRIBUTE, type EditorGroup } from './editor_group.svelte.ts';
import type { TabAddress } from './action_specs.ts';
import type { FrontendActionHandlers } from './frontend_action_types.ts';
import { Turn } from './turn.svelte.ts';
import { to_completion_response_text } from './response_helpers.ts';
import { ERROR_DISK_CHANGED } from './diskfile_helpers.ts';
import { ERROR_PROJECT_NOT_OPEN, ERROR_REPO_NOT_FOCUSED } from './project_helpers.ts';
import { is_editor_view, is_workbench_route, to_view_tab_id_error } from './views.ts';
import { to_app_location_path, to_location_href, to_view_href } from './location.ts';
import { is_focus_in_terminal_panel } from './terminal_panel.ts';
import { save_from_view, to_conflict_focus_key } from './diskfile_save.ts';

/**
 * The editor group a tab intent's `group` names, the active one when
 * omitted — a group that isn't there refuses the intent (`not_found`).
 */
const to_input_group = (frontend: Frontend, id: Uuid | undefined): EditorGroup => {
	const group = frontend.editor.to_group(id);
	if (!group) throw new ThrownJsonrpcError(JSONRPC_ERROR_CODES.not_found, 'no such editor group');
	return group;
};

/**
 * Opens `tab` in `group` — selecting it where it's open, a preview unless
 * `permanent` — or refuses a view tab whose `id` doesn't fit its view. What
 * `tab_open` and `view_show` both do.
 */
const open_tab = (
	frontend: Frontend,
	tab: TabAddress,
	group: EditorGroup,
	options: { permanent?: boolean; fragment?: string } = {}
): void => {
	if (tab.kind === 'file') {
		frontend.diskfiles.open_in_tab(tab.path, {
			permanent: options.permanent,
			fragment: options.fragment,
			group
		});
		return;
	}
	// a terminal's tab is its one view: always permanent, moved from wherever it shows
	if (tab.kind === 'terminal') {
		frontend.editor.open_terminal(tab, group);
		return;
	}
	if (tab.kind === 'view') {
		const error = to_view_tab_id_error(tab);
		if (error !== null) throw new ThrownJsonrpcError(JSONRPC_ERROR_CODES.invalid_params, error);
	}
	if (options.permanent) group.open(tab);
	else group.preview(tab);
};

/**
 * On a page outside the workbench (about, tabs, a page not found) the
 * editor area isn't shown, so a tab opened there would be out of sight: goes
 * to the focused tab's location, which `LocationSync` leaves for the page
 * shown. Nothing on a workbench route.
 */
const show_editor_area = (frontend: Frontend): void => {
	if (is_workbench_route(page.route.id)) return;
	const address = frontend.editor.active_group.selected_tab?.address ?? null;
	const root = frontend.projects.active?.root ?? null;
	const path = to_app_location_path(frontend, address);
	// the project param carried, so `LocationSync` has nothing to put back
	void goto(to_location_href(path, root, frontend.home_dir));
};

/**
 * Hands the focus to `group`'s selected tab's editor, as VS Code's group
 * focus does — unless the focus is in the group already (a click there made
 * it active), which it leaves where it is.
 */
const focus_group_tab = (frontend: Frontend, group: EditorGroup): void => {
	const tab = group.selected_tab;
	if (!tab) return;
	const active = typeof document === 'undefined' ? null : document.activeElement;
	if (active?.closest(`[${EDITOR_GROUP_ID_ATTRIBUTE}="${group.id}"]`)) return;
	frontend.ui.request_element_focus(tab.id);
};

export const create_frontend_action_handlers = (frontend: Frontend): FrontendActionHandlers => ({
	ping: {
		send_request: ({ data: { request } }) => {
			frontend.capabilities.handle_ping_sent(request.id);
		},
		receive_response: ({ data: { output } }) => {
			frontend.capabilities.handle_ping_received(output.ping_id);
		},
		receive_error: ({ data: { error, request } }) => {
			console.error('[frontend_action_handlers] ping failed:', error);
			frontend.capabilities.handle_ping_error(request.id, error.message);
		}
	},

	session_load: {
		// `Frontend.load_session` applies the snapshot and retries failures
		receive_response: ({ data: { output } }) => {
			// counts only — the full snapshot (every indexed file) would be
			// retained by devtools on every load
			const { files, projects, terminals } = output.data;
			console.log('[frontend_action_handlers] session loaded:', {
				files: files.length,
				projects: projects.length,
				terminals: terminals.length
			});
		},
		receive_error: ({ data: { error } }) => {
			console.error('[frontend_action_handlers] session load failed:', error);
		}
	},

	completion_create: {
		receive_response: ({ data: { input, output } }) => {
			// TODO hacky
			const progress_token = input._meta?.progressToken;
			if (progress_token) {
				const turn = frontend.cell_registry.all.get(progress_token);
				if (turn) {
					if (turn instanceof Turn) {
						// TODO hacky, shouldnt need to do this
						// Get the final response text
						const response_text = to_completion_response_text(output.completion_response) || '';

						// Update the assistant turn's text part with the final response content and metadata
						if (!turn.set_completion_text(response_text)) {
							console.error(
								'[frontend_action_handlers] completion turn has no assistant text part:',
								progress_token
							);
						}
						turn.response = output.completion_response;
					} else {
						console.error(
							'[frontend_action_handlers] unknown cell type for completion progress_token:',
							progress_token
						);
					}
					return;
				}

				console.error(
					'[frontend_action_handlers] no assistant turn found for completion progress_token:',
					progress_token
				);
			}
		},
		receive_error: ({ data: { input, error } }) => {
			const cancelled = error.code === JSONRPC_ERROR_CODES.request_cancelled;
			// User-initiated cancels are expected and not a failure — log quietly
			// and keep whatever content the stream already delivered (no error banner).
			if (cancelled) {
				console.log('[frontend_action_handlers] completion cancelled');
			} else {
				console.error('[frontend_action_handlers] completion failed:', error);
			}
			const progress_token = input._meta?.progressToken;
			if (progress_token) {
				const turn = frontend.cell_registry.all.get(progress_token);
				if (turn instanceof Turn && !turn.settled) {
					// keep any streamed content — the error renders separately,
					// and errored turns are excluded from later completion history
					if (cancelled) {
						turn.cancelled = true;
					} else {
						turn.error_message = error.message;
					}
				}
			}
		}
	},

	diskfile_update: {
		receive_error: ({ data: { input, error } }) => {
			// a save based on content the file no longer holds — routine, and the
			// editor follows it (`DiskfileEditorState.save_changes`)
			const { reason } = (error.data ?? {}) as { reason?: unknown };
			if (reason === ERROR_DISK_CHANGED) {
				console.debug('[frontend_action_handlers] update file refused, disk changed:', input.path);
				return;
			}
			console.error('[frontend_action_handlers] update file failed:', input.path, error);
		}
	},

	diskfile_create: {
		receive_error: ({ data: { input, error } }) => {
			console.error('[frontend_action_handlers] create file failed:', input.path, error);
		}
	},

	diskfile_delete: {
		receive_error: ({ data: { input, error } }) => {
			console.error('[frontend_action_handlers] delete file failed:', input.path, error);
		}
	},

	directory_create: {
		receive_error: ({ data: { input, error } }) => {
			console.error('[frontend_action_handlers] create directory failed:', input.path, error);
		}
	},

	media_finalize: {
		receive_error: ({ data: { input, error } }) => {
			console.error('[frontend_action_handlers] finalize media failed:', input.path, error);
		}
	},

	transcription_create: {
		receive_error: ({ data: { input, error } }) => {
			console.error('[frontend_action_handlers] transcribe failed:', input.path, error);
		}
	},

	transcription_progress: {
		receive: ({ data: { input } }) => {
			frontend.jobs.receive_transcription_progress(input.job_id, input.segments);
		}
	},

	job_cancel: {
		receive_error: ({ data: { input, error } }) => {
			console.error('[frontend_action_handlers] cancel job failed:', input.job_id, error);
		}
	},

	job_changed: {
		receive: ({ data: { input } }) => {
			frontend.jobs.receive_changed(input.job);
		}
	},

	filer_change: {
		receive: ({ data: { input } }) => {
			frontend.diskfiles.handle_change(input);
		}
	},

	completion_progress: {
		receive: ({ data: { input } }) => {
			const { chunk } = input;
			const progress_token = input._meta?.progressToken;

			const turn = progress_token && frontend.cell_registry.all.get(progress_token);

			// a removed turn leaves the registry and its thread cancels the completion,
			// but chunks already in flight can still arrive — drop them quietly
			if (!turn) return;

			if (!(turn instanceof Turn) || !chunk || turn.role !== chunk.message?.role) {
				console.error(
					'[frontend_action_handlers] no matching turn found for progress_token:',
					progress_token,
					'chunk:',
					chunk
				);
				return;
			}

			// ignore chunks that arrive after the turn got its final response,
			// failed, or was cancelled — they'd duplicate or resurrect content
			if (turn.settled) return;

			if (!turn.append_completion_text(chunk.message.content)) {
				// nothing can take the output — stop the completion, which settles
				// the turn so later chunks are dropped above instead of re-logging
				console.error(
					'[frontend_action_handlers] completion turn has no assistant text part, cancelling:',
					progress_token
				);
				turn.cancel_completion();
			}
		}
	},

	palette_toggle: {
		execute: ({ data: { input } }) => ({ show: frontend.ui.toggle_palette(input?.show) })
	},

	nav_toggle: {
		execute: ({ data: { input } }) => ({ show: frontend.workspace.toggle_nav(input?.show) })
	},

	sidebar_toggle: {
		execute: ({ data: { input } }) => frontend.workspace.toggle_sidebar(input?.show, input?.view)
	},

	auxbar_toggle: {
		execute: ({ data: { input } }) => ({ show: frontend.workspace.toggle_auxbar(input?.show) })
	},

	pane_resize: {
		execute: ({ data: { input } }) => ({
			size: frontend.workspace.resize_pane(input.pane, input.size)
		})
	},

	panel_toggle: {
		execute: ({ data: { input } }) => ({ show: frontend.workspace.toggle_panel(input?.show) })
	},

	terminal_toggle: {
		execute: ({ data: { input } }) => {
			const { terminals, workspace } = frontend;
			// omitted, VS Code's toggle: away from the focused panel, else to its terminal
			const show = input?.show ?? !(workspace.panes.panel.show && is_focus_in_terminal_panel());
			if (!show) return { show: workspace.toggle_panel(false) };
			const { active } = terminals;
			if (active) terminals.show(active);
			else terminals.open();
			return { show: true };
		}
	},

	terminal_open: {
		execute: ({ data: { input } }) => ({ id: frontend.terminals.open({ cwd: input?.cwd }).id })
	},

	terminal_preset_run: {
		execute: ({ data: { input } }) => ({
			id: frontend.terminals.run_preset(input.preset_id)?.id ?? null
		})
	},

	terminal_select: {
		execute: ({ data: { input } }) => {
			const { terminals } = frontend;
			// another project's terminal isn't the panel's to show
			const terminal = terminals.listed.find((t) => t.id === input.id);
			if (terminal) terminals.show(terminal);
			return { found: !!terminal };
		}
	},

	terminal_restart: {
		execute: async ({ data: { input } }) => {
			const { terminals } = frontend;
			const terminal = terminals.items.get(input.id);
			if (!terminal) return { found: false };
			const { terminal_id } = terminal;
			await terminals.restart(terminal);
			// a close that failed leaves the old process running; a spawn that failed is recorded —
			// an error on a new process (input dropped while it started) isn't the restart's
			const close_failed =
				terminal.status === 'running' &&
				terminal.terminal_id === terminal_id &&
				terminal.error_message !== null;
			if (terminal.status === 'failed' || close_failed) {
				throw new ThrownJsonrpcError(
					JSONRPC_ERROR_CODES.internal_error,
					terminal.error_message ?? 'the terminal did not restart'
				);
			}
			return { found: true };
		}
	},

	terminal_remove: {
		execute: async ({ data: { input } }) => {
			const { terminals } = frontend;
			const terminal = terminals.items.get(input.id);
			if (!terminal) return { found: false };
			await terminals.remove(terminal);
			// kept when its close failed, so the process stays reachable
			if (terminals.items.has(terminal.id)) {
				throw new ThrownJsonrpcError(
					JSONRPC_ERROR_CODES.internal_error,
					terminal.error_message ?? 'the terminal was not removed'
				);
			}
			return { found: true };
		}
	},

	file_save: {
		execute: async ({ data: { input } }) => {
			const group = to_input_group(frontend, input?.group);
			const tab = input?.tab ? group.get(input.tab) : group.selected_tab;
			const path = tab?.path ?? null;
			if (!tab || path === null) return { result: 'no_file' };
			// the state an editing view made — never one made here: an image's or audio's tab has
			// none, and one made would hold the file eagerly, re-read on every change
			const editor_state = frontend.diskfiles.find_editor_state(path);
			if (!editor_state) return { result: 'no_file' };
			// a blocked save asks the tab's view for its conflict notice's focus
			const key = to_conflict_focus_key(tab.id);
			const saved = await save_from_view(editor_state, () => {
				if (!editor_state.has_conflict) return false;
				frontend.ui.request_element_focus(key);
				return true;
			});
			return { result: saved ? 'saved' : 'not_saved' };
		}
	},

	terminal_move: {
		execute: ({ data: { input } }) => {
			const { editor, terminals } = frontend;
			const terminal = terminals.items.get(input.id);
			if (!terminal) return { found: false };
			if (input.to === 'editor') {
				const group = to_input_group(frontend, input.group);
				const tab = editor.open_terminal({ kind: 'terminal', id: terminal.id }, group);
				editor.to_workspace(group)?.focus_group(group);
				// a location opened, as `tab_open`'s: a new entry (back to the panel replaces, as a close)
				frontend.mark_location_push();
				frontend.ui.request_element_focus(tab.id);
				show_editor_area(frontend);
			} else {
				editor.remove_terminal_tab(terminal.id);
				terminals.show(terminal);
			}
			return { found: true };
		}
	},

	diff_split_toggle: {
		execute: ({ data: { input } }) => ({
			split: frontend.workspace.toggle_diff_split(input?.split)
		})
	},

	tab_open: {
		execute: ({ data: { input } }) => {
			open_tab(frontend, input.tab, to_input_group(frontend, input.group), input);
			show_editor_area(frontend);
		}
	},

	tab_select: {
		execute: ({ data: { input } }) => {
			const tab = to_input_group(frontend, input.group).get(input.tab);
			if (!tab) return { found: false };
			// a tab selects as it is, a preview staying a preview
			if (tab.path === null) {
				tab.group.select_tab(tab.id);
			} else {
				frontend.diskfiles.select(tab.path, false, tab.group);
			}
			return { found: true };
		}
	},

	tab_pin: {
		execute: ({ data: { input } }) => {
			const tab = to_input_group(frontend, input.group).get(input.tab);
			if (!tab) return { found: false };
			frontend.editor.pin_tab(tab);
			return { found: true };
		}
	},

	tab_close: {
		execute: ({ data: { input } }) => {
			const group = to_input_group(frontend, input?.group);
			const tab = input?.tab ? group.get(input.tab) : group.selected_tab;
			if (!tab) return { result: 'no_tab' };
			const closed = frontend.editor.request_close_tab(tab);
			return { result: closed ? 'closed' : 'asking' };
		}
	},

	tab_move: {
		execute: ({ data: { input } }) => {
			const group = to_input_group(frontend, input.group);
			if (input.to_group === undefined || input.to_group === group.id) {
				return { moved: group.move_tab(input.tab, input.before) };
			}
			const to = to_input_group(frontend, input.to_group);
			const tab = group.get(input.tab);
			if (!tab) return { moved: false };
			return { moved: frontend.editor.move_tab_to_group(tab, to, input.before) };
		}
	},

	group_split: {
		execute: ({ data: { input } }) => {
			const group = to_input_group(frontend, input?.group);
			const created = frontend.editor.to_workspace(group)?.split_group(group, input?.tab) ?? null;
			if (created) focus_group_tab(frontend, created);
			return { group: created?.id ?? null };
		}
	},

	group_focus: {
		execute: ({ data: { input } }) => {
			if ((input.group === undefined) === (input.index === undefined)) {
				throw new ThrownJsonrpcError(
					JSONRPC_ERROR_CODES.invalid_params,
					'group_focus takes a group or an index: exactly one'
				);
			}
			const { workspace } = frontend;
			const group =
				input.group === undefined
					? workspace.groups[input.index!]
					: workspace.groups.find((g) => g.id === input.group);
			if (!group) return { found: false };
			workspace.focus_group(group);
			focus_group_tab(frontend, group);
			return { found: true };
		}
	},

	group_resize: {
		execute: ({ data: { input } }) => {
			const group = frontend.editor.to_group(input.group);
			const workspace = group && frontend.editor.to_workspace(group);
			return { size: (group && workspace?.resize_group(group, input.size)) ?? null };
		}
	},

	tab_reopen_closed: {
		execute: ({ data: { input } }) => {
			const group = to_input_group(frontend, input?.group);
			return { tab: frontend.editor.reopen_last_closed_tab(group) };
		}
	},

	explorer_mode_set: {
		execute: ({ data: { input } }) => {
			frontend.workspace.set_explorer_mode(input.mode);
		}
	},

	file_reveal: {
		execute: ({ data: { input } }) => {
			const revealed = frontend.diskfiles.explorer.reveal_in_tree(input.path);
			// the explorer is the sidebar's view — shown even for a path it can't hold, which leaves its mode as is
			frontend.workspace.toggle_sidebar(true, 'files');
			return { revealed };
		}
	},

	markdown_mode_set: {
		execute: ({ data: { input } }) => {
			const tab = to_input_group(frontend, input.group).get(input.tab);
			if (!tab) return { found: false };
			// kept whatever the file — a view that isn't markdown's reads none of it
			tab.markdown_mode = input.mode;
			return { found: true };
		}
	},

	file_compare_set: {
		execute: ({ data: { input } }) => {
			const tab = to_input_group(frontend, input.group).get(input.tab);
			if (!tab) return { found: false };
			tab.compare_base = input.base;
			return { found: true };
		}
	},

	path_open: {
		execute: async ({ data: { input } }) => {
			const result = await frontend.projects.open_path(input.path);
			if (!result.ok) {
				const { code, message, data } = result.error;
				throw new ThrownJsonrpcError(code, message, data);
			}
			// a file opened in a tab: show it — a directory leaves the page as it is
			if (result.value.file) show_editor_area(frontend);
			return result.value;
		}
	},

	file_rename: {
		execute: async ({ data: { input } }) => {
			const result = await frontend.diskfiles.rename(input.path, input.name);
			if (!result.ok) {
				const { code, message, data } = result.error;
				throw new ThrownJsonrpcError(code, message, data);
			}
			return result.value;
		}
	},

	project_activate: {
		execute: ({ data: { input } }) => ({
			found: frontend.projects.activate_root(input.root, { navigation: true })
		})
	},

	view_show: {
		execute: ({ data: { input } }) => {
			const { view, id } = input;
			if (!is_editor_view(view)) {
				// about and tabs render whole, outside the workbench: a page of their own
				// the project param carried, so `LocationSync` has nothing to put back
				void goto(to_view_href(frontend, view));
				return;
			}
			const group = frontend.editor.active_group;
			if (view === 'home') {
				// with no tab the area shows home already, and opens none on its own
				if (group.ordered_tabs.length) open_tab(frontend, { kind: 'view', view }, group);
			} else {
				// only a prompt's tab takes the id: models and providers name theirs, not by Uuid
				open_tab(
					frontend,
					view === 'prompts' && id !== undefined
						? { kind: 'view', view, id }
						: { kind: 'view', view },
					group
				);
			}
			show_editor_area(frontend);
		}
	},

	tab_close_resolve: {
		execute: async ({ data: { input } }) => {
			const group = to_input_group(frontend, input.group);
			const outcome = await frontend.editor.resolve_close(group, input.tab, input.choice);
			if (!outcome.ok) {
				throw outcome.conflict
					? new ThrownJsonrpcError(JSONRPC_ERROR_CODES.conflict, outcome.message, {
							reason: ERROR_DISK_CHANGED
						})
					: new ThrownJsonrpcError(JSONRPC_ERROR_CODES.internal_error, outcome.message);
			}
			return { result: outcome.result };
		}
	},

	diskfile_details_toggle: {
		execute: ({ data: { input } }) => ({
			show: frontend.workspace.toggle_diskfile_details(input?.show)
		})
	},

	provider_load_status: {
		receive_response: ({ data: { output } }) => {
			frontend.update_provider_status(output.status);
		}
	},

	// terminal state is settled by `Terminals` / `Terminal` from the call results
	terminal_create: {
		receive_error: ({ data: { error } }) => {
			console.error('[frontend_action_handlers] terminal_create failed:', error);
		}
	},

	terminal_data_send: {},

	terminal_data: {
		receive: ({ data: { input } }) => {
			frontend.terminals.receive_output(input.terminal_id, input.data, input.sent_bytes);
		}
	},

	terminal_ack: {},

	terminal_resize: {},

	terminal_close: {
		receive_error: ({ data: { error } }) => {
			// `not_found`: the process already ended — nothing left to close
			if (error.code === JSONRPC_ERROR_CODES.not_found) return;
			console.error('[frontend_action_handlers] terminal_close failed:', error);
		}
	},

	terminal_exited: {
		receive: ({ data: { input } }) => {
			frontend.terminals.receive_exited(input.terminal_id, input.exit_code);
		}
	},

	// `Projects.open` adds the project and its files
	project_open: {
		receive_error: ({ data: { error } }) => {
			console.error('[frontend_action_handlers] project_open failed:', error);
		}
	},

	// `Frontend.close_project` applies the close at its rev
	project_close: {
		receive_error: ({ data: { error } }) => {
			console.error('[frontend_action_handlers] project_close failed:', error);
		}
	},

	project_list: {
		receive_response: ({ data: { output } }) => {
			for (const project_data of output.projects) {
				frontend.projects.receive_remote_change(project_data);
			}
		},
		receive_error: ({ data: { error } }) => {
			console.error('[frontend_action_handlers] project_list failed:', error);
		}
	},

	// `Projects.focus_repo` adds the project and the repo's files
	repo_focus: {
		receive_error: ({ data: { error } }) => {
			console.error('[frontend_action_handlers] repo_focus failed:', error);
		}
	},

	// `Projects` pulls a repo another client focused and reconciles its files
	repo_files: {
		receive_error: ({ data: { error } }) => {
			// the focus or the project went meanwhile, which its own
			// `project_changed` settles
			const { reason } = (error.data ?? {}) as { reason?: unknown };
			if (reason === ERROR_REPO_NOT_FOCUSED || reason === ERROR_PROJECT_NOT_OPEN) return;
			console.error('[frontend_action_handlers] repo_files failed:', error);
		}
	},

	// `Projects.unfocus_repo` updates the project and releases the repo's files
	repo_unfocus: {
		receive_error: ({ data: { error } }) => {
			console.error('[frontend_action_handlers] repo_unfocus failed:', error);
		}
	},

	project_changed: {
		receive: ({ data: { input } }) => {
			if (input.type === 'close') {
				frontend.receive_project_closed(input.project.root, input.project.rev);
			} else {
				frontend.projects.receive_remote_change(input.project);
			}
		}
	}
});
