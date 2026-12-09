/**
 * NOTE-ATLAS Offline Sync Queue (`offline_sync_queue` store).
 * Queues CRDT op batches, database updates, and SRS reviews while offline,
 * flushes automatically on reconnect or manually with exponential backoff,
 * and falls back gracefully when the optional Python server is unreachable.
 */

import { writable } from 'svelte/store';
import { STORES, idbGetAll, idbPut, idbDelete } from './idb.js';

export const syncQueueState = writable({
	items: [],
	syncing: false,
	lastFlushAt: null,
	serverOnline: false,
	statusLabel: 'Local-first offline ready'
});

let flushTimer = null;

export async function refreshSyncQueue() {
	const items = await idbGetAll(STORES.OFFLINE_SYNC_QUEUE);
	items.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
	syncQueueState.update((s) => ({
		...s,
		items,
		statusLabel:
			items.length === 0
				? s.serverOnline
					? 'Synced'
					: 'Local-first (0 queued)'
				: `${items.length} queued offline`
	}));
	return items;
}

/**
 * Enqueue an offline sync payload (`crdt_ops` | `database_patch` | `srs_review` | `profile`).
 */
export async function enqueueSyncItem(type, payload) {
	const record = {
		type,
		payload,
		createdAt: Date.now(),
		retries: 0,
		nextRetryAt: 0,
		status: 'queued'
	};
	await idbPut(STORES.OFFLINE_SYNC_QUEUE, record);
	await refreshSyncQueue();
}

/**
 * Attempt to flush pending sync items to `/api/sync` with exponential backoff.
 * Local-first mode never loses data if the server is offline.
 */
export async function flushSyncQueue({ force = false } = {}) {
	const items = await refreshSyncQueue();
	if (items.length === 0) {
		// Check health endpoint lightly if forced
		if (force && typeof fetch !== 'undefined') {
			try {
				const res = await fetch('/api/health');
				if (res.ok) {
					syncQueueState.update((s) => ({ ...s, serverOnline: true, statusLabel: 'Synced' }));
					return { flushed: 0, remaining: 0, online: true };
				}
			} catch {
				// Optional server offline
			}
		}
		return { flushed: 0, remaining: 0, online: false };
	}

	if (typeof navigator !== 'undefined' && navigator.onLine === false) {
		syncQueueState.update((s) => ({
			...s,
			serverOnline: false,
			statusLabel: `${items.length} queued (offline)`
		}));
		return { flushed: 0, remaining: items.length, online: false };
	}

	syncQueueState.update((s) => ({ ...s, syncing: true, statusLabel: 'Syncing...' }));
	let flushed = 0;
	let online = false;
	const now = Date.now();

	for (const item of items) {
		if (!force && item.nextRetryAt > now) continue;
		try {
			const res = await fetch('/api/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					id: item.id,
					type: item.type,
					payload: item.payload,
					createdAt: item.createdAt
				})
			});
			if (res.ok) {
				online = true;
				await idbDelete(STORES.OFFLINE_SYNC_QUEUE, item.id);
				flushed++;
			} else {
				throw new Error(`HTTP ${res.status}`);
			}
		} catch (err) {
			const retries = (item.retries || 0) + 1;
			const backoffMs = Math.min(60000, 1000 * 2 ** Math.min(retries, 6));
			await idbPut(STORES.OFFLINE_SYNC_QUEUE, {
				...item,
				retries,
				nextRetryAt: Date.now() + backoffMs,
				status: 'retry_pending',
				lastError: String(err?.message || 'Python API offline (local-first active)')
			});
		}
	}

	const remaining = await refreshSyncQueue();
	syncQueueState.update((s) => ({
		...s,
		syncing: false,
		serverOnline: online,
		lastFlushAt: Date.now(),
		statusLabel:
			remaining.length === 0
				? online
					? 'Synced'
					: 'Local-first ready'
				: online
					? `${remaining.length} pending retry`
					: `${remaining.length} queued (local-first)`
	}));

	if (remaining.length > 0 && typeof window !== 'undefined') {
		clearTimeout(flushTimer);
		flushTimer = setTimeout(() => {
			flushSyncQueue({ force: false }).catch(() => {});
		}, 15000);
	}

	return { flushed, remaining: remaining.length, online };
}

export async function clearSyncItem(id) {
	await idbDelete(STORES.OFFLINE_SYNC_QUEUE, id);
	await refreshSyncQueue();
}
