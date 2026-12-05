<script lang="ts">
	// Test harness: mounts `TerminalPanel` under test emulator deps.
	import { untrack } from 'svelte';

	import TerminalPanel from '#lib/TerminalPanel.svelte';
	import {
		fuz_terminal_deps_context,
		type FuzTerminalDeps
	} from '#lib/fuz_terminal/fuz_terminal_deps.ts';

	const { deps }: { deps: FuzTerminalDeps } = $props();

	fuz_terminal_deps_context.set(untrack(() => deps));
</script>

<TerminalPanel />
