<script>
	import { activeDrawer } from '../stores/settings.js';
	import { knowledgeGraph, selectPage, activePage } from '../stores/workspace.js';
	import GraphView from './GraphView.svelte';
	import BacklinksPanel from './BacklinksPanel.svelte';

	let localOnly = false;
	let highlightOrphans = true;

	$: orphans = $knowledgeGraph.nodes.filter((n) => n.isOrphan);
</script>

<div class="drawer-shell glass-panel glass-specular no-print">
	<header class="drawer-head">
		<div class="head-left">
			<strong>🕸 Knowledge Graph &amp; Backlinks</strong>
			<button type="button" class="chip-btn" class:active={!localOnly} on:click={() => (localOnly = false)}>
				Global
			</button>
			<button type="button" class="chip-btn" class:active={localOnly} on:click={() => (localOnly = true)}>
				Local ({$activePage?.title?.slice(0, 14) || 'Page'})
			</button>
			<button type="button" class="chip-btn" class:active={highlightOrphans} on:click={() => (highlightOrphans = !highlightOrphans)}>
				Orphans ({orphans.length})
			</button>
		</div>
		<button type="button" class="chip-btn" on:click={() => activeDrawer.set(null)}>✕</button>
	</header>

	<div class="drawer-body">
		<GraphView {localOnly} {highlightOrphans} />

		{#if highlightOrphans && orphans.length > 0}
			<div class="orphan-strip glass-panel">
				<span>🏝 Orphan Pages:</span>
				{#each orphans as orph}
					<button type="button" class="chip-btn" on:click={() => selectPage(orph.id)}>
						{orph.title}
					</button>
				{/each}
			</div>
		{/if}

		<BacklinksPanel />
	</div>
</div>

<style>
	.drawer-shell {
		position: fixed;
		right: 16px;
		top: 56px;
		bottom: 16px;
		width: min(760px, calc(100vw - 32px));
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
		gap: 8px;
		padding: 12px 16px;
		border-bottom: 1px solid var(--border-hairline);
	}

	.head-left {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.drawer-body {
		flex: 1;
		overflow-y: auto;
		padding: 14px 16px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.orphan-strip {
		padding: 8px 10px;
		border-radius: 12px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: 12px;
	}
</style>
