/**
 * NOTE-ATLAS WebRTC Local Peer Mesh (Serverless P2P CRDT DataChannel).
 * Supports serverless copy/paste / QR SDP Offer <-> Answer pairing and optional local LAN sync.
 */

import { writable } from 'svelte/store';

export const meshState = writable({
	supported: typeof RTCPeerConnection !== 'undefined',
	status: 'idle', // 'idle' | 'offering' | 'answering' | 'connected' | 'error'
	localSignal: '',
	peerCount: 0,
	lastSyncAt: null,
	error: null
});

let pc = null;
let dc = null;
let onOpsHandler = null;

function gatherComplete(connection) {
	return new Promise((resolve) => {
		if (connection.iceGatheringState === 'complete') {
			resolve();
			return;
		}
		const onState = () => {
			if (connection.iceGatheringState === 'complete') {
				connection.removeEventListener('icegatheringstatechange', onState);
				resolve();
			}
		};
		connection.addEventListener('icegatheringstatechange', onState);
		setTimeout(resolve, 1400);
	});
}

function wireDataChannel(channel) {
	dc = channel;
	channel.onopen = () => {
		meshState.update((s) => ({ ...s, status: 'connected', peerCount: 1, error: null }));
	};
	channel.onclose = () => {
		meshState.update((s) => ({ ...s, status: 'idle', peerCount: 0 }));
	};
	channel.onmessage = (event) => {
		try {
			const msg = JSON.parse(event.data);
			if (msg?.type === 'crdt_ops' && onOpsHandler) {
				meshState.update((s) => ({ ...s, lastSyncAt: Date.now() }));
				onOpsHandler(msg.docId, msg.ops, msg.siteId);
			}
		} catch {
			// Ignore malformed packets
		}
	};
}

export function setMeshOpsHandler(fn) {
	onOpsHandler = fn;
}

export async function createMeshOffer() {
	if (typeof RTCPeerConnection === 'undefined') {
		meshState.update((s) => ({ ...s, status: 'error', error: 'WebRTC unavailable in this environment' }));
		return '';
	}
	closeMesh();
	pc = new RTCPeerConnection({ iceServers: [] });
	const channel = pc.createDataChannel('note-atlas-crdt');
	wireDataChannel(channel);
	const offer = await pc.createOffer();
	await pc.setLocalDescription(offer);
	await gatherComplete(pc);
	const encoded = btoa(JSON.stringify(pc.localDescription));
	meshState.update((s) => ({ ...s, status: 'offering', localSignal: encoded, error: null }));
	return encoded;
}

export async function acceptOfferAndCreateAnswer(encodedOffer) {
	if (typeof RTCPeerConnection === 'undefined') return '';
	closeMesh();
	pc = new RTCPeerConnection({ iceServers: [] });
	pc.ondatachannel = (event) => wireDataChannel(event.channel);
	const offerDesc = JSON.parse(atob(encodedOffer.trim()));
	await pc.setRemoteDescription(offerDesc);
	const answer = await pc.createAnswer();
	await pc.setLocalDescription(answer);
	await gatherComplete(pc);
	const encoded = btoa(JSON.stringify(pc.localDescription));
	meshState.update((s) => ({ ...s, status: 'answering', localSignal: encoded, error: null }));
	return encoded;
}

export async function completeMeshAnswer(encodedAnswer) {
	if (!pc) throw new Error('Create an offer first before pasting answer');
	const answerDesc = JSON.parse(atob(encodedAnswer.trim()));
	await pc.setRemoteDescription(answerDesc);
}

export function sendMeshOps(docId, ops, siteId) {
	if (dc && dc.readyState === 'open' && ops?.length) {
		dc.send(JSON.stringify({ type: 'crdt_ops', docId, ops, siteId }));
		meshState.update((s) => ({ ...s, lastSyncAt: Date.now() }));
		return true;
	}
	return false;
}

export function closeMesh() {
	try {
		dc?.close();
		pc?.close();
	} catch {
		// ignore
	}
	dc = null;
	pc = null;
	meshState.update((s) => ({ ...s, status: 'idle', peerCount: 0 }));
}
