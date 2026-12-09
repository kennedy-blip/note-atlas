/**
 * NOTE-ATLAS Share Codes (`NOTE-ATLAS://v1:<base64url>.<crc32hex>`).
 * Portable, verifiable offline page/template/database sharing via copy/paste or QR.
 */

import { crc32Hex } from './sha256.js';

export const SHARE_PREFIX = 'NOTE-ATLAS://v1:';

function bytesToBase64Url(bytes) {
	let binary = '';
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
	return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
	const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
	if (typeof atob === 'function') {
		const binary = atob(padded);
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) {
			out[i] = binary.charCodeAt(i);
		}
		return out;
	}
	return new Uint8Array(Buffer.from(padded, 'base64'));
}

/**
 * Encode a page or template payload into `NOTE-ATLAS://v1:<b64url>.<crc32>`.
 */
export function encodeShareCode(payload) {
	const compact = {
		v: 1,
		kind: payload.kind || 'page',
		title: payload.title || 'Shared Note',
		icon: payload.icon || '📄',
		folder: payload.folder || 'shared',
		blocks: (payload.blocks || []).map((b) => ({
			type: b.type,
			indent: b.indent || 0,
			text: b.text || '',
			props: b.props || {}
		}))
	};
	const json = JSON.stringify(compact);
	const bytes = new TextEncoder().encode(json);
	const b64 = bytesToBase64Url(bytes);
	const crc = crc32Hex(bytes);
	return `${SHARE_PREFIX}${b64}.${crc}`;
}

/**
 * Decode and CRC-32 verify a `NOTE-ATLAS://v1:` share code.
 */
export function decodeShareCode(code) {
	const trimmed = String(code || '').trim();
	if (!trimmed.startsWith(SHARE_PREFIX)) {
		throw new Error('Invalid share code prefix (expected NOTE-ATLAS://v1:)');
	}
	const body = trimmed.slice(SHARE_PREFIX.length);
	const dotIdx = body.lastIndexOf('.');
	if (dotIdx <= 0) {
		throw new Error('Malformed share code: missing CRC-32 checksum');
	}
	const b64 = body.slice(0, dotIdx);
	const expectedCrc = body.slice(dotIdx + 1).toLowerCase();
	const bytes = base64UrlToBytes(b64);
	const actualCrc = crc32Hex(bytes);
	if (actualCrc !== expectedCrc) {
		throw new Error(`CRC-32 mismatch (expected ${expectedCrc}, got ${actualCrc})`);
	}
	const parsed = JSON.parse(new TextDecoder().decode(bytes));
	if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.blocks)) {
		throw new Error('Invalid share payload structure');
	}
	return parsed;
}
