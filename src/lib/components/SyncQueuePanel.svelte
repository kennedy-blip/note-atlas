<script>
	import { onMount } from 'svelte';
	import {
		syncQueueState,
		refreshSyncQueue,
		flushSyncQueue,
		enqueueSyncItem,
		clearSyncItem
	} from '../db/syncQueue.js';
	import { getVaultCounts, getIdbMetrics } from '../db/idb.js';

	let storeCounts = {};
	let idbStats = { count: 0, lastMs: 0, p95Ms: 0 };

	async function reloadTelemetry() {
		await refreshSyncQueue();
		storeCounts = await getVaultCounts();
		idbStats = getIdbMetrics();
	}

	async function handleFlush() {
		await flushSyncQueue({ force: true });
		await reloadTelemetry();
	}

	async function addTestQueueOp() {
		await enqueueSyncItem('crdt_ops', { docId: 'manual-check', opsCount: 1 });
		await reloadTelemetry();
	}

	onMount(() => {
		reloadTelemetry();
	});
</script>

<div class="sync-panel glass-panel">
	<div class="sync-head">
		<div>
			<strong>🗄 IndexedDB Vault (`note_atlas_db_v1`)</strong>
			<div class="sync-sub">
				Status: {$syncQueueState.statusLabel} · IDB p95: <strong>{idbStats.p95Ms} ms</strong> ({idbStats.count} ops)
			</div>
		</div>
		<div class="sync-btns">
			<button type="button" class="chip-btn" on:click={addTestQueueOp}>+ Queue Op</button>
			<button type="button" class="chip-btn active" on:click={handleFlush}>
				{$syncQueueState.syncing ? 'Syncing...' : '↻ Flush Queue'}
			</button>
		</div>
	</div>

	<div class="stores-grid">
		{#each Object.entries(storeCounts) as [name, count]}
			<div class="store-pill">
				<span class="st-name">{name}</span>
				<span class="st-cnt">{count}</span>
			</div>
		{/each}
	</div>

	<div class="queue-list">
		{#if $syncQueueState.items.length === 0}
			<div class="q-empty">Offline sync queue is empty — all local edits persisted safely in IndexedDB.</div>
		{:else}
			{#each $syncQueueState.items.slice(0, 10) as item}
				<div class="q-row">
					<div class="q-meta">
						<strong>{item.type}</strong> · retries: {item.retries} · {item.status}
						{#if item.lastError}
							<div class="q-err">{item.lastError}</div>
						{/if}
					</div>
					<button type="button" class="chip-btn" on:click={() => clearSyncItem(item.id)}>✕</button>
				</div>
			{/each}
		{/if}
	</div>
</div>

<style>
	.sync-panel {
		padding: 12px;
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.sync-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}

	.sync-sub {
		font-size: 11.5px;
		color: var(--text-muted);
	}

	.sync-btns {
		display: flex;
		gap: 6px;
	}

	.stores-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		gap: 6px;
	}

	.store-pill {
		padding: 6px 8px;
		border-radius: 8px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-hairline);
		display: flex;
		justify-content: space-between;
		font-size: 11px;
		font-family: var(--font-mono);
	}

	.st-cnt {
		color: var(--accent);
		font-weight: 700;
	}

	.queue-list {
		display: flex;
		flex-direction: column;
		gap: 5px;
		max-height: 180px;
		overflow-y: auto;
	}

	.q-empty {
		font-size: 11.5px;
		color: var(--ok);
	}

	.q-row {
		padding: 6px 8px;
		border-radius: 8px;
		background: var(--surface-subtle);
		display: flex;
		justify-content: space-between;
		align-items: center;
		font-size: 11.5px;
	}

	.q-err {
		font-size: 10.5px;
		color: var(--text-muted);
	}
</style>
