<script>
	import { spring } from 'svelte/motion';
	import { activeDrawer, openDrawer } from '../stores/settings.js';
	import { currentTheme } from '../stores/theme.js';

	let expanded = false;

	const BUBBLES = [
		{ id: 'databases', label: 'DB & Views', short: '⊞', dx: -6, dy: -74 },
		{ id: 'graph', label: 'Graph & Links', short: '🕸', dx: -66, dy: -62 },
		{ id: 'flashcards', label: 'Flashcards', short: '⚡', dx: -102, dy: -16 },
		{ id: 'collab', label: 'Collab & Zen', short: '✦', dx: -94, dy: 44 },
		{ id: 'gatekeeper', label: 'Vault & APK', short: '📱', dx: -44, dy: 82 }
	];

	// Hooke's law spring mapping in svelte/motion:
	//   stiffness (0.12) <-> Hooke spring constant k (restoring acceleration F = -k * dx)
	//   damping   (0.55) <-> Viscous damping factor c (velocity attenuation F_d = -c * v)
	const bubblePos = BUBBLES.map(() =>
		spring({ x: 0, y: 0 }, { stiffness: 0.12, damping: 0.55 })
	);
	const orbScale = spring(1, { stiffness: 0.25, damping: 0.5 });

	const pos0 = bubblePos[0];
	const pos1 = bubblePos[1];
	const pos2 = bubblePos[2];
	const pos3 = bubblePos[3];
	const pos4 = bubblePos[4];

	$: coords = [$pos0, $pos1, $pos2, $pos3, $pos4];
	$: isEco = $currentTheme === 'eco';

	function setExpanded(next) {
		expanded = next;
		BUBBLES.forEach((b, i) => {
			bubblePos[i].set(expanded ? { x: b.dx, y: b.dy } : { x: 0, y: 0 });
		});
		orbScale.set(expanded ? 0.92 : 1);
	}

	function toggleOrb() {
		setExpanded(!expanded);
	}

	function selectBubble(id) {
		openDrawer(id);
		setExpanded(false);
	}
</script>

<div class="gooey-dock no-print" role="navigation" aria-label="Module Orb">
	<!-- Gooey liquid metaball layer -->
	<div class="gooey-blobs" class:gooey-active={!isEco}>
		{#each BUBBLES as b, idx}
			<div
				class="blob-bubble"
				class:active={$activeDrawer === b.id}
				style={`transform: translate(${coords[idx].x}px, ${coords[idx].y}px) scale(${expanded ? 1 : 0.45}); opacity: ${expanded ? 1 : 0};`}
			></div>
		{/each}
		<div class="blob-main" style={`transform: scale(${$orbScale});`}></div>
	</div>

	<!-- Crisp interactive hit targets aligned to spring coordinates -->
	{#each BUBBLES as b, idx}
		<button
			type="button"
			class="orb-bubble-btn"
			class:open={expanded}
			class:active={$activeDrawer === b.id}
			style={`transform: translate(${coords[idx].x}px, ${coords[idx].y}px); pointer-events: ${expanded ? 'auto' : 'none'}; opacity: ${expanded ? 1 : 0};`}
			title={b.label}
			aria-label={b.label}
			on:click={() => selectBubble(b.id)}
		>
			<span class="orb-icon">{b.short}</span>
			<span class="orb-tip">{b.label}</span>
		</button>
	{/each}

	<button
		type="button"
		class="orb-trigger"
		aria-expanded={expanded}
		aria-label="Toggle Note-Atlas Module Orb"
		title="Modules: Databases, Graph, Flashcards, Collab/Zen, Vault/APK"
		on:click={toggleOrb}
	>
		<span class="orb-core-glyph">{expanded ? '✕' : '◈'}</span>
	</button>
</div>

<style>
	.gooey-dock {
		position: fixed;
		right: 26px;
		bottom: 92px;
		width: 52px;
		height: 52px;
		z-index: 36;
		user-select: none;
	}

	.gooey-blobs {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}

	.gooey-blobs.gooey-active {
		filter: url(#gooey);
	}

	.blob-main,
	.blob-bubble {
		position: absolute;
		inset: 0;
		border-radius: 999px;
		background: var(--accent);
	}

	.blob-bubble {
		inset: 4px;
		background: color-mix(in srgb, var(--accent) 85%, #ffffff 15%);
	}

	.blob-bubble.active {
		background: var(--ok);
	}

	.orb-trigger,
	.orb-bubble-btn {
		position: absolute;
		inset: 0;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.25);
		background: transparent;
		color: #080b12;
		font-weight: 700;
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}

	.orb-trigger {
		z-index: 3;
		box-shadow: 0 10px 28px var(--accent-glow);
	}

	.orb-core-glyph {
		font-size: 20px;
		line-height: 1;
	}

	.orb-bubble-btn {
		inset: 4px;
		z-index: 2;
		transition: opacity 150ms ease;
	}

	.orb-icon {
		font-size: 15px;
		line-height: 1;
	}

	.orb-tip {
		position: absolute;
		right: 52px;
		padding: 3px 8px;
		border-radius: 8px;
		background: var(--surface-strong);
		border: 1px solid var(--border-hairline);
		color: var(--text);
		font-size: 11px;
		font-weight: 600;
		white-space: nowrap;
		opacity: 0;
		pointer-events: none;
		transition: opacity 120ms ease;
	}

	.orb-bubble-btn:hover .orb-tip,
	.orb-bubble-btn:focus-visible .orb-tip {
		opacity: 1;
	}
</style>
