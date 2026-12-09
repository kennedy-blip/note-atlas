/**
 * Web Worker for heavy CRDT op merges & canonical hash calculation.
 * Keeps the main editor UI thread locked at 60 FPS even during 10k-op sync bursts.
 */

import { createDocument, mergeOps, canonicalHash } from './crdtSync.js';

self.addEventListener('message', (event) => {
	const { id, action, docId, siteId, ops } = event.data || {};
	if (action === 'merge_and_hash') {
		const t0 = performance.now();
		const doc = createDocument(docId || 'worker-doc', siteId || 'worker');
		const applied = mergeOps(doc, ops || []);
		const result = canonicalHash(doc);
		const elapsedMs = Number((performance.now() - t0).toFixed(2));
		self.postMessage({
			id,
			ok: true,
			applied,
			elapsedMs,
			hash: result.hash,
			snapshot: result.snapshot
		});
	}
});
