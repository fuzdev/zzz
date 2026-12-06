<script lang="ts">
	import DashboardProvider from '#lib/DashboardProvider.svelte';

	const { params } = $props();
</script>

<DashboardProvider name={params.slug} />
