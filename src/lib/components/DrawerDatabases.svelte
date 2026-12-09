<script>
	import {
		databasesStore,
		activeDatabaseId,
		activePage,
		saveDatabase,
		convertCurrentPageBlocksToDatabase,
		customTemplatesStore,
		governedOverrides,
		instantiateTemplate,
		savePageAsTemplate,
		toggleTemplateLock,
		deleteTemplate,
		saveVersionSnapshot,
		restoreVersionSnapshot
	} from '../stores/workspace.js';
	import { BUILTIN_TEMPLATES } from '../engines/templateEngine.js';
	import { currentRole, hasCapability } from '../stores/role.js';
	import { activeDrawer } from '../stores/settings.js';
	import DatabaseView from './DatabaseView.svelte';
	import SquishCard from './SquishCard.svelte';

	let tab = 'databases'; // 'databases' | 'templates' | 'history'
	let customTplName = '';
	let newDbTitle = '';
	let snapshotLabel = '';

	$: activeDb = $databasesStore.find((d) => d.id === $activeDatabaseId) || $databasesStore[0] || null;
	$: canGov = hasCapability($currentRole, 'template_governance');
	$: canFullHistory = hasCapability($currentRole, 'full_history');

	$: allTemplates = [
		...BUILTIN_TEMPLATES.filter((t) => !$governedOverrides[t.id]?.deleted).map((t) => ({
			...t,
			locked: $governedOverrides[t.id]?.locked ?? t.locked
		})),
		...$customTemplatesStore
	];

	async function createFreshDb() {
		const id = `db-${Date.now().toString(36)}`;
		await saveDatabase({
			id,
			title: newDbTitle.trim() || 'New Knowledge Database',
			icon: '⊞',
			activeView: 'table',
			groupByPropId: 'status',
			datePropId: 'due',
			filters: [],
			sorts: [],
			properties: [
				{ id: 'title', name: 'Name', type: 'text' },
				{
					id: 'status',
					name: 'Status',
					type: 'select',
					options: [
						{ label: 'Backlog', color: '#64748b' },
						{ label: 'In Progress', color: '#f59e0b' },
						{ label: 'Done', color: '#10b981' }
					]
				},
				{ id: 'due', name: 'Due', type: 'date' },
				{ id: 'days_left', name: 'Days Left', type: 'formula', formula: 'prop("Due") - now()' }
			],
			rows: [
				{ id: `r-${Date.now().toString(36)}`, cells: { title: 'Sample Item', status: 'In Progress', due: '2026-12-16' } }
			]
		});
		newDbTitle = '';
	}
</script>

