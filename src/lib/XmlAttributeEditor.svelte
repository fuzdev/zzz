<script lang="ts">
	import type { OmitStrict } from '@fuzdev/fuz_util/types.ts';
	import ConfirmButton from '@fuzdev/fuz_ui/ConfirmButton.svelte';

	import type { XmlAttributeWithDefaults } from './xml.ts';

	const {
		attribute,
		dormant: dormant_prop,
		onupdate,
		onremove
	}: {
		attribute: XmlAttributeWithDefaults;
		dormant?: boolean | undefined;
		onupdate: (updates: Partial<OmitStrict<XmlAttributeWithDefaults, 'id'>>) => void;
		onremove: () => void;
	} = $props();

	const dormant = $derived(dormant_prop || !attribute.key);
</script>

<div class="flex gap_xs2 align-items:center" class:dormant_wrapper={!attribute.key}>
	<input
		class="plain sized_sm"
		class:dormant
		placeholder="key"
		value={attribute.key}
		oninput={(e) => onupdate({ key: e.currentTarget.value })}
	/>
	<input
		class="plain sized_sm"
		class:dormant
		placeholder="value"
		value={attribute.value}
		oninput={(e) => onupdate({ value: e.currentTarget.value })}
	/>
	<ConfirmButton
		onconfirm={onremove}
		title="remove attribute {attribute.key || ''}"
		class="plain sized_sm"
	/>
</div>
