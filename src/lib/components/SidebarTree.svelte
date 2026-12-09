<script>
	import { spring } from 'svelte/motion';
	import {
		pagesStore,
		activePageId,
		workspaceSlots,
		activeWorkspaceId,
		selectPage,
		createNewPage,
		togglePageFavorite,
		trashPage,
		restorePage,
		purgePage,
		addWorkspaceSlot
	} from '../stores/workspace.js';
	import { sidebarOpen, toggleSidebar, openDrawer, openModal } from '../stores/settings.js';
	import { currentRole, roleMeta } from '../stores/role.js';

	let showTrash = false;
	let newSlotName = '';

	// Spring-animated sidebar width (0 <-> 256px)
	const widthSpring = spring($sidebarOpen ? 256 : 0, { stiffness: 0.22, damping: 0.72 });
	$: widthSpring.set($sidebarOpen ? 256 : 0);

	$: wsPages = $pagesStore.filter((p) => (p.workspaceId || 'ws-main') === $activeWorkspaceId);
	$: activePages = wsPages.filter((p) => !p.trashed);
	$: favorites = activePages.filter((p) => p.favorite);
	$: trashedPages = wsPages.filter((p) => p.trashed);
	$: rootPages = activePages.filter(
		(p) => !p.parentId || !activePages.some((parent) => parent.id === p.parentId)
	);

	function childrenOf(parentId) {
		return activePages.filter((p) => p.parentId === parentId);
	}

	async function handleAddSlot() {
		const created = await addWorkspaceSlot(newSlotName.trim() || undefined);
		if (created) newSlotName = '';
	}
</script>

