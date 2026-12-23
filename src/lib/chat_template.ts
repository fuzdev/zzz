import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

// TODO @many refactor with db

/** A named set of models to create a chat with, a thread for each. */
export interface ChatTemplate {
	id: Uuid;
	name: string;
	model_names: Array<string>;
}