<div class="drawer-shell glass-panel glass-specular no-print">
	<header class="drawer-head">
		<div class="drawer-tabs">
			<button type="button" class="chip-btn" class:active={tab === 'databases'} on:click={() => (tab = 'databases')}>
				⊞ Databases ({$databasesStore.length})
			</button>
			<button type="button" class="chip-btn" class:active={tab === 'templates'} on:click={() => (tab = 'templates')}>
				📋 Templates ({allTemplates.length})
			</button>
			<button type="button" class="chip-btn" class:active={tab === 'history'} on:click={() => (tab = 'history')}>
				🕒 History ({$activePage?.versions?.length || 0})
			</button>
		</div>
		<button type="button" class="chip-btn" on:click={() => activeDrawer.set(null)}>✕</button>
	</header>

	<div class="drawer-body">
		{#if tab === 'databases'}
			<div class="db-selector-row">
				{#each $databasesStore as db}
					<button
						type="button"
						class="chip-btn"
						class:active={$activeDatabaseId === db.id}
						on:click={() => activeDatabaseId.set(db.id)}
					>
						{db.icon} {db.title}
					</button>
				{/each}
				<div class="db-create">
					<input type="text" class="mini-in" placeholder="New database..." bind:value={newDbTitle} />
					<button type="button" class="chip-btn active" on:click={createFreshDb}>+ New DB</button>
					{#if $activePage}
						<button type="button" class="chip-btn" on:click={() => convertCurrentPageBlocksToDatabase($activePage.id)}>
							↺ From Page
						</button>
					{/if}
				</div>
			</div>

			{#if activeDb}
				<DatabaseView db={activeDb} />
			{/if}

		{:else if tab === 'templates'}
			{#if $activePage}
				<div class="save-tpl-row glass-panel">
					<input type="text" class="mini-in" placeholder="Save current page as template..." bind:value={customTplName} />
					<button
						type="button"
						class="chip-btn active"
						on:click={() => {
							savePageAsTemplate($activePage, customTplName.trim() || undefined);
							customTplName = '';
						}}
					>
						+ Save Current Page
					</button>
				</div>
			{/if}

			<div class="tpl-grid">
				{#each allTemplates as tpl}
					<SquishCard clickable={false}>
						<div class="tpl-card">
							<div class="tpl-top">
								<span class="tpl-ico">{tpl.icon}</span>
								<div>
									<strong>{tpl.name}</strong>
									<div class="tpl-cat">{tpl.category} · {tpl.blocks.length} blocks {tpl.createDatabase ? '+ DB' : ''}</div>
								</div>
								{#if tpl.locked}
									<span class="lock-badge">🔒 Governed</span>
								{/if}
							</div>
							<div class="tpl-actions">
								<button
									type="button"
									class="chip-btn active"
									on:click={() => {
										instantiateTemplate(tpl);
										activeDrawer.set(null);
									}}
								>
									✦ Use Template
								</button>
								{#if canGov}
									<button type="button" class="chip-btn" on:click={() => toggleTemplateLock(tpl.id)}>
										{tpl.locked ? 'Unlock' : 'Lock'}
									</button>
									<button type="button" class="chip-btn" on:click={() => deleteTemplate(tpl.id)}>🗑</button>
								{/if}
							</div>
						</div>
					</SquishCard>
				{/each}
			</div>

		{:else}
			{#if $activePage}
				<div class="hist-top">
					<span class="hist-note">
						Tier depth: {canFullHistory ? 'Full CRDT History (50 checkpoints)' : 'Standard Preview (last 5 · Pro unlocks full depth)'}
					</span>
					<div class="hist-form">
						<input type="text" class="mini-in" placeholder="Snapshot label..." bind:value={snapshotLabel} />
						<button
							type="button"
							class="chip-btn active"
							on:click={() => {
								saveVersionSnapshot($activePage.id, snapshotLabel.trim() || 'Manual Checkpoint');
								snapshotLabel = '';
							}}
						>
							+ Save Snapshot
						</button>
					</div>
				</div>

				<div class="hist-list">
					{#each $activePage.versions || [] as ver}
						<div class="hist-item glass-panel">
							<div>
								<strong>{ver.label}</strong>
								<div class="hist-meta">
									{new Date(ver.timestamp).toLocaleString()} · {ver.blocks?.length || 0} blocks · SHA {String(ver.hash || '').slice(0, 10)}
								</div>
							</div>
							<button
								type="button"
								class="chip-btn"
								on:click={() => restoreVersionSnapshot($activePage.id, ver.id)}
							>
								↺ Restore
							</button>
						</div>
					{/each}
				</div>
			{/if}
		{/if}
	</div>
</div>

<style>
	.drawer-shell {
		position: fixed;
		right: 16px;
		top: 56px;
		bottom: 16px;
		width: min(920px, calc(100vw - 32px));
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
		gap: 10px;
		padding: 12px 16px;
		border-bottom: 1px solid var(--border-hairline);
	}

	.drawer-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.drawer-body {
		flex: 1;
		overflow-y: auto;
		padding: 14px 16px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.db-selector-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.db-create {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-left: auto;
	}

	.mini-in {
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-size: 12px;
	}

	.save-tpl-row {
		padding: 10px;
		border-radius: 12px;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}

	.save-tpl-row .mini-in {
		flex: 1;
	}

	.tpl-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
		gap: 10px;
	}

	.tpl-card {
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.tpl-top {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.tpl-ico {
		font-size: 22px;
	}

	.tpl-cat {
		font-size: 11px;
		color: var(--text-muted);
	}

	.lock-badge {
		margin-left: auto;
		font-size: 10px;
		padding: 2px 6px;
		border-radius: 999px;
		background: var(--accent-soft);
	}

	.tpl-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}

	.hist-top {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}

	.hist-note {
		font-size: 12px;
		color: var(--text-muted);
	}

	.hist-form {
		display: flex;
		gap: 6px;
	}

	.hist-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.hist-item {
		padding: 10px 12px;
		border-radius: 12px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.hist-meta {
		font-size: 11px;
		color: var(--text-muted);
		font-family: var(--font-mono);
	}
</style>
