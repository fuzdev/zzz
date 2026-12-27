# Architecture

The core abstractions and the flows between them: actions and intents,
cells, the content model, indexed collections, the completion and session
data flows, the auth gate, the security posture, and capabilities. The
subsystems have docs of their own:

- ./workbench.md — the frame, the URL, workspaces, the keymap, tabs, the
  command palette
- ./files.md — the app directory, `ScopedFs`, reading and saving, the
  editing pipeline, file views, the explorer
- ./projects.md — projects, focus, root scope, the filer
- ./terminals.md — terminals; ./fuz_terminal.md — the emulator and its
  renderer
- ./media.md — recording, jobs, transcription
- ./providers.md — AI providers
- ./backend.md — the Rust backend's internals; ./development.md — setup,
  the CLI, environment variables, extension points
- ./reference.md — every action spec and cell class, generated

Each doc ends with its own limits; § Known Limitations here indexes them.

## Action System

Symmetric peer-to-peer JSON-RPC 2.0 — by design either end can initiate. The
frontend runs the TypeScript `ActionDispatcher` (from `@fuzdev/fuz_app`);
the Rust `zzz_server` backend implements the same spec + wire contract via
`fuz_actions`.

### Action Spec

Every action is a plain object with fuz_schema schemas. Defined in `src/lib/action_specs.ts`:

```typescript
export const completion_create_action_spec = {
	method: 'completion_create',
	kind: 'request_response',
	initiator: 'frontend',
	auth: { account: 'required', actor: 'none' },
	side_effects: true,
	input: CompletionCreateInput, // {completion_request, _meta?: {progressToken?}}
	output: CompletionCreateOutput, // {completion_response, _meta?: {progressToken?}}
	async: true,
	streams: 'completion_progress',
	description: 'Start an AI completion request, optionally with a progress token for streaming.'
} satisfies RequestResponseActionSpec;
```

### Action Kinds

- `request_response` — Standard RPC. Phases: `send_request` →
  `receive_request` → `send_response` → `receive_response`. Transport: HTTP
  or WebSocket
- `remote_notification` — Backend → frontend push (progress, broadcast).
  Phases: `send` → `receive`. Transport: WebSocket only
- `local_call` — Frontend-only UI intents (§ Intents). Phases: `execute`.
  Transport: None

`remote_notification` actions have three routing paths on the backend:

- **Request-scoped** — delivered only to the originating socket, via the
  connection registry's `send_to(connection_id, …)` (or a handler's
  `ctx.notify`). Used for progress streams tied to an in-flight request
  (`completion_progress`). Specs that use this pattern set
  `streams: '<notification_method>'` to name the companion notification.
- **Account-scoped** — delivered to every socket of one account, via the
  connection registry's `send_to_account(account_id, …)`. Used for what
  belongs to the account that created it: a terminal's output and exit
  (`terminal_data`, `terminal_exited`) and a job's state and preview
  (`job_changed`, `transcription_progress`).
- **Broadcast** (`App::broadcast` in the Rust backend) — fanned out to all
  connected sockets. Used for server-wide events that every client needs:
  `filer_change`, and `project_changed` on a project's open, update (a
  focus added or dropped, or its ignored set changed), and close.

### Action Spec Fields

- `method` (`string`) — Action name (e.g. `'completion_create'`)
- `kind` (`ActionKind`) — `'request_response'` | `'remote_notification'` | `'local_call'`
- `initiator` (`ActionInitiator`) — `'frontend'` | `'backend'` | `'both'`
- `auth` (`RouteAuth | null`) —
  `{account, actor, roles?, credential_types?, required_scope?}`; required
  on `request_response` specs, `null` on `remote_notification` /
  `local_call`
- `side_effects` (`boolean`) — Whether action mutates state (also keeps it
  off the side-effect-free `GET /api/rpc` path)
