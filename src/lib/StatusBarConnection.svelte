<!--
@component

The status bar's connection item: the socket's state. When the server closed this connection as
the account's oldest over the limit (`Socket.superseded`), which never reopens on its own, it adds
a button to reconnect.
-->
<script lang="ts">
	import { frontend_context } from './frontend.svelte.ts';

	const app = frontend_context.get();

	const SUPERSEDED_TITLE =
		'This account has too many connections open, so the server closed this one, the oldest. ' +
		'Live updates are paused until you reconnect, which closes the account’s oldest connection ' +
		'if it is still at the limit.';

	const connection = $derived.by(
		(): 'superseded' | 'connected' | 'connecting' | 'reconnecting' | 'offline' => {
			const { socket } = app;
			if (socket.superseded) return 'superseded';
			if (socket.connected) return 'connected';
			if (socket.is_reconnect_pending) return 'reconnecting';
			if (socket.status === 'pending') return 'connecting';
			return 'offline';
		}
	);

	const STATE_TEXT = {
		superseded: 'connection closed',
		connected: 'connected',
		connecting: 'connecting…',
		reconnecting: 'reconnecting…',
		offline: 'offline'
	} as const;
</script>

<span
	class="status-bar-item status-bar-fixed"
	class:color_c_60={connection === 'superseded'}
	role="status"
	title={connection === 'superseded' ? SUPERSEDED_TITLE : `live updates: ${STATE_TEXT[connection]}`}
>
	<span
		class="dot"
		class:live={connection === 'connected'}
		class:down={connection === 'superseded' || connection === 'offline'}
	></span>
	{STATE_TEXT[connection]}
</span>
{#if connection === 'superseded'}
	<button
		type="button"
		class="status-bar-item plain"
		title={SUPERSEDED_TITLE}
		onclick={() => app.socket.connect()}
	>
		reconnect
	</button>
{/if}

<style>
	.dot {
		flex-shrink: 0;
		width: var(--space_sm);
		height: var(--space_sm);
		border-radius: 50%;
		background-color: var(--text_50);
	}
	.dot.live {
		background-color: var(--palette_b_50);
	}
	.dot.down {
		background-color: var(--palette_c_50);
	}
</style>
