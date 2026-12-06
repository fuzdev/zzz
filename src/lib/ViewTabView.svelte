<script lang="ts">
	import Alert from '@fuzdev/fuz_ui/Alert.svelte';
	import type { Uuid } from '@fuzdev/fuz_app/primitive_schemas.ts';

	import type { ViewTabAddress } from './action_specs.ts';
	import type { EditorTab } from './editor_tab.svelte.ts';
	import DashboardActions from './DashboardActions.svelte';
	import DashboardCapabilities from './DashboardCapabilities.svelte';
	import DashboardHome from './DashboardHome.svelte';
	import DashboardJobs from './DashboardJobs.svelte';
	import DashboardModel from './DashboardModel.svelte';
	import DashboardModels from './DashboardModels.svelte';
	import DashboardProjects from './DashboardProjects.svelte';
	import DashboardPrompts from './DashboardPrompts.svelte';
	import DashboardProvider from './DashboardProvider.svelte';
	import DashboardProviders from './DashboardProviders.svelte';
	import DashboardRecordings from './DashboardRecordings.svelte';
	import DashboardSettings from './DashboardSettings.svelte';
	import PageFooter from './PageFooter.svelte';
	import { to_view_tab_id_error } from './views.ts';

	/**
	 * A view tab's body (`EDITOR_TAB_VIEWS.view`): the view's page, and for
	 * one by `id`, its thing's.
	 */
	const { address }: { tab: EditorTab; address: ViewTabAddress } = $props();

	const { view, id } = $derived(address);

	// `tab_open` refuses a bad id, so this is a guard for a tab made another way
	const id_error = $derived(to_view_tab_id_error(address));
</script>

<div class="view-tab">
	{#if id_error !== null}
		<Alert status="error">{id_error}</Alert>
	{:else if view === 'home'}
		<DashboardHome />
	{:else if view === 'actions'}
		<DashboardActions />
	{:else if view === 'capabilities'}
		<DashboardCapabilities />
	{:else if view === 'jobs'}
		<DashboardJobs />
	{:else if view === 'models'}
		{#if id === undefined}
			<DashboardModels />
			<PageFooter />
		{:else}
			<DashboardModel name={id} />
		{/if}
	{:else if view === 'projects'}
		<DashboardProjects />
	{:else if view === 'prompts'}
		<DashboardPrompts prompt_id={id as Uuid | undefined} />
	{:else if view === 'providers'}
		{#if id === undefined}
			<DashboardProviders />
			<PageFooter />
		{:else}
			<DashboardProvider name={id} />
		{/if}
	{:else if view === 'recordings'}
		<DashboardRecordings />
	{:else if view === 'settings'}
		<DashboardSettings />
	{:else}
		<!-- a view added to `EditorViewName` without a branch here -->
		<Alert status="error">no page for the {view} view</Alert>
	{/if}
</div>

<style>
	.view-tab {
		height: 100%;
		overflow: auto;
	}
</style>
