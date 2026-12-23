import {
	object,
	type AnySchema,
	type Infer,
	type InferInput,
	type SchemaEntries
} from '@fuzdev/fuz_schema/schema.ts';
import { meta } from '@fuzdev/fuz_schema/meta.ts';
import { UuidWithDefault } from '@fuzdev/fuz_app/primitive_schemas.ts';

import { DatetimeNow } from './datetime.ts';

declare module '@fuzdev/fuz_schema/meta.ts' {
	interface SchemaMeta {
		/** The name of the registered `Cell` class that a value of this schema instantiates. */
		cell_class_name?: string;
	}
}

export type SchemaKeys<T extends AnySchema> = keyof Infer<T> & string;

export type SchemaValue<T extends AnySchema, K extends SchemaKeys<T>> = Infer<T>[K];

/** Base schema that defines common properties for all cells. */
export const CellJson = object({
	id: UuidWithDefault,
	created: DatetimeNow,
	/** Defaults to now here, and to `created` in `Cell.set_json`. */
	updated: DatetimeNow
});
export type CellJson = Infer<typeof CellJson>;
export type CellJsonInput = InferInput<typeof CellJson>;

/**
 * The entries of a cell schema: `CellJson`'s, then `T`'s, a key of `T`
 * replacing `CellJson`'s.
 */
export type CellJsonEntries<T extends SchemaEntries> = Omit<typeof CellJson.def, keyof T> & T;

/**
 * Creates a cell's schema: an `object` of `CellJson`'s entries and `entries`
 * (`CellJsonEntries`), with `cell_class_name` metadata.
 *
 * @param cell_class_name - the class a value instantiates, by its key in `cell_classes.ts`
 */
export const cell_json_schema = <T extends SchemaEntries>(
	entries: T,
	cell_class_name: string
): ReturnType<typeof object<CellJsonEntries<T>>> =>
	meta(object<CellJsonEntries<T>>({ ...CellJson.def, ...entries }), { cell_class_name });
