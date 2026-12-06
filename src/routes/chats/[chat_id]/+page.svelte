<script lang="ts">
	import { parse_url_param_uuid } from '#lib/nav.ts';
	import { open_route_tab } from '#lib/route_tab.svelte.ts';

	const { params } = $props();

	// a param that isn't a chat's id opens nothing — the chat list shows in the sidebar
	open_route_tab(() => {
		const id = parse_url_param_uuid(params.chat_id);
		return id ? { kind: 'chat', id } : null;
	});
</script>
