/**
 * NOTE-ATLAS IndexedDB Offline Vault (`note_atlas_db_v1`).
 * Tracks operation latency (p95 telemetry) and falls back cleanly to in-memory
 * maps when running in SSR or Node test contexts.
 */

import { DB_NAME, DB_VERSION, STORE_SPECS, STORES } from './schema.js';

let dbPromise = null;
const memoryFallback = Object.fromEntries(STORE_SPECS.map((s) => [s.name, new Map()]));
let autoIncSeed = 1;
const latencySamples = [];

function recordLatency(ms) {
	latencySamples.push(ms);
	if (latencySamples.length > 200) latencySamples.shift();
}

export function getIdbMetrics() {
	if (latencySamples.length === 0) {
		return { count: 0, lastMs: 0, p95Ms: 0 };
	}
	const sorted = [...latencySamples].sort((a, b) => a - b);
	const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
	return {
		count: latencySamples.length,
		lastMs: Number(latencySamples[latencySamples.length - 1].toFixed(2)),
		p95Ms: Number(sorted[idx].toFixed(2))
	};
}

function hasNativeIdb() {
	return typeof indexedDB !== 'undefined';
}

export function openVaultDb() {
	if (!hasNativeIdb()) return Promise.resolve(null);
	if (dbPromise) return dbPromise;

	dbPromise = new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = (event) => {
			const db = event.target.result;
			for (const spec of STORE_SPECS) {
				if (!db.objectStoreNames.contains(spec.name)) {
					db.createObjectStore(spec.name, {
						keyPath: spec.keyPath,
						autoIncrement: spec.autoIncrement
					});
				}
			}
		};
		req.onsuccess = () => {
			const db = req.result;
			db.onversionchange = () => {
				db.close();
				dbPromise = null;
			};
			resolve(db);
		};
		req.onerror = () => {
			dbPromise = null;
			reject(req.error);
		};
	});

	return dbPromise;
}

export async function idbGet(storeName, key) {
	const t0 = performance.now();
	const db = await openVaultDb();
	if (!db) {
		const res = memoryFallback[storeName].get(key) ?? null;
		recordLatency(performance.now() - t0);
		return res;
	}
	return new Promise((resolve, reject) => {
		const tx = db.transaction(storeName, 'readonly');
		const req = tx.objectStore(storeName).get(key);
		req.onsuccess = () => {
			recordLatency(performance.now() - t0);
			resolve(req.result ?? null);
		};
		req.onerror = () => reject(req.error);
	});
}

export async function idbGetAll(storeName) {
	const t0 = performance.now();
	const db = await openVaultDb();
	if (!db) {
		const res = Array.from(memoryFallback[storeName].values());
		recordLatency(performance.now() - t0);
		return res;
	}
	return new Promise((resolve, reject) => {
		const tx = db.transaction(storeName, 'readonly');
		const req = tx.objectStore(storeName).getAll();
		req.onsuccess = () => {
			recordLatency(performance.now() - t0);
			resolve(req.result || []);
		};
		req.onerror = () => reject(req.error);
	});
}

export async function idbPut(storeName, record) {
	const t0 = performance.now();
	const db = await openVaultDb();
	if (!db) {
		const clone = structuredClone(record);
		if (storeName === STORES.OFFLINE_SYNC_QUEUE && clone.id == null) {
			clone.id = autoIncSeed++;
		}
		memoryFallback[storeName].set(clone.id, clone);
		recordLatency(performance.now() - t0);
		return clone.id;
	}
	return new Promise((resolve, reject) => {
		const tx = db.transaction(storeName, 'readwrite');
		const req = tx.objectStore(storeName).put(record);
		req.onsuccess = () => {
			recordLatency(performance.now() - t0);
			resolve(req.result);
		};
		req.onerror = () => reject(req.error);
	});
}

export async function idbDelete(storeName, key) {
	const t0 = performance.now();
	const db = await openVaultDb();
	if (!db) {
		memoryFallback[storeName].delete(key);
		recordLatency(performance.now() - t0);
		return;
	}
	return new Promise((resolve, reject) => {
		const tx = db.transaction(storeName, 'readwrite');
		const req = tx.objectStore(storeName).delete(key);
		req.onsuccess = () => {
			recordLatency(performance.now() - t0);
			resolve();
		};
		req.onerror = () => reject(req.error);
	});
}

export async function idbClear(storeName) {
	const t0 = performance.now();
	const db = await openVaultDb();
	if (!db) {
		memoryFallback[storeName].clear();
		recordLatency(performance.now() - t0);
		return;
	}
	return new Promise((resolve, reject) => {
		const tx = db.transaction(storeName, 'readwrite');
		const req = tx.objectStore(storeName).clear();
		req.onsuccess = () => {
			recordLatency(performance.now() - t0);
			resolve();
		};
		req.onerror = () => reject(req.error);
	});
}

export async function getVaultCounts() {
	const entries = await Promise.all(
		Object.values(STORES).map(async (name) => {
			const rows = await idbGetAll(name);
			return [name, rows.length];
		})
	);
	return Object.fromEntries(entries);
}

export { STORES };
