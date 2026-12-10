<script lang="ts">
	import Svg from '@fuzdev/fuz_ui/Svg.svelte';

	import { frontend_context } from './frontend.svelte.ts';
	import { to_view_href } from './location.ts';
	import ProviderLink from './ProviderLink.svelte';
	import PromptList from './PromptList.svelte';
	import ChatList from './ChatList.svelte';
	import ModelLink from './ModelLink.svelte';
	import { icon_add, icon_model, icon_provider } from '@fuzdev/fuz_ui/icons.ts';
	import Icon from '@fuzdev/fuz_ui/Icon.svelte';
	import { logo_zzz } from '@fuzdev/fuz_ui/logos.ts';
	import PageFooter from './PageFooter.svelte';
	import { create_sidebar_link_onclick, create_view_link_onclick } from './nav.ts';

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
			It's an early work in progress, see the
			<a href={to_view_href(app, 'about')} onclick={create_view_link_onclick(app, 'about')}>
				about page
			</a>.
		</p>
	</div>
</section>

<div class="p_lg">
	<section class="flex flex-wrap:wrap align-items:start gap_lg">
		<div class="panel p_md flex:1 width_atleast_sm" style:max-width="480px">
			<h3 class="mt_0 mb_lg flex align-items:center justify-content:space-between">
				<a
					class="font-weight:500 text_80"
					href={to_view_href(app, 'chats')}
					onclick={create_sidebar_link_onclick(app, 'chats')}
				>
					chats
				</a>
				<button
					type="button"
					class="plain icon-button font_size_md"
					title="create new chat"
					onclick={() => {
						app.chats.add(undefined, true);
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
							app.chats.add(undefined, true);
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
					href={to_view_href(app, 'prompts')}
					onclick={create_view_link_onclick(app, 'prompts')}
				>
					prompts
				</a>
				<button
					type="button"
					class="plain icon-button font_size_md"
					title="create new prompt"
					onclick={() => {
						app.prompts.show(app.prompts.add().id, true);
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
							app.prompts.show(app.prompts.add().id, true);
						}}
					>
						create your first prompt
					</button>
				</div>
			{/if}
		</div>
		<div class="panel p_md flex:1 width_atleast_sm" style:max-width="480px">
			<div class="mb_lg">
				<a
					href={to_view_href(app, 'providers')}
					class="text_80"
					onclick={create_view_link_onclick(app, 'providers')}
				>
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
				<a
					href={to_view_href(app, 'models')}
					class="text_80"
					onclick={create_view_link_onclick(app, 'models')}
				>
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
