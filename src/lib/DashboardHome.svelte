<script lang="ts">
	import { resolve } from '$app/paths';
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import ProviderLink from './ProviderLink.svelte';
	import PromptList from './PromptList.svelte';
	import ChatList from './ChatList.svelte';
	import ModelLink from './ModelLink.svelte';
	import { icon_add, icon_model, icon_provider } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from './Icon.svelte';
	import { to_nav_link_href } from './nav.ts';
	import { logo_zzz } from './logos.ts';
	import PageFooter from './PageFooter.svelte';

	const app = frontend_context.get();
</script>

<section class="row gap_xl5 mb_xl5">
	<div>
		<Svg data={logo_zzz} size="var(--icon_size_xl2)" class="mt_xl5" />
	</div>
	<div>
		<div class="row mt_xl5 mb_lg">
			<blockquote>nice web things for the tired 💤</blockquote>
		</div>
		<p>Zzz is a software garage for power users and devs.</p>
		<p>
			It's an early work in progress, see the <a href={resolve('/about')}>about page</a>.
		</p>
	</div>
</section>

<div class="p_lg">
	<section class="flex flex-wrap:wrap align-items:start gap_lg">
		<div class="panel p_md flex:1 width_atleast_sm" style:max-width="480px">
			<h3 class="mt_0 mb_lg flex align-items:center justify-content:space-between">
				<a class="font-weight:500 text_80" href={to_nav_link_href(app, 'chats', resolve('/chats'))}>
					chats
				</a>
				<button
					type="button"
					class="plain icon-button font_size_md"
					title="create new chat"
					onclick={() => {
						const chat = app.chats.add();
						void app.chats.navigate_to(chat.id);
					}}
				>
					<Icon data={icon_add} />
				</button>
			</h3>
			{#if app.chats.ordered_items.length}
				<ChatList />
			{:else}
				<div class="text-align:center p_md">
					<button
						type="button"
						class="palette_d"
						onclick={() => {
							const chat = app.chats.add();
							void app.chats.navigate_to(chat.id);
						}}
					>
						create your first chat
					</button>
				</div>
			{/if}
		</div>
		<div class="panel p_md flex:1 width_atleast_sm" style:max-width="480px">
			<h3 class="mt_0 mb_lg flex align-items:center justify-content:space-between">
				<a
					class="font-weight:500 text_80"
					href={to_nav_link_href(app, 'prompts', resolve('/prompts'))}
				>
					prompts
				</a>
				<button
					type="button"
					class="plain icon-button font_size_md"
					title="create new prompt"
					onclick={() => {
						const prompt = app.prompts.add();
						void app.prompts.navigate_to(prompt.id);
					}}
				>
					<Icon data={icon_add} />
				</button>
			</h3>
			{#if app.prompts.ordered_items.length}
				<PromptList />
			{:else}
				<div class="text-align:center p_md">
					<button
						type="button"
						onclick={() => {
							const prompt = app.prompts.add();
							void app.prompts.navigate_to(prompt.id);
						}}
					>
						create your first prompt
					</button>
				</div>
			{/if}
		</div>
		<div class="panel p_md flex:1 width_atleast_sm" style:max-width="480px">
			<div class="mb_lg">
				<a href={resolve('/providers')} class="text_80">
					<Icon data={icon_provider} />
					<h3 class="display:inline my_0">providers</h3>
				</a>
			</div>
			<div>
				<ul class="unstyled">
					{#each app.providers.items as provider (provider.name)}
						<li>
							<ProviderLink
								{provider}
								icon="logo"
								class="menuitem row justify-content:start gap_xs py_xs"
							/>
						</li>
					{:else}
						<p>no providers configured yet</p>
					{/each}
				</ul>
			</div>
		</div>
		<div class="panel p_md flex:1 width_atleast_sm" style:max-width="480px">
			<div class="mb_lg">
				<a href={resolve('/models')} class="text_80">
					<Icon data={icon_model} />
					<h3 class="display:inline my_0">models</h3>
				</a>
			</div>
			<div>
				<ul class="unstyled">
					{#each app.models.ordered_by_name as model (model.name)}
						<li>
							<ModelLink
								{model}
								icon="logo"
								class="menuitem row justify-content:start gap_xs py_xs"
							/>
						</li>
					{:else}
						<p>no models available yet</p>
					{/each}
				</ul>
			</div>
		</div>
	</section>
</div>

<PageFooter />
