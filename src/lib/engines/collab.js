/**
 * NOTE-ATLAS Real-Time CRDT Collaboration Engine.
 * - Live presence & block cursor sharing over BroadcastChannel (same-browser multi-tab)
 *   and WebRTC DataChannel mesh (`webrtcMesh.js`).
 * - Deterministic 2-Device Offline Merge Sandbox demonstrating zero-loss RGA convergence.
 */

import { writable } from 'svelte/store';
import {
	createDocument,
	insertBlock,
	insertTextAt,
	deleteTextRange,
	setBlockProp,
	mergeOps,
	canonicalHash
} from './crdtSync.js';

export const collabPeers = writable({});
export const localSiteId =
	typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
		? `site-${crypto.randomUUID().slice(0, 6)}`
		: `site-${Math.random().toString(36).slice(2, 8)}`;

let bc = null;
let onRemoteOpsCb = null;

export function startBroadcastCollab(onRemoteOps) {
	onRemoteOpsCb = onRemoteOps;
	if (typeof BroadcastChannel === 'undefined') return;
	if (bc) bc.close();
	bc = new BroadcastChannel('note_atlas_crdt_mesh_v1');
	bc.onmessage = (event) => {
		const msg = event.data;
		if (!msg || msg.siteId === localSiteId) return;
		if (msg.type === 'presence') {
			collabPeers.update((peers) => ({
				...peers,
				[msg.siteId]: {
					siteId: msg.siteId,
					name: msg.name || msg.siteId,
					pageId: msg.pageId,
					blockId: msg.blockId,
					color: msg.color || '#6ea8ff',
					seenAt: Date.now()
				}
			}));
		} else if (msg.type === 'crdt_ops' && onRemoteOpsCb) {
			onRemoteOpsCb(msg.docId, msg.ops, msg.siteId);
		}
	};
}

export function broadcastPresence({ pageId, blockId, name = 'Local Tab', color = '#6ea8ff' }) {
	if (!bc) return;
	bc.postMessage({
		type: 'presence',
		siteId: localSiteId,
		name,
		pageId,
		blockId,
		color
	});
}

export function broadcastCrdtOps(docId, ops) {
	if (!bc || !ops || ops.length === 0) return;
	bc.postMessage({
		type: 'crdt_ops',
		siteId: localSiteId,
		docId,
		ops
	});
}

export function stopBroadcastCollab() {
	if (bc) {
		bc.close();
		bc = null;
	}
}

/**
 * Interactive 2-Device Offline Merge Simulator for verification inside DrawerCollab.
 */
export function createOfflineSandboxPair(baseTitle = 'Shared Field Notes', baseText = 'Atlas sync works offline.') {
	const genesis = createDocument('collab-sandbox', 'genesis');
	const b1 = insertBlock(genesis, {
		blockId: 'sb-1',
		blockType: 'h2',
		initialText: baseTitle
	});
	const b2 = insertBlock(genesis, {
		blockId: 'sb-2',
		blockType: 'todo',
		originLeft: b1.placementKey,
		props: { checked: false },
		initialText: baseText
	});
	const ops = [...genesis.ops];

	const deviceA = createDocument('collab-sandbox', 'device-A-laptop');
	const deviceB = createDocument('collab-sandbox', 'device-B-android');
	mergeOps(deviceA, ops);
	mergeOps(deviceB, ops);

	return {
		deviceA,
		deviceB,
		b1Key: b1.placementKey,
		b2Key: b2.placementKey,
		queuedOpsA: [],
		queuedOpsB: []
	};
}

export function applyDeviceASimEdit(pair, noteText = ' [Desktop offline edit]') {
	const ops = insertTextAt(pair.deviceA, 'sb-2', pair.deviceA.blocks['sb-2'] ? 5 : 0, noteText);
	const pOp = setBlockProp(pair.deviceA, 'sb-2', 'checked', true);
	pair.queuedOpsA.push(...ops, pOp);
	return canonicalHash(pair.deviceA);
}

export function applyDeviceBSimEdit(pair, noteText = ' [Android offline edit]') {
	const ops = insertTextAt(pair.deviceB, 'sb-2', 0, 'Mobile: ');
	const bOp = insertBlock(pair.deviceB, {
		blockId: `sb-b-${pair.queuedOpsB.length + 1}`,
		blockType: 'callout',
		originLeft: pair.b2Key,
		props: { tone: 'tip' },
		initialText: noteText.trim()
	});
	pair.queuedOpsB.push(...ops, ...bOp.ops);
	return canonicalHash(pair.deviceB);
}

export function reconnectAndMergeSandbox(pair) {
	mergeOps(pair.deviceA, pair.queuedOpsB);
	mergeOps(pair.deviceB, pair.queuedOpsA);
	pair.queuedOpsA = [];
	pair.queuedOpsB = [];
	const resA = canonicalHash(pair.deviceA);
	const resB = canonicalHash(pair.deviceB);
	return {
		converged: resA.hash === resB.hash,
		hashA: resA.hash,
		hashB: resB.hash,
		snapshot: resA.snapshot
	};
}
