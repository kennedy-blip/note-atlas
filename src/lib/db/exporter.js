/**
 * NOTE-ATLAS Full Workspace Vault Backup & Restore.
 * Reads/restores across all 5 IndexedDB stores in `note_atlas_db_v1`.
 */

import { STORES, idbGetAll, idbPut, idbClear } from './idb.js';

export async function exportVaultSnapshotJson() {
	const [writer_profile, pages_docs, databases_sets, flashcards_srs, offline_sync_queue] =
		await Promise.all([
			idbGetAll(STORES.WRITER_PROFILE),
			idbGetAll(STORES.PAGES_DOCS),
			idbGetAll(STORES.DATABASES_SETS),
			idbGetAll(STORES.FLASHCARDS_SRS),
			idbGetAll(STORES.OFFLINE_SYNC_QUEUE)
		]);

	return JSON.stringify(
		{
			schema: 'note-atlas-vault-v1',
			exportedAt: new Date().toISOString(),
			stores: {
				writer_profile,
				pages_docs,
				databases_sets,
				flashcards_srs,
				offline_sync_queue
			}
		},
		null,
		2
	);
}

export async function importVaultSnapshotJson(jsonText) {
	const parsed = JSON.parse(jsonText);
	if (!parsed || parsed.schema !== 'note-atlas-vault-v1' || !parsed.stores) {
		throw new Error('Invalid Note-Atlas vault backup format.');
	}
	const storeEntries = [
		[STORES.WRITER_PROFILE, parsed.stores.writer_profile || []],
		[STORES.PAGES_DOCS, parsed.stores.pages_docs || []],
		[STORES.DATABASES_SETS, parsed.stores.databases_sets || []],
		[STORES.FLASHCARDS_SRS, parsed.stores.flashcards_srs || []]
	];
	for (const [storeName, rows] of storeEntries) {
		await idbClear(storeName);
		for (const row of rows) {
			await idbPut(storeName, row);
		}
	}
	return {
		pages: (parsed.stores.pages_docs || []).length,
		databases: (parsed.stores.databases_sets || []).length,
		flashcards: (parsed.stores.flashcards_srs || []).length
	};
}

export function triggerBrowserDownload(filename, content, mimeType = 'text/plain;charset=utf-8') {
	if (typeof document === 'undefined') return;
	const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
