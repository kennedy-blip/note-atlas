<script>
	import { onMount } from 'svelte';
	import { tweened } from 'svelte/motion';
	import { cubicOut } from 'svelte/easing';
	import { activePage, activeBlockId, workspaceReady } from '$lib/stores/workspace.js';
	import { openDrawer } from '$lib/stores/settings.js';
	import BlockEditor from '$lib/components/BlockEditor.svelte';

	let showIntro = true;
	const introOpacity = tweened(1, { duration: 360, easing: cubicOut });
	let introTimer = null;

	function dismissIntro() {
		if (!showIntro) return;
		clearTimeout(introTimer);
		introOpacity.set(0).then(() => {
			showIntro = false;
			// Focus first block immediately so caret is blinking inside ≤ 1.5s
			const firstBlk = $activePage?.blocks?.[0];
			if (firstBlk) activeBlockId.set(firstBlk.id);
		});
	}

	onMount(() => {
		if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('note_atlas_intro_seen') === '1') {
			showIntro = false;
			return;
		}
		if (typeof sessionStorage !== 'undefined') {
			sessionStorage.setItem('note_atlas_intro_seen', '1');
		}
		introTimer = setTimeout(dismissIntro, 1500);
		return () => clearTimeout(introTimer);
	});
</script>

<svelte:window on:keydown={() => showIntro && dismissIntro()} />

{#if showIntro}
	<!-- 1.5s skippable "ink-on-paper" intro -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		class="ink-intro"
		style={`opacity: ${$introOpacity};`}
		on:click={dismissIntro}
	>
		<div class="ink-card">
			<svg class="ink-nib" viewBox="0 0 180 64" width="180" height="64" aria-hidden="true">
				<path
					class="ink-stroke"
					d="M16 44 C42 12, 62 52, 92 22 C112 6, 136 46, 164 18"
					fill="none"
					stroke="var(--accent)"
					stroke-width="3.2"
					stroke-linecap="round"
				/>
			</svg>
			<div class="ink-title">NOTE-ATLAS</div>
			<div class="ink-sub">Local-First CRDT Knowledge Canvas · Tap or press any key to write</div>
		</div>
	</div>
{/if}

{#if $workspaceReady}
	<BlockEditor onOpenScanForBlock={() => openDrawer('gatekeeper')} />
{:else}
	<div class="boot-hint">Hydrating local-first vault...</div>
{/if}

<style>
	.ink-intro {
		position: fixed;
		inset: 0;
		z-index: 80;
		background: radial-gradient(circle at 50% 42%, rgba(110, 168, 255, 0.14), var(--bg) 70%);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}

	.ink-card {
		text-align: center;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
	}

	.ink-stroke {
		stroke-dasharray: 260;
		stroke-dashoffset: 260;
		animation: draw-ink 1.15s cubic-bezier(0.22, 1, 0.36, 1) forwards;
	}

	@keyframes draw-ink {
		to {
			stroke-dashoffset: 0;
		}
	}

	.ink-title {
		font-size: 26px;
		font-weight: 800;
		letter-spacing: 0.14em;
	}

	.ink-sub {
		font-size: 12.5px;
		color: var(--text-muted);
	}

	.boot-hint {
		padding: 36px;
		text-align: center;
		color: var(--text-muted);
	}
</style>
