/**
 * One frame pane's size as `Dashboard` lays it out — the workspace's size,
 * a splitter's drag preview over it, and what the pane renders at.
 *
 * @module
 */

export class PaneSizing {
	/** A splitter's drag shows its size here before it ends in one `pane_resize`. */
	preview: number | null = $state.raw(null);

	/** What the pane renders at, bound from its element — `0` before layout. */
	rendered: number = $state.raw(0);

	readonly #get_size: () => number;

	/** The size the pane is laid out at: the drag's preview, else the workspace's. */
	readonly size: number = $derived.by(() => this.preview ?? this.#get_size());

	/**
	 * The size the splitter works from: what's on screen, which a narrow
	 * window holds under the workspace's size (the CSS cap), so a key or a
	 * drag moves what's shown — the workspace's size before layout.
	 */
	readonly splitter_size: number = $derived.by(() => {
		const size = this.#get_size();
		return this.rendered ? Math.min(size, this.rendered) : size;
	});

	/** @param get_size - reads the pane's size in the workspace, reactively */
	constructor(get_size: () => number) {
		this.#get_size = get_size;
	}
}
