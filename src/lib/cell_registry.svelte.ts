import type { ClassConstructor } from '@fuzdev/fuz_util/types.ts';
import type { InferInput } from '@fuzdev/fuz_schema/schema.ts';
import { DEV } from 'esm-env';
import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

import type { Cell } from './cell.svelte.ts';
import type { Frontend } from './frontend.svelte.ts';
import type { CellRegistryMap } from './cell_classes.ts';

export class ClassNotRegisteredError extends Error {
	readonly class_name: string;
	readonly available_classes: Array<string>;

	constructor(class_name: string, available_classes: Array<string>, options?: ErrorOptions) {
		const message = `Class "${class_name}" is not registered. Available classes: ${available_classes.join(', ')}`;
		super(message, options);
		this.name = 'ClassNotRegisteredError';
		this.class_name = class_name;
		this.available_classes = available_classes;
	}
}

// TODO doesn't justify its weight yet - the goal is instantiating every cell from JSON, for a fully snapshottable UI
/**
 * The app's cell classes by name, to instantiate a cell from JSON, and its
 * cells by `id`.
 */
export class CellRegistry {
	readonly app: Frontend;

	readonly #constructors: Map<string, ClassConstructor<Cell>> = new Map();

	// a getter, not a `$derived`, which would never update: `#constructors` isn't reactive
	get class_names(): Array<string> {
		return Array.from(this.#constructors.keys());
	}

	// TODO maybe make this a reactive SvelteMap?
	/**
	 * Cells by the `id` each had when it registered. Of two with the same `id`, the
	 * later one is kept. Not reactive.
	 */
	readonly all: Map<Uuid, Cell> = new Map();

	constructor(app: Frontend) {
		this.app = app;
	}

	/**
	 * Registers a cell class under `class_name`, the name schemas refer to it by
	 * (their `cell_class_name` meta). It replaces a class already registered under
	 * that name, logging an error in development.
	 */
	register(class_name: string, constructor: ClassConstructor<Cell>): void {
		if (DEV && this.#constructors.has(class_name)) {
			console.error(`Class "${class_name}" is already registered, overwriting.`);
		}
		this.#constructors.set(class_name, constructor);
	}

	/** @returns whether the class was registered */
	unregister(class_name: string): boolean {
		if (DEV && !this.#constructors.has(class_name)) {
			console.error(`Cannot unregister "${class_name}": class not found in registry`);
		}
		return this.#constructors.delete(class_name);
	}

	/**
	 * Creates a cell of the class registered as `class_name`, or returns `null` when
	 * there is none, logging an error in development.
	 *
	 * @throws SchemaError when `json` doesn't match the class's schema
	 */
	maybe_instantiate<K extends keyof CellRegistryMap>(
		class_name: K,
		json?: CellRegistryMap[K] extends Cell<infer TSchema> ? InferInput<TSchema> : never,
		options?: object
	): CellRegistryMap[K] | null {
		const constructor = this.#constructors.get(class_name);
		if (!constructor) {
			if (DEV) {
				console.error(
					`Class "${class_name}" is not registered. Available classes: ${this.class_names.join(', ')}`
				);
			}
			return null;
		}

		return new constructor({ ...options, app: this.app, json }) as CellRegistryMap[K];
	}

	/**
	 * Create an instance of a registered cell class by name.
	 *
	 * @throws ClassNotRegisteredError when no class is registered as `class_name`
	 */
	instantiate<K extends keyof CellRegistryMap>(
		class_name: K,
		json?: CellRegistryMap[K] extends Cell<infer TSchema> ? InferInput<TSchema> : never,
		options?: object
	): CellRegistryMap[K] {
		const constructor = this.#constructors.get(class_name);
		if (!constructor) {
			throw new ClassNotRegisteredError(class_name, this.class_names);
		}

		return new constructor({ ...options, app: this.app, json }) as CellRegistryMap[K];
	}

	add_cell(cell: Cell<any>): void {
		if (DEV && this.all.has(cell.id)) {
			console.error(
				cell === this.all.get(cell.id)
					? `registry already has this cell instance: ${cell.id}`
					: `registry already has a different cell instance with this id: ${cell.id}`,
				cell.toJSON(),
				this.all.get(cell.id)?.toJSON()
			);
		}
		this.all.set(cell.id, cell);
	}

	remove_cell(id: Uuid): void {
		if (DEV && !this.all.has(id)) {
			console.error(`cell not found in registry: ${id}`);
		}
		this.all.delete(id);
	}
}
