<script lang="ts">
	// Test harness: `EditorTabListitem` under a `ContextmenuRoot`, so its menu opens.
	import ContextmenuRoot from '@fuzdev/fuz_ui/ContextmenuRoot.svelte';

	import EditorTabListitem from '#lib/EditorTabListitem.svelte';
	import type { EditorTab } from '#lib/editor_tab.svelte.ts';

	const { tab }: { tab: EditorTab } = $props();
</script>

<ContextmenuRoot>
	<EditorTabListitem {tab} onselect={() => {}} onclose={() => {}} onopen={() => {}} />
</ContextmenuRoot>
