<script lang="ts">
	import CopyToClipboard from '@fuzdev/fuz_ui/CopyToClipboard.svelte';

	import Icon from '@fuzdev/fuz_ui/Icon.svelte';

	import { get_icon_for_action_kind } from './action_icons.ts';
	import type { Action } from './action.svelte.ts';
	import {
		ACTION_ERROR_MESSAGE_TRUNCATED_KEY,
		ACTION_PAYLOAD_BUDGET,
		action_event_data_has_omitted_payload
	} from './action_helpers.ts';

	const {
		action
	}: {
		action: Action;
	} = $props();

	// TODO this is all hacky, just proof of concept stuff

	const payload_omitted = $derived(
		!!action.action_event_data && action_event_data_has_omitted_payload(action.action_event_data)
	);
</script>

<div class="mb_md">
	<h3 class="mt_md">
		<Icon data={get_icon_for_action_kind(action.kind)} />
		{action.method}
	</h3>
	<table>
		<tbody class="font_family_mono">
			<tr>
				<td>id</td>
				<td>{action.id}</td>
			</tr>
			<tr>
				<td>created</td>
				<td>
					{action.created_formatted_datetime}
					{action.created_formatted_time}
				</td>
			</tr>
			{#if action.updated_formatted_datetime !== action.created_formatted_datetime}
				<tr>
					<td>updated</td>
					<td>
						{action.updated_formatted_datetime}
						{action.updated_formatted_time}
					</td>
				</tr>
			{/if}
			<tr>
				<td>kind</td>
				<td>{action.kind}</td>
			</tr>
			{#if payload_omitted}
				<tr>
					<td>payloads</td>
					<td>
						payloads over {ACTION_PAYLOAD_BUDGET} characters of JSON aren't kept (marked
						<code>zzz_payload_omitted</code> below), and longer error messages are truncated (marked
						<code>{ACTION_ERROR_MESSAGE_TRUNCATED_KEY}</code>)
					</td>
				</tr>
			{/if}
			{#if action.action_event_data?.error}
				<tr>
					<td>error</td>
					<td class="font_family_mono color_c_60">
						{JSON.stringify(action.action_event_data.error)}
					</td>
				</tr>
			{/if}
		</tbody>
	</table>
</div>

<div class="flex gap_md mb_sm">
	<CopyToClipboard text={JSON.stringify(action.json, null, 2)} class="plain" />
</div>
<pre
	class="font_family_mono font_size_sm white-space:pre-wrap word-break:break-word p_sm width:100%">{JSON.stringify(
		action.json,
		null,
		2
	)}</pre>
