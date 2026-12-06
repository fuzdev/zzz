<script lang="ts">
	import DashboardModel from '#lib/DashboardModel.svelte';

	const { params } = $props();
</script>

<DashboardModel name={params.slug} />
