<script>
	import {
		pagesStore,
		activePage,
		knowledgeGraph,
		selectPage,
		updateBlockText
	} from '../stores/workspace.js';
	import { computeBacklinksForPage, convertMentionToWikilink } from '../engines/backlinks.js';
	import { pushToast } from '../stores/settings.js';
	import SquishCard from './SquishCard.svelte';

	$: page = $activePage;
	$: info = computeBacklinksForPage(page, $pagesStore, $knowledgeGraph);

	function oneTapLink(item) {
		if (!page) return;
		const srcPage = $pagesStore.find((p) => p.id === item.sourcePageId);
		const blk = srcPage?.blocks.find((b) => b.id === item.blockId);
		if (!srcPage || !blk) return;
		const updated = convertMentionToWikilink(blk.text || '', page.title || '');
		updateBlockText(srcPage.id, blk.id, updated);
		pushToast(`Linked [[${page.title}]] inside "${srcPage.title}"`, 'ok');
	}
</script>

{#if page}
	<div class="bl-panel">
		<section class="bl-sec">
			<h4>🔗 Linked Mentions ({info.linked.length})</h4>
			{#if info.linked.length === 0}
				<div class="bl-empty">No pages link to "{page.title}" yet.</div>
			{:else}
				{#each info.linked as item}
					<SquishCard as="button" onClick={() => selectPage(item.sourcePageId)}>
						<div class="bl-card">
							<strong>{item.sourceTitle}</strong>
							<div class="bl-excerpt">{item.excerpt}</div>
						</div>
					</SquishCard>
				{/each}
			{/if}
		</section>

		<section class="bl-sec">
			<h4>✨ Unlinked Mentions ({info.unlinked.length})</h4>
			{#if info.unlinked.length === 0}
				<div class="bl-empty">No unlinked mentions detected.</div>
			{:else}
				{#each info.unlinked as item}
					<div class="bl-unlinked glass-panel">
						<div class="bl-u-info">
							<button type="button" class="u-title" on:click={() => selectPage(item.sourcePageId)}>
								{item.sourceTitle}
							</button>
							<div class="bl-reason">{item.reason}</div>
							<div class="bl-excerpt">{item.excerpt}</div>
						</div>
						<button type="button" class="chip-btn active" on:click={() => oneTapLink(item)}>
							+ Link
						</button>
					</div>
				{/each}
			{/if}
		</section>

		<section class="bl-sec">
			<h4>🧭 Related Notes (PageRank + Ego-Network)</h4>
			{#if info.related.length === 0}
				<div class="bl-empty">Add wikilinks or tags to surface related notes.</div>
			{:else}
				<div class="related-grid">
					{#each info.related as rel}
						<button type="button" class="chip-btn" on:click={() => selectPage(rel.id)}>
							{rel.title} · {(rel.score * 100).toFixed(0)}%
						</button>
					{/each}
				</div>
			{/if}
		</section>
	</div>
{/if}

<style>
	.bl-panel {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.bl-sec {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.bl-sec h4 {
		margin: 0;
		font-size: 12.5px;
		color: var(--text-muted);
	}

	.bl-empty {
		font-size: 12px;
		color: var(--text-faint);
	}

	.bl-card {
		padding: 8px 10px;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.bl-excerpt {
		font-size: 11.5px;
		color: var(--text-muted);
	}

	.bl-unlinked {
		padding: 8px 10px;
		border-radius: 12px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.bl-u-info {
		min-width: 0;
		flex: 1;
	}

	.u-title {
		border: none;
		background: transparent;
		font-weight: 700;
		cursor: pointer;
		padding: 0;
		color: var(--accent);
	}

	.bl-reason {
		font-size: 10.5px;
		color: var(--ok);
	}

	.related-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
</style>
