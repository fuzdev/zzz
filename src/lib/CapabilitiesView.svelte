<script lang="ts">
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';

	import { logo_zzz } from '@fuzdev/fuz_ui/logos.ts';
	import CapabilityWebsocket from './CapabilityWebsocket.svelte';
	import CapabilityFilesystem from './CapabilityFilesystem.svelte';
	import ProviderLogo from './ProviderLogo.svelte';
	import { icon_backend, icon_connect, icon_directory } from '@fuzdev/fuz_ui/icons.ts';
	import CapabilityProvider from './CapabilityProvider.svelte';
	import CapabilityBackend from './CapabilityBackend.svelte';
	import CapabilitySystem from './CapabilitySystem.svelte';

	// TODO add ping button that forces websocket transport
</script>

<div class="width_atmost_md">
	<section>
		<section class="mb_xl12">
			<h2><Icon data={icon_backend} /> backend</h2>
			<CapabilityBackend />
		</section>
		<section class="mb_xl12">
			<h2><Icon data={icon_directory} /> backend filesystem</h2>
			<CapabilityFilesystem />
		</section>
		<section class="mb_xl12">
			<h2><Icon data={icon_connect} /> backend websocket</h2>
			<p>
				Websockets are an optional transport that's preferred by default. Zzz currently relies on
				websockets for pushed updates like filesystem changes -- SSE will be supported as an option
				in the future.
			</p>
			<CapabilityWebsocket />
		</section>
		<section class="mb_xl12">
			<h2><ProviderLogo name="claude" /> Claude</h2>
			<CapabilityProvider provider_name="claude" />
		</section>
		<section class="mb_xl12">
			<h2><ProviderLogo name="chatgpt" /> ChatGPT</h2>
			<CapabilityProvider provider_name="chatgpt" />
		</section>
		<section class="mb_xl12">
			<h2><ProviderLogo name="gemini" /> Gemini</h2>
			<CapabilityProvider provider_name="gemini" />
		</section>
		<section class="mb_xl12">
			<h2>
				<Svg data={logo_zzz} size="var(--icon_size_sm)" fill="currentColor" inline /> system
			</h2>
			<CapabilitySystem />
		</section>
	</section>
</div>
