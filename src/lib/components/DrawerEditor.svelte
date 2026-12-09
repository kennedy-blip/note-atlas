<script>
	import { activeDrawer, assistPreset, ASSIST_PRESETS, setAssistPreset, pushToast } from '../stores/settings.js';
	import { activePage, updatePageMeta, activeBlockId, createNewPage } from '../stores/workspace.js';
	import { computeDocumentMetrics } from '../engines/zenWriter.js';

	const ACCENTS = ['#6ea8ff', '#7c6eff', '#3dd68c', '#f6b74b', '#ff7a59', '#ec4899'];

	$: page = $activePage;
	$: metrics = computeDocumentMetrics(page?.blocks || []);
	$: headings = (page?.blocks || []).filter((b) => ['h1', 'h2', 'h3'].includes(b.type));

	function create5kStressPage() {
		const blocks = [];
		for (let i = 0; i < 5000; i++) {
			blocks.push({
				type: i % 50 === 0 ? 'h2' : i % 10 === 0 ? 'todo' : 'paragraph',
				props: i % 10 === 0 ? { checked: i % 20 === 0 } : {},
				text: i % 50 === 0 ? `Section ${i / 50 + 1} — Windowed Block Benchmark` : `Windowed block #${i + 1}: smooth 60 FPS editing even at 5,000 blocks.`
			});
		}
		createNewPage({
			title: '5,000-Block 60 FPS Stress Test',
			icon: '⚡',
			accent: '#3dd68c',
			blocks
		});
		activeDrawer.set(null);
		pushToast('Created 5,000-block page with windowed virtualization!', 'ok');
	}
</script>

<div class="drawer-shell glass-panel glass-specular no-print">
	<header class="drawer-head">
		<strong>⚙ Writer Presets &amp; Page Controls</strong>
		<button type="button" class="chip-btn" on:click={() => activeDrawer.set(null)}>✕</button>
	</header>

	<div class="drawer-body">
		<section class="sec glass-panel">
			<div class="sec-title">Assist Presets (Live)</div>
			<div class="preset-list">
				{#each ASSIST_PRESETS as p}
					<button
						type="button"
						class="preset-btn"
						class:active={$assistPreset === p.id}
						on:click={() => setAssistPreset(p.id)}
					>
						<strong>{p.label}</strong>
						<span>{p.description}</span>
					</button>
				{/each}
			</div>
		</section>

		{#if page}
			<section class="sec glass-panel">
				<div class="sec-title">Page Telemetry &amp; GLSL Reactive Accent</div>
				<div class="telemetry-row">
					<span>{metrics.words} words</span>
					<span>·</span>
					<span>{page.blocks.length} blocks</span>
					<span>·</span>
					<span>~{metrics.readingMinutes} min read</span>
					<span>·</span>
					<span>{page.opCount || page.crdtOps?.length || 0} CRDT ops</span>
				</div>
				<div class="accent-row">
					{#each ACCENTS as hex}
						<button
							type="button"
							class="swatch"
							class:selected={page.accent === hex}
							style={`background: ${hex};`}
							aria-label={`Set page accent ${hex}`}
							on:click={() => updatePageMeta(page.id, 'accent', hex)}
						></button>
					{/each}
				</div>
			</section>

			<section class="sec glass-panel">
				<div class="sec-title">Document Outline ({headings.length})</div>
				{#if headings.length === 0}
					<div class="empty-txt">Add H1–H3 blocks to populate outline.</div>
				{:else}
					<div class="outline-list">
						{#each headings as h}
							<button
								type="button"
								class="chip-btn"
								on:click={() => activeBlockId.set(h.id)}
							>
								{h.type.toUpperCase()} · {h.text}
							</button>
						{/each}
					</div>
				{/if}
			</section>
		{/if}

		<section class="sec glass-panel">
			<div class="sec-title">Performance Stress Benchmark</div>
			<p class="empty-txt">Verify 60 FPS windowed rendering on a real 5,000-block CRDT page.</p>
			<button type="button" class="chip-btn active" on:click={create5kStressPage}>
				⚡ Generate 5,000-Block Test Page
			</button>
		</section>
	</div>
</div>

<style>
	.drawer-shell {
		position: fixed;
		right: 16px;
		top: 56px;
		bottom: 16px;
		width: min(440px, calc(100vw - 32px));
		border-radius: 20px;
		z-index: 40;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	.drawer-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 16px;
		border-bottom: 1px solid var(--border-hairline);
	}

	.drawer-body {
		flex: 1;
		overflow-y: auto;
		padding: 14px 16px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.sec {
		padding: 12px;
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.sec-title {
		font-size: 12px;
		font-weight: 700;
		color: var(--text-muted);
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}

	.preset-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.preset-btn {
		text-align: left;
		padding: 8px 10px;
		border-radius: 10px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		cursor: pointer;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.preset-btn.active {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.preset-btn span,
	.empty-txt {
		font-size: 11.5px;
		color: var(--text-muted);
		margin: 0;
	}

	.telemetry-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		font-size: 12px;
	}

	.accent-row {
		display: flex;
		gap: 8px;
	}

	.swatch {
		width: 24px;
		height: 24px;
		border-radius: 999px;
		border: 2px solid transparent;
		cursor: pointer;
	}

	.swatch.selected {
		border-color: #ffffff;
		transform: scale(1.12);
	}

	.outline-list {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
</style>
