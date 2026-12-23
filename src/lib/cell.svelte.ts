import {
	parse,
	parse_or_throw,
	type AnySchema,
	type Infer,
	type InferInput,
	type SchemaNode,
	type SchemaResult
} from '@fuzdev/fuz_schema/schema.ts';
import { type Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { get_datetime_now, type Datetime } from './datetime.ts';
import type { Frontend } from './frontend.svelte.ts';
import {
	get_cell_schema_introspection,
	type CellSchemaIntrospection,
	type SchemaClassInfo,
	HANDLED,
	type CellValueDecoder
} from './cell_helpers.ts';
import type { SchemaKeys, CellJson } from './cell_types.ts';
import { format_datetime, format_short_date, format_time } from './time_helpers.ts';

// TODO improve types, especially casting

/**
 * What a cell is constructed with. `Cell` ignores any other option, so a subclass
 * can pass its whole options object to `super`.
 */
export interface CellOptions<TSchema extends AnySchema> {
	app: Frontend; // TODO needs to be generic
	json?: InferInput<TSchema>;
}

let global_cell_count = 0;

/**
 * The base class of the app's schema-driven reactive state: fields that are Svelte
 * runes, parsed from JSON and serialized back by a fuz_schema schema.
 *
 * A subclass declares the schema's fields as properties and calls `init`
 * at the end of its constructor. Until then its fields are unset. A field with no
 * property, or one that needs custom decoding, takes a decoder in `decoders`.
 *
 * A cell reads the json it was given without copying it, so don't mutate that object
 * after handing it to a cell.
 */
export abstract class Cell<TSchema extends AnySchema = AnySchema> implements CellJson {
	/**
	 * Counts up with each cell created in this page, for sorting by creation.
	 * Never changes, where `id` can. Not serialized.
	 */
	readonly cid = ++global_cell_count;

	// Base properties from CellJson
	id: Uuid = $state.raw()!;
	created: Datetime = $state.raw()!;
	updated: Datetime = $state.raw()!;

	// the `!` is needed for `$derived(` to work over `$derived.by(`
	readonly schema!: TSchema;

	readonly #introspection: CellSchemaIntrospection;

	get field_schemas(): ReadonlyMap<SchemaKeys<TSchema>, SchemaNode> {
		return this.#introspection.field_schemas;
	}
	get schema_keys(): ReadonlyArray<SchemaKeys<TSchema>> {
		return this.#introspection.schema_keys;
	}
	get field_schema_info(): ReadonlyMap<SchemaKeys<TSchema>, SchemaClassInfo | null> {
		return this.#introspection.field_schema_info;
	}

	readonly json: Infer<TSchema> = $derived(this.to_json());
	readonly json_serialized: string = $derived(JSON.stringify(this.json));
	// TODO maybe add a variant `json_serialized_pretty` or `_formatted`
	readonly json_parsed: SchemaResult<Infer<TSchema>> = $derived.by(() =>
		parse(this.schema, this.json)
	);

	// TODO needs to be generic so users can extend it
	readonly app: Frontend;

	/**
	 * Decoders for the fields that need custom decoding, set by the subclass before
	 * it calls `init`. A field with no property needs one that returns `HANDLED`.
	 */
	protected decoders: CellValueDecoder<TSchema> = {};

	readonly created_date: Date = $derived(new Date(this.created));
	readonly created_formatted_short_date: string = $derived(format_short_date(this.created_date));
	readonly created_formatted_datetime: string = $derived(format_datetime(this.created_date));
	readonly created_formatted_time: string = $derived(format_time(this.created_date));

	readonly updated_date: Date = $derived(new Date(this.updated));
	readonly updated_formatted_datetime: string = $derived(format_datetime(this.updated_date));
	readonly updated_formatted_time: string = $derived(format_time(this.updated_date));

	/** Stored only between construction and initialization. */
	#initial_json: InferInput<TSchema> | undefined;

	constructor(schema: TSchema, options: CellOptions<TSchema>) {
		this.schema = schema;
		this.#introspection = get_cell_schema_introspection(schema);
		this.app = options.app;
		this.#initial_json = options.json;

		// Don't auto-initialize here - wait for subclass to call init()
		// so its properties initialize and constructor runs
	}

	/**
	 * Applies `options.json`, or the schema's defaults without it, and registers
	 * the cell. Must be called at the end of the subclass's constructor: this
	 * class's own runs before the subclass's fields are initialized.
	 *
	 * @throws SchemaError when the JSON doesn't match the schema
	 */
	protected init(): void {
		// TODO maybe defer to callers, like the registry's instantiation, so subclasses need no init logic
		const initial_json = this.#initial_json;
		this.#initial_json = undefined;
		this.set_json(initial_json); // `set_json` parses with the schema, so this may be `undefined` and it's fine

		this.register();
	}

	/**
	 * Unregisters the cell from `app.cell_registry`. A subclass that holds more
	 * overrides it and calls `super.dispose()`.
	 */
	dispose(): void {
		this.unregister();

		// TODO handle disposing a subtree?

		// TODO any other cleanup needed? null out any references?
		// maybe things can register themselves to be tied to this cell's lifecycle
		// and we loop over those here?
	}

	/** Calls `dispose`, for a `using` declaration. */
	[Symbol.dispose](): void {
		this.dispose();
	}

	/** The `id` the cell registered with, which `id` can move from. `null` while it isn't registered. */
	#registered_id: Uuid | null = null;

	/** Adds the cell to `app.cell_registry`. `init` calls it. */
	protected register(): void {
		if (this.#registered_id !== null) {
			console.error(`Cell ${this.constructor.name} is already registered`);
			return;
		}

		this.app.cell_registry.add_cell(this);
		this.#registered_id = this.id;
	}

	/** Removes the cell from `app.cell_registry`. `dispose` calls it. */
	protected unregister(): void {
		const id = this.#registered_id;
		if (id === null) return;
		this.#registered_id = null;

		// a later cell with the same `id` may have replaced this one
		const { cell_registry } = this.app;
		if (cell_registry.all.get(id) === this) cell_registry.remove_cell(id);
	}

	/** The derived `json`, for `$state.snapshot` and `JSON.stringify`. */
	toJSON(): Infer<TSchema> {
		return this.json;
	}

	/**
	 * Encodes the cell's serializable state as JSON.
	 * Use the derived `cell.json` if you don't need a fresh copy.
	 *
	 * A schema key with a decoder but no property is virtual, and is left out
	 * here. A subclass that keeps its state elsewhere must encode it by
	 * overriding `to_json`, or `set_json(to_json())` resets it to its default.
	 */
	to_json(): Infer<TSchema> {
		const result = {} as Record<string, any>;

		for (const key of this.schema_keys) {
			if (key in this) {
				// We know the key exists in this instance, use index access with type assertion
				const value = (this as Record<string, unknown>)[key];
				result[key] = this.encode_property(value, key) as any;
			} else if (!(key in this.decoders)) {
				console.error(
					`Schema key "${key}" in ${this.constructor.name} has no property to encode or decoder`
				);
			}
		}

		return result as Infer<TSchema>;
	}

	/**
	 * Replaces the cell's state with `value`, parsed by its schema. A field left
	 * out takes its default, except that an `optional` one keeps its current
	 * value. `created` defaults to now, and `updated` to `created`.
	 *
	 * `id` is replaced too, by a new one when it's left out, but the cell stays
	 * under its old `id` in `app.cell_registry` and in any collection holding it.
	 * Pass the current `id` to keep it.
	 *
	 * @throws SchemaError when `value` doesn't match the schema, changing nothing
	 */
	set_json(value: InferInput<TSchema> | undefined): void {
		try {
			// Prepare the input by ensuring `created`/`updated` are in sync when using defaults
			let v = value as any;
			if (!v || !('created' in v) || !v.created) {
				v = { ...v };
				v.created = get_datetime_now();
			}
			if (!('updated' in v) || !v.updated) {
				if (v === value) {
					v = { ...v };
				}
				v.updated = v.created;
			}

			// Parse with schema to apply defaults and validation
			const parsed = parse_or_throw(this.schema, v);

			for (const key of this.schema_keys) {
				const parsed_value = (parsed as Record<string, any>)[key];
				this.assign_property(key, parsed_value);
			}
		} catch (error) {
			console.error(`error setting JSON for ${this.constructor.name}:`, error);
			throw error; // Re-throw so tests that expect errors will pass
		}
	}

	/**
	 * Updates only the properties in `partial_value`, skipping an `undefined` one.
	 * `created` without `updated` sets both. A key that isn't in the schema is
	 * skipped and logs an error.
	 *
	 * @throws SchemaError when a value doesn't match its field's schema, with the
	 * properties before it already updated
	 */
	set_json_partial(partial_value: Partial<InferInput<TSchema>>): void {
		if (!partial_value || typeof partial_value !== 'object') return;

		try {
			let v = partial_value as any;

			// Special handling for `created`/`updated` synchronization
			if ('created' in v && !('updated' in v)) {
				v = { ...v };
				v.updated = v.created;
			}

			// Directly process each property in the partial update
			for (const key of Object.keys(v) as Array<SchemaKeys<TSchema>>) {
				// Skip empty properties
				if (v[key] === undefined) continue;

				// Get the field schema for this property
				const field_schema = this.field_schemas.get(key);
				if (!field_schema) {
					console.error(`Schema key "${key}" not found in schema for ${this.constructor.name}`);
					continue;
				}

				// Parse the individual value through its field schema
				try {
					const parsed_value = parse_or_throw(field_schema, v[key]);

					// Assign the parsed property
					this.assign_property(key, parsed_value);
				} catch (field_error) {
					console.error(
						`Error parsing property "${key}" for ${this.constructor.name}:`,
						field_error
					);
					throw field_error;
				}
			}
		} catch (error) {
			console.error(`error in partial update for ${this.constructor.name}:`, error);
			throw error;
		}
	}

	/**
	 * Encodes one property's value for `to_json`, by default its `$state.snapshot`,
	 * which uses a nested cell's `toJSON`. Override it to encode a value another way.
	 */
	encode_property(value: unknown, _key: string): unknown {
		return $state.snapshot(value);
	}

	/**
	 * The default decoding of a parsed value: a field whose schema names a cell
	 * class (`cell_class_name`) becomes an instance of it, and an array of such a
	 * schema an array of instances. Any other value is returned as it is, and so is
	 * one whose class isn't registered, logging an error.
	 */
	decode_property<K extends SchemaKeys<TSchema>>(value: unknown, key: K): any {
		const schema_info = this.field_schema_info.get(key);
		if (!schema_info) return value;

		// Handle arrays of cells
		if (schema_info.is_array && Array.isArray(value)) {
			if (schema_info.element_class) {
				return value.map((item) => {
					const instance = this.#instantiate_class(schema_info.element_class, item);
					// Return the item if instantiation returns null
					return instance !== null ? instance : item;
				});
			}
			return value;
		}

		// Handle individual cell
		if (schema_info.class_name && value && typeof value === 'object') {
			const instance = this.#instantiate_class(schema_info.class_name, value);
			// Return the original value if instantiation returns null
			return instance !== null ? instance : value;
		}

		return value;
	}

	/**
	 * Assigns one parsed value to its property, decoded by the key's decoder in
	 * `decoders`, or by `decode_property` without one or when it returns
	 * `undefined`. Logs an error and assigns nothing when the key has neither a
	 * property nor a decoder, or has no property and its decoder didn't return
	 * `HANDLED`.
	 */
	protected assign_property(key: SchemaKeys<TSchema>, value: unknown): void {
		// 1. Check if we have a property and decoder for this key
		const has_property = key in this;
		const has_decoder = key in this.decoders;

		// 2. If we don't have a property or decoder, log an error and bail
		if (!has_property && !has_decoder) {
			console.error(
				`Schema key "${key}" in ${this.constructor.name} has no matching property or decoder. ` +
					`Consider adding the property or a decoder.`
			);
			return;
		}

		// 3. Try to use the decoder if available
		if (has_decoder) {
			const decoder = (this.decoders as Record<string, any>)[key];
			if (decoder) {
				const decoded = decoder(value);

				// 3a. If decoder returns HANDLED, it signals complete handling (short circuit)
				if (decoded === HANDLED) {
					return;
				}

				// 3b. If decoder returns a defined value AND we have a property, assign it
				// Note: this allows null values to be assigned
				if (decoded !== undefined && has_property) {
					(this as any)[key] = decoded;
					return;
				}

				// 3c. If decoder returns undefined, fall through to standard decoding

				// 3d. If we don't have a property but have a decoder that didn't return HANDLED,
				// that's an error - virtual properties MUST be explicitly handled
				if (!has_property) {
					console.error(
						`Decoder for schema property "${key}" in ${this.constructor.name} didn't return HANDLED. ` +
							`Virtual properties (not present on class) must explicitly return HANDLED.`
					);
					return;
				}
			}
		}

		// 4. Use standard decoding if we have a property and value
		if (has_property && value !== undefined) {
			const decoded = this.decode_property(value, key);
			(this as any)[key] = decoded;
		}
	}

	/**
	 * Creates a cell of the same class from this one's JSON, with the fields of
	 * `json` over it. The clone has a new `id` unless `json` gives one, and keeps
	 * `created` and `updated`.
	 *
	 * @param options - extra options for the subclass's constructor; `app` and `json` here are ignored
	 * @throws Error when the clone can't be constructed, as when `json` doesn't match the schema
	 */
	clone(json?: InferInput<TSchema>, options?: CellOptions<TSchema>): this {
		const constructor = this.constructor as new (options: CellOptions<TSchema>) => this;

		const { id: _, ...current_json } = this.json;

		try {
			return new constructor({
				...options,
				app: this.app,
				json: structuredClone(json ? { ...current_json, ...json } : current_json)
			});
		} catch (error) {
			console.error(`failed to clone instance of ${constructor.name}:`, error);
			throw new Error(`failed to clone: ${error.message}`);
		}
	}

	#instantiate_class(class_name: string | undefined, json: unknown, options?: object): unknown {
		if (!class_name) {
			console.error('No class name provided for instantiation');
			return null;
		}

		const instance = this.app.cell_registry.maybe_instantiate(class_name as any, json, options);
		if (!instance) console.error(`failed to instantiate ${class_name}`);
		return instance;
	}
}
