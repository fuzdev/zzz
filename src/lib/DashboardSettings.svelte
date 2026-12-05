<script lang="ts">
	import { icon_settings } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from './Icon.svelte';
	import Settings from './Settings.svelte';
	import { frontend_context } from './frontend.svelte.ts';
	import { to_keymap_labels } from './keymap.ts';
	import DashboardHeader from './DashboardHeader.svelte';
	import TimeWidget from './TimeWidget.svelte';
	import Footer from './Footer.svelte';

	const app = frontend_context.get();

	// TODO display capabilities (like what APIs are available, including remote server (off when deployed statically), local DB (could be disconnected, websockets?))
	// TODO display database info/explorer
</script>

<div class="p_lg">
	<DashboardHeader>
		{#snippet header()}
			<h1><Icon data={icon_settings} /> system settings</h1>
		{/snippet}
		<TimeWidget value={app.time.now} />
	</DashboardHeader>
	<section class="width_atmost_md">
		<Settings />

		<div class="mt_lg">
			<h3>ui</h3>
			<div class="my_md">
				<label class="row">
					<input
						type="checkbox"
						checked={app.workspace.show_nav}
						onchange={(e) => app.intents.nav_toggle({ show: e.currentTarget.checked })}
						aria-label="show the nav"
					/>
					show the nav <code class="ml_md">[{to_keymap_labels('nav_toggle').join(' or ')}]</code>
				</label>
			</div>
			<!-- TODO idk <div class="my_md">
				<label class="row">
					<input
						type="checkbox"
						bind:checked={app.ui.show_main_dialog}
						aria-label="show main dialog"
					/>
					show main dialog
				</label>
			</div> -->
		</div>

		<div class="mt_lg">
			<h3>chats</h3>
			<div class="my_md">
				<label class="row">
					<input type="checkbox" bind:checked={app.chats.autoname_across_providers} /> name chats
					across providers
				</label>
			</div>
			<p>
				New chats are named by <code>{app.bots.namerbot}</code> from their first exchange.
				Unchecked, an exchange is sent to it only from a thread on its own provider, so a chat with
				no such thread keeps its default name until you rename it.
			</p>
		</div>
	</section>
	<section class="mb_xl7 flex justify-content:center">
		<Footer />
	</section>
</div>