{#if $widthSpring > 2}
	<aside
		class="atlas-sidebar glass-panel no-print"
		style={`width: ${$widthSpring}px; min-width: ${$widthSpring}px; opacity: ${Math.min(1, $widthSpring / 180)};`}
		aria-label="Workspace pages sidebar"
	>
		<div class="sidebar-inner">
			<!-- Workspace Slots -->
			<div class="sb-section">
				<div class="sb-label-row">
					<span class="sb-label">Workspaces ({$workspaceSlots.length}/{$roleMeta.maxWorkspaces === Infinity ? '∞' : $roleMeta.maxWorkspaces})</span>
					<button type="button" class="icon-mini" on:click={() => toggleSidebar(false)} title="Collapse sidebar">✕</button>
				</div>
				<div class="ws-pills">
					{#each $workspaceSlots as ws}
						<button
							type="button"
							class="chip-btn"
							class:active={$activeWorkspaceId === ws.id}
							on:click={() => activeWorkspaceId.set(ws.id)}
						>
							{ws.icon} {ws.name}
						</button>
					{/each}
				</div>
				<div class="ws-add-row">
					<input
						type="text"
						class="mini-input"
						placeholder="New slot..."
						bind:value={newSlotName}
						on:keydown={(e) => e.key === 'Enter' && handleAddSlot()}
					/>
					<button type="button" class="chip-btn" on:click={handleAddSlot}>+ Slot</button>
				</div>
			</div>

			<!-- Quick Tools -->
			<div class="sb-actions">
				<button type="button" class="chip-btn primary-chip" on:click={() => createNewPage({ title: 'Untitled Note' })}>
					+ New Page
				</button>
				<button type="button" class="chip-btn" on:click={() => openModal('command')}>⌘K Search</button>
				<button type="button" class="chip-btn" on:click={() => openDrawer('databases')}>📋 Templates</button>
				<button type="button" class="chip-btn" on:click={() => openDrawer('settings')}>⚙ Presets</button>
			</div>

			<!-- Favorites -->
			{#if favorites.length > 0}
				<div class="sb-section">
					<div class="sb-label">Favorites</div>
					{#each favorites as fav}
						<button
							type="button"
							class="page-row"
							class:active={$activePageId === fav.id}
							on:click={() => selectPage(fav.id)}
						>
							<span class="pg-ico">{fav.icon}</span>
							<span class="pg-title">{fav.title || 'Untitled'}</span>
						</button>
					{/each}
				</div>
			{/if}

			<!-- Nested Page Tree -->
			<div class="sb-section sb-tree">
				<div class="sb-label">Pages</div>
				{#each rootPages as pg}
					<div class="tree-group">
						<div class="page-row" class:active={$activePageId === pg.id}>
							<button type="button" class="page-select" on:click={() => selectPage(pg.id)}>
								<span class="pg-ico">{pg.icon}</span>
								<span class="pg-title">{pg.title || 'Untitled'}</span>
							</button>
							<div class="row-tools">
								<button
									type="button"
									class="icon-mini"
									title="Add nested subpage"
									on:click={() => createNewPage({ title: 'Subpage', parentId: pg.id })}
								>+</button>
								<button
									type="button"
									class="icon-mini"
									title={pg.favorite ? 'Unfavorite' : 'Favorite'}
									on:click={() => togglePageFavorite(pg.id)}
								>{pg.favorite ? '★' : '☆'}</button>
								<button
									type="button"
									class="icon-mini"
									title="Move to Trash"
									on:click={() => trashPage(pg.id)}
								>🗑</button>
							</div>
						</div>

						{#each childrenOf(pg.id) as child}
							<div class="page-row nested" class:active={$activePageId === child.id}>
								<button type="button" class="page-select" on:click={() => selectPage(child.id)}>
									<span class="pg-ico">↳ {child.icon}</span>
									<span class="pg-title">{child.title || 'Untitled'}</span>
								</button>
								<button
									type="button"
									class="icon-mini"
									title="Move to Trash"
									on:click={() => trashPage(child.id)}
								>🗑</button>
							</div>
						{/each}
					</div>
				{/each}
			</div>

			<!-- Trash & Restore -->
			<div class="sb-section sb-footer">
				<button type="button" class="chip-btn" on:click={() => (showTrash = !showTrash)}>
					🗑 Trash ({trashedPages.length})
				</button>
				{#if showTrash && trashedPages.length > 0}
					<div class="trash-list">
						{#each trashedPages as tp}
							<div class="trash-item">
								<span class="pg-title">{tp.title}</span>
								<button type="button" class="icon-mini" on:click={() => restorePage(tp.id)} title="Restore">↺</button>
								<button type="button" class="icon-mini" on:click={() => purgePage(tp.id)} title="Delete forever">✕</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</aside>
{/if}

<style>
	.atlas-sidebar {
		height: 100%;
		overflow: hidden;
		border-right: 1px solid var(--border-hairline);
		border-radius: 0;
		z-index: 25;
	}

	.sidebar-inner {
		width: 256px;
		height: 100%;
		display: flex;
		flex-direction: column;
		padding: 12px 10px;
		gap: 12px;
		overflow-y: auto;
	}

	.sb-section {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.sb-label-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.sb-label {
		font-size: 11px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-faint);
	}

	.ws-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.ws-add-row {
		display: flex;
		gap: 4px;
		margin-top: 2px;
	}

	.mini-input {
		flex: 1;
		min-width: 0;
		padding: 4px 8px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-size: 12px;
	}

	.sb-actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}

	.primary-chip {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.sb-tree {
		flex: 1;
	}

	.page-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
		padding: 4px 6px;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		width: 100%;
		text-align: left;
		cursor: pointer;
	}

	.page-row:hover {
		background: var(--surface-subtle);
	}

	.page-row.active {
		background: var(--accent-soft);
		border-color: var(--border-hairline);
	}

	.page-row.nested {
		padding-left: 18px;
	}

	.page-select {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6px;
		background: transparent;
		border: none;
		padding: 2px 0;
		cursor: pointer;
		text-align: left;
	}

	.pg-ico {
		font-size: 13px;
		flex-shrink: 0;
	}

	.pg-title {
		font-size: 13px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.row-tools {
		display: flex;
		gap: 2px;
		opacity: 0.7;
	}

	.icon-mini {
		border: none;
		background: transparent;
		padding: 2px 4px;
		border-radius: 5px;
		cursor: pointer;
		font-size: 11px;
		color: var(--text-muted);
	}

	.icon-mini:hover {
		background: var(--surface-subtle);
		color: var(--text);
	}

	.trash-list {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-top: 4px;
	}

	.trash-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
		padding: 4px 6px;
		border-radius: 6px;
		background: var(--surface-subtle);
		font-size: 12px;
	}
</style>
