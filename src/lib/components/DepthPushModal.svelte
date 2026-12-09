<script context="module">
	import { tweened } from 'svelte/motion';
	import { cubicOut } from 'svelte/easing';

	// Drives the Depth Push on L0/L2 layers beneath L3 modals:
	// 0 -> 1 over 380ms cubicOut -> scale(0.94), border-radius: 28px, blur(8px)
	export const depthPushProgress = tweened(0, { duration: 380, easing: cubicOut });
</script>

<script>
	import { onDestroy } from 'svelte';

	export let open = false;
	export let title = '';
	export let subtitle = '';
	export let maxWidth = '780px';
	export let onClose = () => {};

	$: depthPushProgress.set(open ? 1 : 0);

	onDestroy(() => {
		depthPushProgress.set(0);
	});

	function handleKeydown(e) {
		if (open && e.key === 'Escape') {
			e.stopPropagation();
			onClose();
		}
	}
</script>

<svelte:window on:keydown={handleKeydown} />

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
	<div
		class="depth-backdrop atlas-layer-modal no-print"
		role="dialog"
		tabindex="-1"
		aria-modal="true"
		aria-label={title}
		on:click|self={onClose}
	>
		<div class="depth-sheet glass-panel glass-specular" style={`max-width: ${maxWidth};`}>
			<header class="depth-header">
				<div>
					<h2 class="depth-title">{title}</h2>
					{#if subtitle}
						<p class="depth-sub">{subtitle}</p>
					{/if}
				</div>
				<button type="button" class="chip-btn" on:click={onClose} aria-label="Close modal">
					✕ Close
				</button>
			</header>
			<div class="depth-body">
				<slot />
			</div>
		</div>
	</div>
{/if}

<style>
	.depth-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(5, 8, 14, 0.56);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 18px;
	}

	.depth-sheet {
		width: 100%;
		max-height: min(86vh, 820px);
		border-radius: 22px;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		animation: depth-in 260ms cubic-bezier(0.22, 1, 0.36, 1);
	}

	@keyframes depth-in {
		from {
			opacity: 0;
			transform: translateY(18px) scale(0.97);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}

	.depth-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 14px 18px;
		border-bottom: 1px solid var(--border-hairline);
	}

	.depth-title {
		margin: 0;
		font-size: 16px;
		font-weight: 700;
	}

	.depth-sub {
		margin: 2px 0 0;
		font-size: 12px;
		color: var(--text-muted);
	}

	.depth-body {
		padding: 16px 18px;
		overflow-y: auto;
		flex: 1;
		min-height: 0;
	}
</style>
