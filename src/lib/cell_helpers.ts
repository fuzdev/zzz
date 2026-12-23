import type { AnySchema, Infer, SchemaKind, SchemaNode } from '@fuzdev/fuz_schema/schema.ts';
import {
	get_schema_entries,
	resolve_schema_meta,
	unwrap_schema
} from '@fuzdev/fuz_schema/introspect.ts';

/** What a decoder returns when it took in the value itself, so `Cell` assigns nothing. */
export const HANDLED = Symbol('HANDLED_BY_PARSER');

export const FILE_SHORT_DATE_FORMAT = 'MMM d, p';
export const FILE_DATETIME_FORMAT = 'MMM d, yyyy h:mm:ss a';
export const FILE_TIME_FORMAT = 'HH:mm:ss';

/** How `Cell` decodes a field, read from the field's schema. */
export interface SchemaClassInfo {
	/** The `kind` of the schema under its wrappers. */
	kind: SchemaKind;
	is_array: boolean;
	/** The cell class a value instantiates. Never set for an array. */
	class_name?: string;
	/** The cell class each element of an array instantiates. */
	element_class?: string;
}

/** `CellValueDecoder` without `HANDLED`. */
export type ValueParser<
	TSchema extends AnySchema,
	TKey extends keyof Infer<TSchema> = keyof Infer<TSchema>
> = {
	[K in TKey]?: (value: unknown) => Infer<TSchema>[K] | undefined;
};

/**
 * Decoders for a cell's fields, by key. Each returns the value to assign,
 * `undefined` for the default decoding, or `HANDLED`.
 */
export type CellValueDecoder<
	TSchema extends AnySchema,
	TKey extends keyof Infer<TSchema> = keyof Infer<TSchema>
> = {
	[K in TKey]?: (value: unknown) => Infer<TSchema>[K] | undefined | typeof HANDLED;
};

/**
 * Creates the decoder for a property that holds a collection of cells. An array
 * value replaces the collection's contents — `clear`, then `add` for each
 * element — and any other value leaves the collection unchanged. It always
 * returns `HANDLED`, so the property is never assigned the raw JSON.
 *
 * @param clear - empties the collection, disposing the items it owns
 * @param add - creates and adds the item for one element's JSON
 */
export const create_collection_decoder =
	// `any`, not a `TJson` generic — an unannotated `(json) => ...` gives `TJson`
	// no inference site, so it'd be `unknown` and every call site would need annotating
	(clear: () => void, add: (json: any) => unknown) =>
		(value: unknown): typeof HANDLED => {
			if (Array.isArray(value)) {
				clear();
				for (const json of value) {
					add(json);
				}
			}
			return HANDLED;
		};

/**
 * Reads how to decode a field from its schema, `null` only without a schema.
 *
 * An array under the field's wrappers (`optional`, `nullable`, the defaults,
 * a `pipe`'s first schema, `lazy`) reports the `cell_class_name` of its
 * element. Otherwise `class_name` is the `cell_class_name` on the outermost
 * layer of the field that has one.
 */
export const get_schema_class_info = (
	schema: AnySchema | null | undefined
): SchemaClassInfo | null => {
	if (!schema) return null;

	// Unwrap to get the core schema
	const unwrapped = unwrap_schema(schema);

	if (unwrapped.kind === 'array') {
		return {
			kind: 'array',
			is_array: true,
			element_class: resolve_schema_meta(unwrapped.def, 'cell_class_name')
		};
	}

	const class_name = resolve_schema_meta(schema, 'cell_class_name');
	if (class_name) {
		return { kind: unwrapped.kind, class_name, is_array: false };
	}

	return { kind: unwrapped.kind, is_array: false };
};

/**
 * What `Cell` reads from its schema: the field schemas, their keys in order,
 * and each field's `SchemaClassInfo`. Shared by every cell of a schema,
 * so never mutate it.
 */
export interface CellSchemaIntrospection {
	field_schemas: ReadonlyMap<string, SchemaNode>;
	schema_keys: ReadonlyArray<string>;
	field_schema_info: ReadonlyMap<string, SchemaClassInfo | null>;
}

const cell_schema_introspections: WeakMap<AnySchema, CellSchemaIntrospection> = new WeakMap();

/** Gets the `CellSchemaIntrospection` of `schema`, computed once per schema object. */
export const get_cell_schema_introspection = (schema: AnySchema): CellSchemaIntrospection => {
	let introspection = cell_schema_introspections.get(schema);
	if (!introspection) {
		const field_schemas: Map<string, SchemaNode> = new Map(
			Object.entries(get_schema_entries(schema) ?? {})
		);
		const schema_keys = Array.from(field_schemas.keys());
		const field_schema_info: Map<string, SchemaClassInfo | null> = new Map(
			schema_keys.map((key) => [key, get_schema_class_info(field_schemas.get(key))])
		);
		introspection = { field_schemas, schema_keys, field_schema_info };
		cell_schema_introspections.set(schema, introspection);
	}
	return introspection;
};