- `input` (`AnySchema`) — schema for request params (zzz's are fuz_schema)
- `output` (`AnySchema`) — schema for response
- `async` (`boolean`) — Whether handler is async
- `description` (`string`) — What the action does (rendered into ./reference.md)
- `streams` (`string` (optional)) — Name of the companion request-scoped
  `remote_notification` method this action emits (e.g.
  `'completion_progress'`)
- `error_reasons`, `rate_limit` (optional) — see fuz_app's `ActionSpec`

### Core Components

- `ActionSpec` (`action_spec.ts`) — Action metadata schema
- `ActionEvent` (`action_event.ts`) — Lifecycle state machine (initial →
  parsed → handling → handled/failed)
- `ActionDispatcher` (`action_dispatcher.ts`) — Send/receive on both sides
- `ActionRegistry` (`action_registry.ts`) — Type-safe action lookup

These live in `@fuzdev/fuz_app/actions/` — the SAES runtime lives in
fuz_app, and zzz imports it. Cell patterns (the `Cell` base class,
`IndexedCollection`) remain in zzz.

### Action Event Lifecycle

```
Steps:   initial → parsed → handling → handled (or failed)
```

```typescript
const event = create_action_event(environment, spec, input, 'send_request');
await event.parse().handle_async();
```

### Handler Registration

Frontend and backend register handlers per action per phase:

```typescript
// Frontend (frontend_action_handlers.ts)
// Handlers are built by a factory that closes over the `Frontend` instance:
export const create_frontend_action_handlers = (frontend: Frontend): FrontendActionHandlers => ({
	completion_create: {
		receive_response: ({ data: { input, output } }) => {
			const progress_token = input._meta?.progressToken;
			if (progress_token) {
				const turn = frontend.cell_registry.all.get(progress_token);
				if (turn instanceof Turn) {
					turn.set_completion_text(
						to_completion_response_text(output.completion_response) || ''
					);
					turn.response = output.completion_response;
				}
			}
		},
		receive_error: ({ data: { input, error } }) => {
			// marks the unsettled turn `cancelled` on `request_cancelled`,
			// else sets its `error_message` (streamed content is kept)
		}
	}
});

// The matching backend handler lives in
// the Rust `zzz_server` (`crates/zzz_server/src/handlers/`), registered into
// the spine `ActionRegistry`. It receives `(params, NoDbActionContext, Arc<App>)`,
// looks up the provider, and streams `completion_progress` chunks to the
// originating socket via `ConnectionRegistry::send_to(ctx.connection_id, …)`.
// See ../crates/CLAUDE.md for the backend handler patterns.
```

### Transport Layer

Actions are transport-agnostic via the `Transport` interface (from `@fuzdev/fuz_app/actions/`):

```typescript
interface Transport {
	transport_name: TransportName;
	send(message: JsonrpcRequest, options?: TransportSendOptions): Promise<JsonrpcResponseOrError>;
	send(
		message: JsonrpcNotification,
		options?: TransportSendOptions
	): Promise<JsonrpcErrorResponse | null>;
	// ...plus a general `JsonrpcMessageFromClientToServer` overload
	is_ready: () => boolean;
	dispose?: () => void;
}
```

Frontend implementations: `FrontendHttpTransport`,
`FrontendWebsocketTransport`. The Rust backend serves the matching
`/api/rpc` + `/api/ws` endpoints directly.

### JSON-RPC 2.0

MCP-compatible subset, no batching:

```typescript
// Request:     { jsonrpc: "2.0", id: "uuid", method: "completion_create", params: {...} }
// Response:    { jsonrpc: "2.0", id: "uuid", result: {...} }
// Error:       { jsonrpc: "2.0", id: "uuid", error: { code: -32000, message: "..." } }
// Notification (no id): { jsonrpc: "2.0", method: "completion_progress", params: {...} }
```

### Actions

Defined in `src/lib/action_specs.ts`. A representative subset below —
several families are omitted here; see [reference.md](./reference.md)
(generated from the specs) for the full list:

- `ping` — Health check. Kind: `request_response`. Initiator: `both`
- `session_load` — Load the session snapshot, at boot and after each
  reconnect. Kind: `request_response`. Initiator: `frontend`
- `filer_change` — File system change notification. Kind:
  `remote_notification`. Initiator: `backend`
- `diskfile_read` — Read a file's contents as text, with their hash, its
  size, and timestamps. Kind: `request_response`. Initiator: `frontend`
- `diskfile_update` — Write file content, only if the file, read again just
  before, still holds what the edit was based on (`expected_hash`). Kind:
  `request_response`. Initiator: `frontend`
- `diskfile_delete` — Delete a file. Kind: `request_response`. Initiator: `frontend`
- `diskfile_rename` — Rename a file within its directory, carrying its
  transcript sidecars; a taken name, or a job on the file, is `conflict`.
  Kind: `request_response`. Initiator: `frontend`
- `directory_create` — Create a new directory (and missing parents); a taken
  name is `conflict`. Kind: `request_response`. Initiator: `frontend`
- `completion_create` — Start AI completion. Kind: `request_response`. Initiator: `frontend`
- `completion_progress` — Stream completion chunks. Kind:
  `remote_notification`. Initiator: `backend`
- `provider_load_status` — Check provider availability. Kind:
  `request_response`. Initiator: `frontend`

### Actions Log

Every `app.api` call (not the intents, § Intents) is recorded as an
`Action` cell in `app.actions` (shown on the actions page), which keeps the
newest 512 (`HISTORY_LIMIT_DEFAULT`) — except calls of the methods in
`QUIET_ACTION_METHODS`: `terminal_ack`, flow control that arrives many
times a second under a flood of terminal output, and `project_status`,
polled every few seconds while a status shows. Either would turn the whole
history over. The
log keeps each call's method, lifecycle (kind, phase, step), timing, and error,
but only a bounded copy of its payloads: an `input`, `output`, `progress`,
request `params`, response `result`, notification `params`, or error `data`
whose JSON is over `ACTION_PAYLOAD_BUDGET` (8192 characters) is replaced by a
`{zzz_payload_omitted: '…'}` marker, and a longer error `message` is truncated
and flagged with `zzz_message_truncated_from` (`bound_action_event_data` in
`action_helpers.ts`). So a `session_load` snapshot, a file read, or a save
doesn't keep a whole file tree or file per call, and `completion_create`
requests, each carrying the chat history so far, don't add up quadratically.
An `Action` stops observing its `ActionEvent` and drops it once the call
completes, so the event's full payloads can be collected.

### Intents

A UI intent is a user's action at the grain of open, close, move, select,
run, save — never a keystroke, cursor, scroll, or pointer move. Each is a
`local_call` spec declared `satisfies IntentActionSpec` (`intent_spec.ts`)
and listed in `all_intent_specs`; every `local_call` spec is one (a test
holds the roster to it). An intent spec adds three fields fuz_app doesn't
know: `label`, what the UI calls it; `version`, bumped when its input's
meaning changes; and `history` —
`layout` (close or move a tab, toggle a panel: for a later undo),
`navigation` (open or select a tab, show a view: a change of the URL it
makes is a new history entry, so the browser's back / forward walks it), or
`none`.

- **One surface for every driver.** A click, a keyboard shortcut, and
  tests call `app.intents.*` (typed
  `FrontendIntentsApi`). `app.api` is the RPC surface and resolves no
  intent; `app.intents` resolves nothing else.
- **Sync, mostly.** The handler applies the change before the call
  returns. An expected no-op is reported in the output. A call throws when
  its input is refused (by its schema, or by the handler, such as an unknown
  group or a view `id` of the wrong form), or on a bug: a handler that throws,
  or an output that fails its schema, after the handler's change applied. The
  call runs untracked, so an `$effect` that calls an intent doesn't depend on
  what the handler reads; never call one from a `$derived` or a template
  expression, which the untrack would let through. A handler changes
  state through cell methods, never `app.intents` — a nested call would
  record one gesture twice (development builds warn).
- **Async where it waits.** An intent that waits on the daemon or the
  disk — `path_open`, `file_save`, `file_rename`, `terminal_restart`,
  `terminal_remove`, and `tab_close_resolve`'s save — is `async`: it
  applies what it can before its first `await` (the close dialog's
  discard closes the tab at once), returns a `Result`, and is recorded
  when it settles; an expected failure (the daemon refused the path or
  the rename, the close dialog's save failed) is the `Result`'s error,
  recorded `failed` with its message — the handler throws a
  `ThrownJsonrpcError`, which the caller never sees as a throw. `file_save`
  reports a failed or blocked save in its output instead (`not_saved`). A
  bug in an async handler is the `Result`'s error too (`internal_error`),
  never a throw — a caller that `void`s the call sees it only in the
  recent intents.
- **Recorded apart from the wire log.** Each call lands in
  `app.recent_intents` (`RecentIntents`, the newest 200), never in
  `app.actions`: `{seq, method, version, history, input, at, outcome,
  error, inverse}`, with `inverse` `null` until layout undo is built, and
  the input left out (`null`) when it failed its schema. Nothing persists
  it. The actions page lists it under the wire log, an entry
  selected showing its whole record.
- **Local only.** A wire message naming an intent finds no handler for its
  phase; a remote driver (the CLI's navigate, later agents) will reach
  intents through a bridge of its own.

## Cell System

Schema-driven reactive data models using Svelte 5 runes.

### Base Cell Class

From `cell.svelte.ts`:

```typescript
export abstract class Cell<TSchema extends AnySchema = AnySchema> implements CellJson {
  readonly cid = ++global_cell_count; // monotonic client-side ordering

  // Base properties from CellJson — $state.raw() by default
  id: Uuid = $state.raw()!;
  created: Datetime = $state.raw()!;
  updated: Datetime = $state.raw()!;

  readonly schema!: TSchema;
  get schema_keys(): ReadonlyArray<SchemaKeys<TSchema>>; // shared per schema (`get_cell_schema_introspection`)
  readonly json: Infer<TSchema> = $derived(this.to_json());
  readonly json_serialized: string = $derived(JSON.stringify(this.json));

  readonly app: Frontend;
  protected decoders: CellValueDecoder<TSchema> = {};

  constructor(schema: TSchema, options: CellOptions<TSchema>) { ... }
  protected init(): void { ... }  // Must call at end of subclass constructor
  dispose(): void { ... }
  set_json(json: InferInput<TSchema>): void { ... } // `parse_or_throw`, filling defaults
  set_json_partial(partial: Partial<...>): void { ... }
  protected register(): void { ... }  // Called by init()
  protected unregister(): void { ... }
}
```

### CellOptions

```typescript
interface CellOptions<TSchema extends AnySchema> {
	app: Frontend; // Root app state reference
	json?: InferInput<TSchema>; // Initial JSON data (parsed by schema)
}
```

### Creating a Cell

Abridged from `chat.svelte.ts`:

```typescript
// 1. Schema with CellJson's entries — every field has a default
export const ChatJson = cell_json_schema(
	{
		name: with_default(string, ''),
		thread_ids: with_default_fn(array(Uuid), () => []),
		main_input: with_default(string, ''),
		view_mode: with_default(literals(['simple', 'multi']), 'simple'),
		selected_thread_id: with_default(nullable(Uuid), null)
	},
	'Chat'
);

// 2. Class: $state.raw by default, $state only for in-place-mutated arrays
export class Chat extends Cell<typeof ChatJson> {
	name: string = $state.raw()!;
	thread_ids: Array<Uuid> = $state()!; // $state because push/splice used
	main_input: string = $state.raw()!;
	view_mode: ChatViewMode = $state.raw()!;
	selected_thread_id: Uuid | null = $state.raw()!;

	readonly threads: Array<Thread> = $derived.by(() => {
		const result: Array<Thread> = [];
		for (const id of this.thread_ids) {
			const thread = this.app.threads.items.by_id.get(id);
			if (thread) result.push(thread);
		}
		return result;
	});

	readonly enabled_threads = $derived(this.threads.filter((t) => t.enabled));

	constructor(options: ChatOptions) {
		super(ChatJson, options);
		this.init(); // Must call at end
	}
}
```

### Custom Decoders

For complex field deserialization, override `this.decoders` before `init()`.
A decoder returns a value to assign, `undefined` for the default decoding, or
`HANDLED` when it has fully handled the property. A property holding a
collection of cells uses `create_collection_decoder` (`cell_helpers.ts`): an
array value clears the collection, then adds each element, and it always
returns `HANDLED`:

```typescript
constructor(options: ThreadOptions) {
  super(ThreadJson, options);

  this.decoders = {
    turns: create_collection_decoder(
      () => this.#clear_turns(), // also cancels a pending completion
      (json) => this.add_turn(new Turn({app: this.app, json})),
    ),
  };

  this.init();
}
```

### Cell Registry

All cell classes are registered in `cell_classes.ts`, keyed by the name
schemas refer to them by — each class's schema carries it as
`cell_class_name` metadata, and decoding a cell-typed field instantiates the
class registered under that name. The key is explicit, never
`constructor.name`, which a minified production build mangles. Frontend
iterates and registers them:

```typescript
// cell_classes.ts — add new classes here
export const cell_classes = {
	Parts,
	Chat,
	Chats,
	Thread,
	Threads,
	Turn /* ... */
} satisfies Record<string, typeof Cell<any>>;

// frontend.svelte.ts — auto-registers all classes under their keys
for (const [class_name, constructor] of Object.entries(cell_classes)) {
	this.cell_registry.register(class_name, constructor);
}

// Lookup by ID at runtime
const cell = app.cell_registry.all.get(id);
```

The registered classes (./reference.md has the generated roster). `Socket`
is not a Cell — it's a plain `.svelte.ts` wrapper around fuz_app's
`FrontendWebsocketClient` — so it isn't listed:

- `Parts` (`parts.svelte.ts`) — Collection of all parts
- `TextPart` (`part.svelte.ts`) — Direct text content
- `DiskfilePart` (`part.svelte.ts`) — File reference content
- `Capabilities` (`capabilities.svelte.ts`) — Feature capability tracking
- `Chat` (`chat.svelte.ts`) — Chat container with threads
- `Chats` (`chats.svelte.ts`) — Collection of chats
- `Diskfile` (`diskfile.svelte.ts`) — Single file on disk (its content when
  loaded, its `size` in bytes, and its `mtime`)
- `EditorTab` (`editor_tab.svelte.ts`) — An editor tab, showing what its
  tagged address names (a file's, a chat's, a terminal's, or a view's)
- `EditorGroup` (`editor_group.svelte.ts`) — An editor group: a strip of
  tabs, its order, selection, preview, history, closed tabs, its share of
  the editor area's width, and the tab close waiting on the user
- `DiskfileHistory` (`diskfile_history.svelte.ts`) — File edit history
  (owned by the file's app-level `DiskfileEditorState`)
- `Diskfiles` (`diskfiles.svelte.ts`) — The file pipeline's root: the
  cells of files in use, the metadata index, the drafts, and the selected
  path
- `DiskfileExplorerState` (`diskfile_explorer_state.svelte.ts`) — The file
  explorer's tree and the list's sort controls (the tabs are `EditorArea`'s,
  `app.editor`, not a cell)
- `Job` (`job.svelte.ts`) — A backend job: long-running work on a file (a
  transcription), its status and progress
- `Jobs` (`jobs.svelte.ts`) — The account's jobs, mirroring the backend's
- `Model` (`model.svelte.ts`) — AI model definition
- `Models` (`models.svelte.ts`) — Model catalog with indexes
- `Action` (`action.svelte.ts`) — Single action event state
- `Actions` (`actions.svelte.ts`) — Action history, bounded in calls and
  in payload size (§ Actions Log)
- `Prompt` (`prompt.svelte.ts`) — Reusable prompt template
- `Prompts` (`prompts.svelte.ts`) — Collection of prompts
- `Provider` (`provider.svelte.ts`) — AI provider config
- `Providers` (`providers.svelte.ts`) — Collection of providers
- `Recorder` (`recorder.svelte.ts`) — App-level microphone recording to a
  file: the upload sink, finalize, transcribe-on-stop, over an
  `AudioCapture` (`audio_capture.svelte.ts`, app-free: microphone, pause /
  resume, duration, level, chunks to any sink)
- `Turn` (`turn.svelte.ts`) — Single conversation message
- `Thread` (`thread.svelte.ts`) — Linear conversation with one model
- `Threads` (`threads.svelte.ts`) — Collection of threads
- `Terminal` (`terminal.svelte.ts`) — PTY terminal run: status, buffered output, ordered input
- `Terminals` (`terminals.svelte.ts`) — App-level terminal runs; routes output/exit notifications
- `TerminalPreset` (`terminal_preset.svelte.ts`) — Saved terminal command config
- `TerminalPresets` (`terminal_presets.svelte.ts`) — Collection of terminal presets
- `Time` (`time.svelte.ts`) — Reactive time state
- `Ui` (`ui.svelte.ts`) — app-wide UI state (menus, palette, tutorials)
- `Workspace` (`workspace.svelte.ts`) — one project's window state: layout,
  explorer, the panel's shown terminal, the editor groups
- `Project` (`project.svelte.ts`) — Open project: its root, kind, registry
  entries, and focused directories
- `Projects` (`projects.svelte.ts`) — Collection of open projects, keyed by root

### Cells outlive components

Svelte owns a `$derived` by the effect running
when it was created and can stop recomputing it once that effect is
destroyed, so app-level state constructed during component init silently
freezes when the component unmounts (and code in `onMount` or an `$effect`
runs inside an effect too). Such state is created with `create_detached`
(`reactive_helpers.svelte.ts`): editing states
(`Diskfiles.get_editor_state`), the `Action` cells `app.api` calls create, the
`App` itself (built per account, `AccountScopedApp`), and the route-cached
`Browser`.

## Content Model

```
Chat → thread_ids → Thread[]
                     └── turns: IndexedCollection<Turn>
                                └── part_ids → Part[]
                                               ├── TextPart (content stored directly)
                                               └── DiskfilePart (content from file reference)

Prompt → parts: Array<Part>  (reusable content templates)
```

### Parts

- Text (`TextPart`) — `content: string` stored directly
- Diskfile (`DiskfilePart`) — `path: DiskfilePath | null` → sends the
  file's draft (`Diskfiles.drafts`) if it has one, else its disk content;
  attaching one loads the file's content and keeps it current
  (./files.md § Contents on demand, § What gets saved and sent)

### Turns

Conversation messages with role:

```typescript
class Turn extends Cell<typeof TurnJson> {
	part_ids: Array<Uuid> = $state()!; // $state because push/splice used
	role: CompletionRole = $state.raw()!; // a string — 'user' | 'assistant' | 'system' by convention
	request: CompletionRequest | undefined = $state.raw();
	response: CompletionResponse | undefined = $state.raw();
	error_message: string | undefined = $state.raw(); // set on failure, kept separate from content
	cancelled: boolean = $state.raw()!; // set when the user stops the completion

	// the parts' text joined — a getter only; a file part that can't load
	// contributes a marker naming the file and why
	get content(): string {
		return this.parts
			.map((part) => to_part_not_loaded_marker(part) ?? part.content)
			.filter((c) => c != null)
			.join('\n\n');
	}

	// where completion output is written — the first `TextPart` of an
	// assistant turn, never a `DiskfilePart` (which would write to disk)
	readonly completion_part: TextPart | null = $derived.by(() => /* ... */);
	append_completion_text(text: string): boolean { /* streamed chunks */ }
	set_completion_text(text: string): boolean { /* the final response */ }

	// the completion ended — late streaming chunks are ignored after this
	readonly settled: boolean = $derived(
		!!this.response || !!this.error_message || this.cancelled
	);

	readonly pending: boolean = $derived(
		this.role === 'assistant' && this.is_content_loaded && this.is_content_empty && !this.settled
	);
}
```

A failed completion keeps whatever content streamed in and records the error in
`error_message`, which the turn UI renders separately. When rendering a thread's
history for the next request, `render_completion_messages` skips errored turns and
turns with empty content (e.g. a completion cancelled before its first token);
cancelled turns with partial content are kept.

### Threads

Linear conversation with one model. Sends messages via the action system:

```typescript
class Thread extends Cell<typeof ThreadJson> {
  model_name: string = $state.raw()!;
  readonly turns: IndexedCollection<Turn> = new IndexedCollection({
    dispose_item: (turn) => turn.dispose(),
  });
  enabled: boolean = $state.raw()!;

  async send_message(content: string): Promise<Turn | null> {
    const completion_messages = render_completion_messages(this.turns.by_id.values());
    const user_turn = this.add_user_turn(content);
    const assistant_turn = this.add_assistant_turn('', {request: ...});
    await this.app.api.completion_create(
      {completion_request, _meta: {progressToken: assistant_turn.id}},
      {signal: controller.signal}, // `cancel_pending()` aborts it
    );
    return assistant_turn;
  }
}
```

### Chats

Container for multi-model comparison. Holds `thread_ids`, resolves to Thread
instances. `view_mode: 'simple' | 'multi'` controls single-thread vs
side-by-side display.

## IndexedCollection

Queryable reactive collections with multiple index types. From `indexed_collection.svelte.ts`.

### Core Structure

```typescript
class IndexedCollection<T extends IndexedItem> {
	readonly by_id: SvelteMap<Uuid, T> = new SvelteMap();
	readonly values: Array<T> = $derived(Array.from(this.by_id.values()));
	readonly size: number = $derived(this.by_id.size);
}
```

### Index Types

- `single` — One key → one item (`create_single_index`). Read with
  `by_optional('name', 'gpt-5')` or `single_index('name')` (the map)
- `multi` — One key → many items (`create_multi_index`). Read with
  `where('provider_name', 'claude')`, which returns a `ReadonlyArray` — the
  index's own bucket, or a shared frozen empty array for a missing key, so copy
  it before changing it
- `derived` — Computed array, optionally sorted (`create_derived_index`). Read
  with `derived_index('ordered_by_name')`

The typed readers throw when the key isn't an index of their type. A custom
`IndexDefinition` without a `type` (say an aggregate stats object) is read
through `indexes[key]`.

### Keeping Indexes Current

An index is maintained one of two ways:

- **Reactive** (`reactive: true`) — the index is a `$derived` of its `compute`,
  rebuilt in O(n) on the next read after the collection changes or any reactive
  field `compute` reads changes. `create_single_index` and `create_multi_index`
  are reactive by default, so a lookup like `by_name` follows an item that's
  renamed after it was added. Two costs follow:
  - every rebuild makes a new map, so everything reading the index re-runs on
    any change to the collection or an indexed field, not only the keys it read
  - a read outside a reactive context (an event handler, a plain method) can't
    rely on change notifications, so it checks all O(n) dependencies even when
    nothing changed — fine for occasional lookups, but code that adds an item
    and then reads the index in a loop is O(n²)
- **Incremental** — `onadd`/`onremove` hooks update the index on membership
  changes only, which is correct only while an item's indexed values never
  change. Single and multi indexes are then reactive per key via `SvelteMap`,
  and never scan the whole collection. They opt in with `immutable_key: true`;
  use it for identity-like keys on large or busy collections
  (`Projects.by_root`, and `Jobs`' id index). Derived-array
  indexes (`create_derived_index`) are incremental and can be replaced by
  assignment (e.g. `items.indexes.manual_order = reordered`).

`onremove` hooks run after the removed items have left `by_id`, so a single
index falling back to another holder of a key never picks an item removed in the
same `remove_many`.

### Ownership and Disposal

A collection that owns its items passes `dispose_item`, which runs for every
item leaving through `remove`, `remove_many`, or `clear` (including a decoder
re-populating the collection). Every app collection owns its cells, so removed
cells leave the cell registry and release their resources — trimmed `Actions`
still in flight stop observing their action events, a disposed `Thread`
cancels its in-flight completion and disposes its turns, and a disposed
`Prompt` disposes its parts (a prompt's parts are its own instances, not in
`app.parts`).

Removal cascades through the content model; disposal alone doesn't, since a
decoder replacing a collection disposes cells whose replacements still point at
the same dependents:

- `Chats.remove` removes the chat's threads unless another chat still lists
  them, and the `Chat.remove_thread*` methods do the same for the threads they
  drop (`detach_thread`/`detach_threads` only drop the ids).
- `Threads.remove` drops the thread from every chat, disposes it (cancelling
  its completion), and removes its turns' parts from `app.parts`;
  `Thread.remove_all_turns` removes its turns' parts the same way.
- A part is only removed when no turn in `app.threads` still references it —
  turns are the only owners of `app.parts` (`Diskfile.part` is a lookup).

### Index Definition

```typescript
interface IndexDefinition<T extends IndexedItem, TResult = any> {
	key: string;
	type?: 'single' | 'multi' | 'derived'; // checked by the typed readers
	compute: (collection: IndexedCollection<T>) => TResult;
	matches?: (item: T) => boolean; // skip the hooks for items it rejects
	reactive?: boolean; // `$derived` of `compute`, the hooks below are unused
	onadd?: (result: TResult, item: T, collection: IndexedCollection<T>) => TResult;
	onremove?: (result: TResult, item: T, collection: IndexedCollection<T>) => TResult;
}
```

### Usage

```typescript
// Create with indexes
const items = new IndexedCollection<Model>({
	dispose_item: (model) => model.dispose(),
	indexes: [
		create_single_index({ key: 'name', extractor: (m) => m.name }),
		create_multi_index({ key: 'provider_name', extractor: (m) => m.provider_name }),
		create_derived_index({
			key: 'ordered_by_name',
			compute: (collection) => collection.values,
			sort: (a, b) => a.name.localeCompare(b.name)
		})
	]
});

// Query
items.by_optional('name', 'gpt-5'); // single → Model | undefined
items.where('provider_name', 'claude'); // multi → ReadonlyArray<Model>
items.derived_index('ordered_by_name'); // derived → Array<Model>
```

## Data Flow

### Completion Request

```
User types message in Chat UI
  → Thread.send_message(content)
    → Create user Turn with TextPart
    → Create empty assistant Turn (progressToken = turn.id), `pending` set
    → Await the history's file parts still loading, retrying a failed read once (`load_parts_content`)
    → Build CompletionMessage[] from thread history (before the new message,
      which is sent as `prompt`)
    → app.api.completion_create(request)
      → ActionEvent send_request phase
        → Transport.send(JSON-RPC request)
          → /api/rpc (HTTP) or /api/ws (a WebSocket message) → Rust spine dispatch (spec lookup, auth check; the handler deserializes params)
            → handlers::provider::completion_create(params, ctx, app)
              → ProviderManager looks up the provider by name
              → provider streams the completion (stream = true when a progress token is
                present and the request came over WebSocket)
                → For each text chunk:
                  → completion_progress notification to the originating WS connection (ctx.connection_id)
              → Return {completion_response}
            → JSON-RPC response via WebSocket
              → Frontend receive_response phase
                → turn.set_completion_text(response_text)
                → turn.response = completion_response
                  → Svelte reactivity updates UI
```

### Streaming Progress

```
Rust provider parses the SSE stream from the API — the shared `provider/sse.rs`
hands raw SSE events to the provider, which parses its own event vocabulary
(Anthropic's `content_block_delta` in `provider/anthropic.rs`; OpenAI and
Gemini use their own event shapes)
  → for each text chunk
    → ConnectionRegistry::send_to(ctx.connection_id, completion_progress notification)
      → WebSocket notification to the originating socket (no id, no response)
        → frontend_action_handlers.completion_progress.receive()
          → Find turn by progressToken in cell_registry
          → turn.append_completion_text(chunk), unless the turn has settled
            → UI re-renders incrementally
```

Streaming progress (`completion_progress`) is
**socket-scoped** — it routes only to the client that initiated the request,
never broadcast. Over HTTP there's no socket, so the provider runs without
streaming and the caller gets only the final response. `App::broadcast` is
reserved for genuine broadcasts (`filer_change`, `project_changed`).

A chunk updates only its own turn: `Turn.length` / `token_count` and
`Thread.length` / `token_count` are summed from the parts' and turns' lengths
(`joined_content_length`, `render_messages_length`), so a thread's token count
doesn't re-concatenate the conversation per chunk. `Thread.content` builds the
full text only when something reads it, like "copy conversation".

### Session load

The initial file listing comes from `session_load` (the backend rescans and
flattens the index of every permanent filer and every filer the open
projects keep, and lists their roots as `file_roots` — a filer an open or
focus still in flight started isn't listed before its project's change is),
and `project_open` returns the index of every filer of the opened project so
the new tree appears immediately (`repo_focus` and `repo_files` a focused
repo's alone). `Frontend.load_session` runs `session_load` and retries a
failure with backoff (1s doubling to 30s) until it succeeds, tracking
progress in `session_status` / `session_error`; `Projects.open` does the
same snapshot handling for `project_open`. Both record what `filer_change`
reports while their request is in flight (`Diskfiles.track_changes`) and
apply the snapshot around it: a path with an `add`, `change`, or `delete`
keeps what the notification left — its snapshot entry is skipped, so a file
deleted mid-request isn't resurrected and newer metadata isn't reverted; the
change itself re-read or dropped the file's content.

### Reconnect resync

Notifications sent while the socket is down —
`filer_change`, `project_changed`, `terminal_data`, `terminal_exited`,
`completion_progress` — are lost, and reconnects are routine (heartbeat
timeouts, sleep/wake, daemon restarts). So the app root feeds the socket's
`last_connect_time` to `Frontend.handle_socket_connect`, and any connect
that follows a session load reloads it (queued behind a load already in
flight, whose snapshot may predate the connect). The boot load
(`Frontend.boot_session`) waits for the first connect so its snapshot comes
over the socket that then carries the notifications; if the socket hasn't
opened within 2s it loads over HTTP, and the first connect then resyncs —
as it does after a failed first load, instead of waiting out the retry
backoff. `receive_session` reconciles rather than adds:

- **Projects** are reconciled by their rev (`Projects.reconcile`): each
  listed one applies when it's newer than the state held, and a held one
  the snapshot doesn't list is removed — another client closed it — only
  when what's held of it is no newer than the snapshot's `projects_rev`.
  After a zzzd restart (a new `server_instance_id`) the projects the
  daemon lost are reopened instead of removed, focus and all, so their
  files, tabs, and unsaved edits stay. The rules, and what a refused or
  raced reopen does: ./projects.md § Projects → Resync and reopen.
- **Files** known under a snapshot root, or under a project the reconcile
  just removed, are reconciled with the snapshot's (`Diskfiles.reconcile`).
  Removing one takes the same path as a `delete`, so a file with a draft or
  a tab stays, flagged `deleted_on_disk` — unless the index no longer covers it (its
  repo dropped from the registry or unfocused, its project closed): the
  snapshot doesn't look there, so it's released as a narrowing would
  (./projects.md § Projects; ./files.md § Files that leave the index).
  Files outside those directories are left alone — the snapshot says
  nothing about them. The snapshot is metadata, so every file held eagerly
  is read again (the shown ones first) and any other loaded file drops its
  content; one that changed while disconnected shows the change, or a
  conflict under a draft.
- **Terminals** running when the request went out that the snapshot's
  `terminals` lacks become `lost`, and the ones it lists that none here has
  are adopted (`Terminals.reconcile`).
- **Jobs** are replaced with the snapshot's `jobs` (`Jobs.reconcile`): they
  live on the backend, so its list is the truth, and after a restart it's
  empty. A running transcription's preview segments aren't in the snapshot —
  a reload shows the job without them until more arrive.

Changes made while the request is in flight win: paths a `filer_change`
added, changed, or deleted are skipped as above, project state is ordered
by its rev (a project opened, changed, or closed after the snapshot was
read is newer than it), and terminals started meanwhile aren't judged. A completion
whose `completion_create` was in flight when the socket closed is rejected
by the WebSocket client (`service_unavailable` — it can't be correlated
after the reconnect), which settles its turn as errored; the chunks it had
streamed stay.

## Auth gate

The about route is public: it renders (and prerenders) without a session
or a backend, so a static-only build still shows it. Every
other route sits behind the root layout's auth gate
(`src/lib/auth_gate.ts`) — a bootstrap or login form, or, when no zzz
backend answers `/health`, a page saying the route needs the zzz daemon. A
login or bootstrap returns to the page it replaced (path, query, and hash).
While the session or the backend is still being checked, and for the one
status round trip after a login until its account is known, the gate shows
`checking`.

The app is built per account (`AccountScopedApp`,
`account_scoped_app.svelte.ts`): the root layout builds one `App` once the
session is verified and its account known, and disposes it when the session
ends or the account changes — the session cookie is the browser's, so
signing in as someone else in another tab moves this tab to that account. An
`App` holds its account's workspaces, socket, caches, and drafts, so none of
them carries over; the `FrontendRoot` tree remounts for the new one.

### Sockets and session rechecks

A socket is authorized at its upgrade, and the daemon closes it when its
credential is revoked or expires (./backend.md § Auth, item 10). On the
frontend:

- **A session recheck** — a revoked socket, an `unauthenticated` RPC error,
  or repeated failed reconnects (a browser can't see an upgrade's 401)
  trigger one (fuz_app's `create_session_recheck`, over
  `AuthState.recheck_session`, which applies the answer it reads). Only a
  definitive 401 from the account status route drops the App and shows the
  login gate, so a daemon restart doesn't log anyone out, and a live
  session of another account moves the tab to it. After a revoked close, a
  recheck that finds the session still valid, or can't tell (a timeout, a 5xx,
  a network error), reconnects the socket (`Socket.reconnect_revoked`). If the
  session had ended, the reconnects fail and trigger another recheck. A socket
  revoked again within 30 seconds of such a reconnect waits before the next,
  longer each time up to the reconnect delay cap.
- **The socket limit** — an account holds at most 50 sockets
  (`fuz_realtime::DEFAULT_MAX_CONNECTIONS_PER_ACCOUNT`); one more closes
  its oldest with 4004. A socket closed with 4004 stays closed until the
  user reconnects — reconnecting would close a newer socket in turn — so
  the frontend never reopens it on its own (`Socket.superseded`) and the
  status bar says why, with a reconnect button.

## Security posture

zzz is a single-operator local app: one person, their own machine, the daemon
running as their OS user on loopback. Accounts and the auth stack keep other
OS users' processes and other browser origins out — not same-user processes,
which can read `~/.zzz/.env` and the bootstrap token — and they don't separate
accounts from each other.

- Every session and every full-scope API token effectively has the daemon OS
  user's powers (a method-scoped token is limited to its listed methods):
  terminals (a shell as that user), `project_open` of any directory the root
  rules admit — strictly inside `$HOME`, or allowlisted in
  `ZZZ_ROOTS_OUTSIDE_HOME`, and never `/`, `$HOME` or an ancestor of it, or
  `/proc`, `/sys`, `/dev` (see ./projects.md § Root scope) — which makes the root it
  resolves to writable and scans what it focuses, and file reads and writes
  anywhere in scope but the protected directories (credential directories
  and `.zzz` directories other than the app dir; the file actions, and the
  byte routes at `/api/files/bytes`, which a method-scoped token can't use
  at all). So the file API can't reach `~/.ssh` and the other credential
  directories, the daemon's own `/proc/<pid>/environ`, or a root over the
  whole home or filesystem unless the operator allowlists a directory for it
  — a smaller reach and a guard against mistakes, not a boundary: a terminal
  is still a shell that can read all of them.
- The daemon's own git calls (resolving a project, the ignore rule,
  `project_status`) never run hooks, an fsmonitor, or background
  maintenance, but `project_status` runs `git status` in each present
  registry entry, or a checkout project's root, which runs the clean
  filters a repo's config defines on files whose stat changed — the same
  exposure as `repos status` or a git-aware shell prompt. Only a registry's
  resolved, confined entries and an open checkout's root are probed, never
  an unregistered directory.
- Terminal output and control — and jobs — are scoped to the account that
  created them, and a deleted or purged account's terminals are closed and
  its jobs cancelled — but that
  isn't a security boundary: any account can open its own shell.
- Revisit — role-gating the `terminal_*`, `project_*`, and file actions —
  if multi-account use ever matters.

Only zzz's own UI can drive the daemon from a browser. The session cookie is
`HttpOnly; Secure; SameSite=Strict`, which keeps other sites' pages out but not
pages on other `localhost` ports, so every request, the static frontend and
an unrouted path included, also passes three gates — each behind a body cap,
so a request declaring a `Content-Length` over its route's cap is a 413
whatever else is wrong with it (`crates/zzz_server/src/router.rs`):

- **Origin** — a request with an `Origin` must match `FUZ_ALLOWED_ORIGINS`
  (403 `forbidden_origin`), on the WebSocket upgrade too. A request without
  one passes (a non-browser client, or a same-origin `GET` such as a media
  element's `src`).
- **Host** — `Host` must be loopback (`localhost`, `127.0.0.0/8`, `[::1]`, at
  any port) or named by an allowed origin (403 `forbidden_host`). This stops
  DNS rebinding: a page that re-points its own domain at `127.0.0.1` talks to
  `zzzd` same-origin, sending no `Origin`, but its `Host` is its domain.
- **CORS simple requests** — a `POST` with no `Content-Type`, or a form or
  text one, is refused (415 `unsupported_content_type`). A browser sends those
  cross-origin without a preflight, and same-site ignores the port, so a page
  on another `localhost` port would carry the session cookie. Any other type
  makes the browser preflight first, and `zzzd` answers no preflight, so the
  request is never sent. JSON calls send `application/json` and byte uploads
  `application/octet-stream`.

`src/test/cross_backend/browser_gates.cross.test.ts` pins them.

`zzzd` can't tell which process serves an allowed origin — it trusts whatever
page is there. So the allowlist names only origins that are zzz's own:

- **Production** — `zzzd` serves the UI itself (`--static-dir`), so the
  allowed origins are its own, `http://localhost:<port>` and
  `http://127.0.0.1:<port>` (the CLI's default, and `.env.production.example`):
  the page comes from the process that checks the list. `zzzd` binds
  `127.0.0.1` only; a browser reaches it as `localhost` by falling back from
  `[::1]`. So the `localhost` name is `zzzd`'s only while nothing else listens
  on `[::1]` at that port: a process bound there is what the browser reaches
  first as `http://localhost:<port>`, an allowed origin, and it is sent the
  session cookie.
- **Development** — Vite serves the UI at `http://localhost:5460`, the one
  origin `.env.development.example` allows. `vite.config.ts` pins the port
  with `strictPort`, so Vite fails to start rather than move to a port `zzzd`
  refuses, and the port is zzz's own, not Vite's default — a default port is
  the one another project's dev server holds whenever zzz's doesn't, and a
  `zzzd` that allowed it would take that project's page for its UI. This makes
  the origin zzz's in practice, not by construction: any local process can
  bind `5460` while zzz's dev server is down. Only `localhost` is listed —
  Vite binds what that name resolves to, often `[::1]` alone, so
  `http://127.0.0.1:5460` may be another process's page. `vite preview` is
  pinned to `5461`, which is allowed only when listed.
  `src/test/cross_backend/dev_origins.cross.test.ts` runs a backend on the
  template's list.
- **Another origin** goes in `FUZ_ALLOWED_ORIGINS` (it replaces the list). A
  port wildcard (`http://localhost:*`) lets every page served on any local
  port act with the session, and a host wildcard (`https://*.example.com`)
  every page on a matching host, which the `Host` gate then answers to as
  well; `zzzd` refuses to boot on either unless `FUZ_ALLOW_ORIGIN_WILDCARDS=true`
  is set, which boots it with a warning for each, and refuses to boot on a
  malformed entry. A plain `http` origin that isn't loopback passes
  the gates but can't hold a session: the cookie is `Secure`, which a browser
  accepts only over `https` or on loopback.

## Capabilities

`Capabilities` (`capabilities.svelte.ts`) is a single Cell aggregating
hardcoded (deliberately non-extensible) `Capability<T>` statuses. The
`/capabilities` route is zzz's diagnostics + settings page: verify the
backend is reachable, see filesystem scope, check each provider's API-key
status, and control the WebSocket transport. In the static-only build (no
backend) every capability reads as unavailable — the "diminished
capabilities" deploy.

Population, per capability:

- `backend` — driven by `ping` (the ping action's frontend handlers forward
  to `capabilities.handle_ping_*`); keeps a rolling round-trip-time history.
  Once connected, a new ping keeps the connected status until it answers or
  fails, so periodic pings don't flicker it. A successful `session_load`
  re-pings a backend whose last ping failed (say at mount, while the daemon
  restarted), so it and the filesystem capability don't read unavailable for
  good
- `websocket` — `$derived` off the `Socket` wrapper's connection state; its
  panel is also a live control surface (connect/disconnect, heartbeat and
  reconnect tuning — the setters coerce and clamp input, and the heartbeat's
  receive timeout is at least twice its interval, so an idle socket isn't closed)
- `filesystem` — `$derived` off `zzz_dir`/`scoped_dirs` from `session_load`,
  gated on backend status; after a `session_load` fails (to load or to
  apply) it reads as failed with the error, and until a load succeeds its
  panel offers "retry now" (`load_session`) ahead of the next scheduled retry
- `providers` — one `ProviderCapability` per provider, `$derived` off
  `Frontend.provider_status`, populated by `session_load` and refreshed via
  `provider_load_status`. Provider keys are env-only
  (`SECRET_ANTHROPIC_API_KEY` / `SECRET_OPENAI_API_KEY` /
  `SECRET_GOOGLE_API_KEY`), so a key change lands on daemon restart rather
  than through an action

## Known Limitations

A line per limit, each with the doc that has the detail.

- **Domain state is in memory** — auth, accounts, and each account's saved
  workspaces are in PostgreSQL; the rest of the daemon's state (files,
  terminals, projects, jobs) is in memory, lost on a restart — a running
  transcription included, though the transcripts already written are
  files and stay. The frontend resyncs after every reconnect, a restart
  included (§ Reconnect resync); notifications sent while the socket was
  down aren't replayed, so terminal output from that window is missing
- **Page memory** — chats, prompts, terminal presets, and file drafts and
  histories are lost on reload (./files.md § Known limitations); tabs and
  layout resume from the saved workspace, the last save winning across
  windows (./workbench.md § Known limitations)
- **WebSocket auth** — at the upgrade only, with event-driven closes and
  no per-message revalidation; no batch JSON-RPC; `ActionPeer` itself has
  no auth awareness (./backend.md § Known Issues; the frontend's side is
  § Sockets and session rechecks)
- **Bearer auth soft-fails** — a bad token is no early error; the
  per-action check answers `unauthenticated` (./backend.md § Auth, item 4)
- **16 MiB messages, a 32 MiB outbound queue per socket** — an oversized
  request is refused cleanly before it's sent, and a client that falls the
  queue's budget behind is closed and resyncs (./backend.md § Known
  Issues → Message cap, Outbound queue)
- **Files** — files over 4 MiB or not UTF-8 are read-only; no persistent
  undo; symlinks are invisible; a compare is rendered whole
  (./files.md § Known limitations)
- **Projects, focus, and the filer** — focus is by hand, the watch budget
  can degrade to polling, change detection is by stat stamp, git's ignore
  rule has edge cases, and a big focused tree is a big reply
  (./projects.md § Known limitations)
- **Terminals** — output is paced by acks, every window holds every
  terminal, a terminal tab replays when its group shows again, and the
  emulator lacks scrollback scrolling, IME, and mouse reporting
  (./terminals.md § Known limitations)
- **Recording and transcription** — one recording per tab; transcription
  is batch and needs `ffmpeg`, whisper.cpp, and a model; video has no
  viewer (./media.md § Known limitations)
- **No git integration** beyond read-only repo status — no commit/push/pull
  from the UI
- **No MCP/A2A** — protocol support planned but not implemented
