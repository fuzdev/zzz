<script lang="ts">
	import { parse_url_param_uuid } from '#lib/nav.ts';
	import { open_route_tab } from '#lib/route_tab.svelte.ts';

	const { params } = $props();

	// a param that isn't a prompt's id opens the prompts tab
	open_route_tab(() => {
		const id = parse_url_param_uuid(params.prompt_id);
		return id ? { kind: 'view', view: 'prompts', id } : { kind: 'view', view: 'prompts' };
	});
</script>
