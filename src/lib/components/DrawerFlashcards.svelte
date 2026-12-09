<script>
	import { activeDrawer } from '../stores/settings.js';
	import { currentRole, hasCapability, setRole } from '../stores/role.js';
	import {
		searchCorpus,
		recentSearches,
		selectPage,
		activeDatabaseId,
		activePage,
		activeBlockId,
		persistProfile
	} from '../stores/workspace.js';
	import { searchWorkspace, searchWithinPage } from '../engines/searchIndex.js';
	import ReviewDeck from './ReviewDeck.svelte';

	let tab = 'review'; // 'review' | 'search'
	let query = '';
	let kindFilter = 'all';
	let tagFilter = '';
	let afterDate = '';
	let pageFindQuery = '';

	$: canSrs = hasCapability($currentRole, 'flashcards');
	$: searchHits = searchWorkspace($searchCorpus, query, {
		kind: kindFilter,
		tag: tagFilter,
		afterDate
	});
	$: inPageHits = searchWithinPage($activePage, pageFindQuery);

	function recordRecent() {
		const q = query.trim();
		if (!q) return;
		recentSearches.update((arr) => [q, ...arr.filter((x) => x !== q)].slice(0, 8));
		persistProfile().catch(() => {});
	}

	function openHit(hit) {
		recordRecent();
		if (hit.kind === 'database' && hit.dbId) {
			activeDatabaseId.set(hit.dbId);
			activeDrawer.set('databases');
		} else if (hit.pageId) {
			selectPage(hit.pageId);
		}
	}
</script>

<div class="drawer-shell glass-panel glass-specular no-print">
	<header class="drawer-head">
		<div class="tabs">
			<button type="button" class="chip-btn" class:active={tab === 'review'} on:click={() => (tab = 'review')}>
				⚡ Flashcards (SM-2)
			</button>
			<button type="button" class="chip-btn" class:active={tab === 'search'} on:click={() => (tab = 'search')}>
				🔍 BM25 Search &amp; Filters
			</button>
		</div>
		<button type="button" class="chip-btn" on:click={() => activeDrawer.set(null)}>✕</button>
	</header>

	<div class="drawer-body">
		{#if tab === 'review'}
			{#if canSrs}
				<ReviewDeck />
			{:else}
				<div class="rbac-gate glass-panel">
					<h3>⚡ Spaced Repetition Flashcards (Pro Tier)</h3>
					<p>
						Standard tier includes unlimited notes, databases, backlinks, and Graph View.
						Switch to <strong>Pro</strong> or <strong>Admin</strong> to unlock SM-2 Flashcards SRS.
					</p>
					<button type="button" class="chip-btn active" on:click={() => setRole('pro')}>
						Switch to Pro Tier (Live)
					</button>
				</div>
			{/if}
		{:else}
			<div class="search-panel">
				<input
					type="search"
					class="search-in"
					placeholder="Instant offline BM25 + fuzzy search..."
					bind:value={query}
					on:keydown={(e) => e.key === 'Enter' && recordRecent()}
				/>

				<div class="filter-row">
					<select class="mini-sel" bind:value={kindFilter}>
						<option value="all">All Types</option>
						<option value="page">Pages</option>
						<option value="database">Databases</option>
						<option value="flashcard">Flashcards</option>
					</select>
					<input type="text" class="mini-sel" placeholder="#tag filter" bind:value={tagFilter} />
					<input type="date" class="mini-sel" bind:value={afterDate} title="Updated after date" />
				</div>

				<div class="recent-row">
					{#each $recentSearches as r}
						<button type="button" class="chip-btn" on:click={() => (query = r)}>↺ {r}</button>
					{/each}
				</div>

				<div class="hits-list">
					{#each searchHits as hit}
						<button type="button" class="hit-row glass-panel" on:click={() => openHit(hit)}>
							<div class="hit-top">
								<strong>{hit.title}</strong>
								<span class="hit-badge">{hit.kind} · {hit.score.toFixed(2)}</span>
							</div>
							<div class="hit-snip">{hit.snippet}</div>
						</button>
					{/each}
				</div>

				{#if $activePage}
					<div class="inpage-box glass-panel">
						<div class="inpage-head">Search inside "{$activePage.title}"</div>
						<input type="text" class="search-in" placeholder="Find block text in current page..." bind:value={pageFindQuery} />
						{#each inPageHits as h}
							<button
								type="button"
								class="chip-btn"
								on:click={() => activeBlockId.set(h.blockId)}
							>
								[{h.type}] {h.text.slice(0, 64)}
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.drawer-shell {
		position: fixed;
		right: 16px;
		top: 56px;
		bottom: 16px;
		width: min(680px, calc(100vw - 32px));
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

	.tabs {
		display: flex;
		gap: 6px;
	}

	.drawer-body {
		flex: 1;
		overflow-y: auto;
		padding: 14px 16px;
	}

	.rbac-gate {
		padding: 20px;
		border-radius: 16px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		align-items: flex-start;
	}

	.search-panel {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.search-in {
		width: 100%;
		padding: 8px 12px;
		border-radius: 12px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
	}

	.filter-row,
	.recent-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.mini-sel {
		padding: 4px 8px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-size: 12px;
	}

	.hits-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.hit-row {
		text-align: left;
		padding: 9px 11px;
		border-radius: 12px;
		cursor: pointer;
	}

	.hit-top {
		display: flex;
		justify-content: space-between;
		gap: 8px;
	}

	.hit-badge {
		font-size: 11px;
		color: var(--accent);
	}

	.hit-snip {
		font-size: 12px;
		color: var(--text-muted);
		margin-top: 3px;
	}

	.inpage-box {
		padding: 10px;
		border-radius: 12px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.inpage-head {
		font-size: 12px;
		font-weight: 700;
		color: var(--text-muted);
	}
</style>
