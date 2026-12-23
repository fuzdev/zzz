/**
 * One frame pane's size as `Dashboard` lays it out — the workspace's size,
 * a splitter's drag preview over it, and what the pane renders at.
 *
 * @module
 */

export class PaneSizing {
	/** The size of the splitter's drag under way, `null` outside one. */
	preview: number | null = $state.raw(null);

	/** What the pane renders at, bound from its element — `0` before layout. */
	rendered: number = $state.raw(0);

	readonly #get_size: () => number;

	/** The size the pane is laid out at: the drag's preview, else the workspace's. */
	readonly size: number = $derived.by(() => this.preview ?? this.#get_size());

	/**
	 * The size the splitter works from, so a key or a drag moves what's shown:
	 * the workspace's, or the rendered size when that's smaller, as a narrow
	 * window's CSS cap makes it. Before layout it's the workspace's.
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
