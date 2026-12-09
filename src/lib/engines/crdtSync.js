/**
 * NOTE-ATLAS CRDT Engine (RGA Causal-Tree + LWW Registers + Tombstones)
 * Parity mirror of `python_atlas/crdt_sync.py`.
 *
 * Mathematical model:
 * - Every operation carries a globally unique monotonic tuple id: [lamport, siteId, counter].
 * - Sequence items (both block placements and per-block characters) form a causal parent tree
 *   keyed by `originLeft` (null -> "__ROOT__"). Siblings under the same parent are ordered
 *   descending by (lamport, siteId, counter).
 * - Iterative DFS pre-order traversal of this causal tree yields the exact RGA total order,
 *   guaranteeing convergence regardless of network op delivery order or offline partitions.
 * - Mutable attributes and document metadata use Last-Write-Wins (LWW) registers keyed by id.
 * - Deletions are monotonic tombstones stored independently so out-of-order deletes converge.
 */

import { sha256Hex } from './sha256.js';

export const ROOT_KEY = '__ROOT__';

/**
 * Format op id tuple [lamport, siteId, counter] as canonical key.
 * @param {[number, string, number]} id
 * @returns {string}
 */
export function idToKey(id) {
	return `${id[0]}:${id[1]}:${id[2]}`;
}

/**
 * Compare two ASCII/UTF-8 strings by Unicode code points (matches Python str ordering).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareStrings(a, b) {
	if (a === b) return 0;
	const len = Math.min(a.length, b.length);
	for (let i = 0; i < len; i++) {
		const ca = a.codePointAt(i);
		const cb = b.codePointAt(i);
		if (ca !== cb) return ca < cb ? -1 : 1;
	}
	return a.length < b.length ? -1 : 1;
}

/**
 * Deterministic total order on op ids [lamport, siteId, counter].
 * @param {[number, string, number]} a
 * @param {[number, string, number]} b
 * @returns {number} -1 if a < b, 0 if equal, 1 if a > b
 */
export function compareOpId(a, b) {
	if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
	const siteCmp = compareStrings(a[1], b[1]);
	if (siteCmp !== 0) return siteCmp;
	if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1;
	return 0;
}

/**
 * Insert nodeKey into parent's child array keeping descending compareOpId order.
 * @param {Record<string, string[]>} childrenMap
 * @param {Record<string, {id: [number, string, number]}>} nodesById
 * @param {string} parentKey
 * @param {string} nodeKey
 */
function insertChildDesc(childrenMap, nodesById, parentKey, nodeKey) {
	let kids = childrenMap[parentKey];
	if (!kids) {
		childrenMap[parentKey] = [nodeKey];
		return;
	}
	const nodeId = nodesById[nodeKey].id;
	// Fast path: check tail or head
	let lo = 0;
	let hi = kids.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		const cmp = compareOpId(nodeId, nodesById[kids[mid]].id);
		if (cmp > 0) {
			hi = mid;
		} else {
			lo = mid + 1;
		}
	}
	kids.splice(lo, 0, nodeKey);
}

/**
 * Iterative DFS pre-order traversal of causal tree (safe at arbitrary depth).
 * @param {Record<string, string[]>} childrenMap
 * @param {Record<string, any>} nodesById
 * @param {string} [rootKey]
 * @returns {any[]}
 */
export function dfsFlatten(childrenMap, nodesById, rootKey = ROOT_KEY) {
	const result = [];
	const rootKids = childrenMap[rootKey];
	if (!rootKids || rootKids.length === 0) return result;

	const stack = [];
	for (let i = rootKids.length - 1; i >= 0; i--) {
		stack.push(rootKids[i]);
	}

	while (stack.length > 0) {
		const key = stack.pop();
		const node = nodesById[key];
		if (node) result.push(node);
		const kids = childrenMap[key];
		if (kids && kids.length > 0) {
			for (let i = kids.length - 1; i >= 0; i--) {
				stack.push(kids[i]);
			}
		}
	}
	return result;
}

function createTextTree() {
	return {
		nodesById: Object.create(null),
		children: Object.create(null),
		tombstones: new Set(),
		pending: [],
		cachedVisible: null
	};
}

/**
 * Create a new CRDT document state for a given docId and local siteId.
 * @param {string} docId
 * @param {string} [siteId]
 */
export function createDocument(docId, siteId = 'site-local') {
	return {
		docId,
		siteId,
		lamport: 0,
		counter: 0,
		appliedIds: new Set(),
		ops: [],
		placements: {
			nodesById: Object.create(null),
			children: Object.create(null),
			pending: []
		},
		deletedBlocks: new Set(),
		blocks: Object.create(null),
		meta: Object.create(null)
	};
}

function ensureBlock(doc, blockId) {
	let blk = doc.blocks[blockId];
	if (!blk) {
		blk = {
			blockId,
			latestPlacementId: null,
			latestPlacementKey: null,
			attrs: Object.create(null),
			textTree: createTextTree(),
			comments: Object.create(null)
		};
		doc.blocks[blockId] = blk;
	}
	return blk;
}

function setLwwAttr(attrMap, key, value, opId) {
	const existing = attrMap[key];
	if (!existing || compareOpId(opId, existing.id) > 0) {
		attrMap[key] = { value: structuredCloneSafe(value), id: opId };
	}
}

function structuredCloneSafe(val) {
	if (val === null || val === undefined || typeof val !== 'object') return val;
	if (Array.isArray(val)) return val.map(structuredCloneSafe);
	const out = {};
	const keys = Object.keys(val);
	for (let i = 0; i < keys.length; i++) {
		out[keys[i]] = structuredCloneSafe(val[keys[i]]);
	}
	return out;
}

function tryPlaceBlockNode(doc, op) {
	const origin = op.originLeft ?? null;
	if (origin !== null && !doc.placements.nodesById[origin]) {
		return false;
	}
	const key = idToKey(op.id);
	const node = {
		id: op.id,
		idKey: key,
		originLeft: origin,
		blockId: op.blockId
	};
	doc.placements.nodesById[key] = node;
	insertChildDesc(doc.placements.children, doc.placements.nodesById, origin ?? ROOT_KEY, key);

	const blk = ensureBlock(doc, op.blockId);
	if (!blk.latestPlacementId || compareOpId(op.id, blk.latestPlacementId) > 0) {
		blk.latestPlacementId = op.id;
		blk.latestPlacementKey = key;
	}
	if (op.kind === 'block_insert') {
		setLwwAttr(blk.attrs, 'type', op.blockType || 'paragraph', op.id);
		setLwwAttr(blk.attrs, 'indent', op.indent ?? 0, op.id);
		setLwwAttr(blk.attrs, 'props', op.props || {}, op.id);
	}
	return true;
}

function drainPendingPlacements(doc) {
	let progressed = true;
	while (progressed && doc.placements.pending.length > 0) {
		progressed = false;
		const remaining = [];
		for (let i = 0; i < doc.placements.pending.length; i++) {
			const op = doc.placements.pending[i];
			if (tryPlaceBlockNode(doc, op)) {
				progressed = true;
			} else {
				remaining.push(op);
			}
		}
		doc.placements.pending = remaining;
	}
}

function tryInsertChar(tree, op) {
	const origin = op.originLeft ?? null;
	if (origin !== null && !tree.nodesById[origin]) {
		return false;
	}
	const key = idToKey(op.id);
	const node = {
		id: op.id,
		idKey: key,
		originLeft: origin,
		char: op.char
	};
	tree.nodesById[key] = node;
	insertChildDesc(tree.children, tree.nodesById, origin ?? ROOT_KEY, key);

	// Fast O(1) cache maintenance when appending to tail of document
	if (tree.cachedVisible) {
		const len = tree.cachedVisible.length;
		if (len === 0 && origin === null) {
			tree.cachedVisible.push(node);
		} else if (len > 0 && origin === tree.cachedVisible[len - 1].idKey && tree.children[origin].length === 1) {
			tree.cachedVisible.push(node);
		} else {
			tree.cachedVisible = null;
		}
	}
	return true;
}

function drainPendingChars(tree) {
	let progressed = true;
	while (progressed && tree.pending.length > 0) {
		progressed = false;
		const remaining = [];
		for (let i = 0; i < tree.pending.length; i++) {
			const op = tree.pending[i];
			if (tryInsertChar(tree, op)) {
				progressed = true;
			} else {
				remaining.push(op);
			}
		}
		tree.pending = remaining;
	}
}

/**
 * Apply a single CRDT operation (idempotent, order-independent).
 * @param {ReturnType<typeof createDocument>} doc
 * @param {object} op
 * @returns {boolean} true if newly applied, false if duplicate
 */
export function applyOp(doc, op) {
	const key = idToKey(op.id);
	if (doc.appliedIds.has(key)) {
		return false;
	}
	doc.appliedIds.add(key);
	doc.ops.push(op);

	if (op.id[0] > doc.lamport) {
		doc.lamport = op.id[0];
	}
	if (op.id[1] === doc.siteId && op.id[2] > doc.counter) {
		doc.counter = op.id[2];
	}

	switch (op.kind) {
		case 'block_insert':
		case 'block_move': {
			if (tryPlaceBlockNode(doc, op)) {
				drainPendingPlacements(doc);
			} else {
				doc.placements.pending.push(op);
			}
			break;
		}
		case 'block_delete': {
			doc.deletedBlocks.add(op.blockId);
			break;
		}
		case 'block_attr': {
			const blk = ensureBlock(doc, op.blockId);
			setLwwAttr(blk.attrs, op.key, op.value, op.id);
			break;
		}
		case 'text_insert': {
			const blk = ensureBlock(doc, op.blockId);
			const tree = blk.textTree;
			if (tryInsertChar(tree, op)) {
				drainPendingChars(tree);
			} else {
				tree.pending.push(op);
			}
			break;
		}
		case 'text_delete': {
			const blk = ensureBlock(doc, op.blockId);
			blk.textTree.tombstones.add(op.targetId);
			blk.textTree.cachedVisible = null;
			break;
		}
		case 'comment_add': {
			const blk = ensureBlock(doc, op.blockId);
			if (!blk.comments[op.commentId]) {
				blk.comments[op.commentId] = {
					commentId: op.commentId,
					author: op.author || 'Writer',
					text: op.text || '',
					createdAt: op.createdAt || 0,
					id: op.id
				};
			}
			break;
		}
		case 'doc_meta': {
			setLwwAttr(doc.meta, op.key, op.value, op.id);
			break;
		}
		default:
			break;
	}
	return true;
}

/**
 * Merge a batch of operations into a document.
 * @param {ReturnType<typeof createDocument>} doc
 * @param {object[]} ops
 * @returns {number} count of newly applied ops
 */
export function mergeOps(doc, ops) {
	let applied = 0;
	for (let i = 0; i < ops.length; i++) {
		if (applyOp(doc, ops[i])) applied++;
	}
	return applied;
}

function nextId(doc) {
	doc.lamport += 1;
	doc.counter += 1;
	return [doc.lamport, doc.siteId, doc.counter];
}

/**
 * Emit and locally apply a doc metadata op.
 */
export function setDocMeta(doc, key, value) {
	const op = {
		id: nextId(doc),
		docId: doc.docId,
		kind: 'doc_meta',
		key,
		value
	};
	applyOp(doc, op);
	return op;
}

/**
 * Emit and apply block insertion after `originLeft` placement key (or null for start).
 * Also emits char inserts for initialText if provided.
 * @returns {{ placementKey: string, ops: object[] }}
 */
export function insertBlock(doc, { blockId, blockType = 'paragraph', indent = 0, props = {}, originLeft = null, initialText = '' }) {
	const emitted = [];
	const id = nextId(doc);
	const placementKey = idToKey(id);
	const insertOp = {
		id,
		docId: doc.docId,
		kind: 'block_insert',
		blockId,
		blockType,
		indent,
		props,
		originLeft
	};
	applyOp(doc, insertOp);
	emitted.push(insertOp);

	if (initialText && initialText.length > 0) {
		let prevCharKey = null;
		for (const ch of initialText) {
			const cid = nextId(doc);
			const cKey = idToKey(cid);
			const charOp = {
				id: cid,
				docId: doc.docId,
				kind: 'text_insert',
				blockId,
				originLeft: prevCharKey,
				char: ch
			};
			applyOp(doc, charOp);
			emitted.push(charOp);
			prevCharKey = cKey;
		}
	}

	return { placementKey, ops: emitted };
}

/**
 * Emit and apply a block move to after `originLeft` placement key.
 */
export function moveBlock(doc, blockId, originLeft = null) {
	const id = nextId(doc);
	const op = {
		id,
		docId: doc.docId,
		kind: 'block_move',
		blockId,
		originLeft
	};
	applyOp(doc, op);
	return op;
}

/**
 * Emit and apply a block delete tombstone.
 */
export function deleteBlock(doc, blockId) {
	const op = {
		id: nextId(doc),
		docId: doc.docId,
		kind: 'block_delete',
		blockId
	};
	applyOp(doc, op);
	return op;
}

/**
 * Emit and apply a block attribute update (type, indent, props, or `prop:<subkey>`).
 */
export function setBlockAttr(doc, blockId, key, value) {
	const op = {
		id: nextId(doc),
		docId: doc.docId,
		kind: 'block_attr',
		blockId,
		key,
		value
	};
	applyOp(doc, op);
	return op;
}

/**
 * Emit and apply an independent LWW property update on a block (`prop:<propKey>`).
 */
export function setBlockProp(doc, blockId, propKey, value) {
	return setBlockAttr(doc, blockId, `prop:${propKey}`, value);
}

/**
 * Emit and apply a block comment.
 */
export function addBlockComment(doc, blockId, { commentId, author, text, createdAt }) {
	const op = {
		id: nextId(doc),
		docId: doc.docId,
		kind: 'comment_add',
		blockId,
		commentId,
		author,
		text,
		createdAt
	};
	applyOp(doc, op);
	return op;
}

/**
 * Return visible character nodes for a block in sequence order.
 * @returns {Array<{idKey: string, char: string}>}
 */
export function getVisibleCharNodes(doc, blockId) {
	const blk = doc.blocks[blockId];
	if (!blk) return [];
	const tree = blk.textTree;
	if (tree.cachedVisible) return tree.cachedVisible;
	const all = dfsFlatten(tree.children, tree.nodesById);
	const out = [];
	for (let i = 0; i < all.length; i++) {
		if (!tree.tombstones.has(all[i].idKey)) {
			out.push(all[i]);
		}
	}
	tree.cachedVisible = out;
	return out;
}

/**
 * Insert text at character index `index` in `blockId`.
 */
export function insertTextAt(doc, blockId, index, text) {
	const visible = getVisibleCharNodes(doc, blockId);
	const clamped = Math.max(0, Math.min(index, visible.length));
	let prevKey = clamped > 0 ? visible[clamped - 1].idKey : null;
	const ops = [];
	for (const ch of text) {
		const id = nextId(doc);
		const op = {
			id,
			docId: doc.docId,
			kind: 'text_insert',
			blockId,
			originLeft: prevKey,
			char: ch
		};
		applyOp(doc, op);
		ops.push(op);
		prevKey = idToKey(id);
	}
	return ops;
}

/**
 * Delete `count` characters starting at `index` in `blockId`.
 */
export function deleteTextRange(doc, blockId, index, count) {
	const visible = getVisibleCharNodes(doc, blockId);
	const start = Math.max(0, index);
	const end = Math.min(visible.length, start + count);
	const ops = [];
	for (let i = start; i < end; i++) {
		const op = {
			id: nextId(doc),
			docId: doc.docId,
			kind: 'text_delete',
			blockId,
			targetId: visible[i].idKey
		};
		applyOp(doc, op);
		ops.push(op);
	}
	return ops;
}

/**
 * Apply minimal common-prefix/common-suffix diff from current block text to `newText`.
 * Produces exact CRDT char inserts & deletes without losing concurrent peer edits.
 */
export function setBlockTextDiff(doc, blockId, newText) {
	const visible = getVisibleCharNodes(doc, blockId);
	const oldChars = visible.map((n) => n.char);
	const newChars = Array.from(newText);

	let prefix = 0;
	const minLen = Math.min(oldChars.length, newChars.length);
	while (prefix < minLen && oldChars[prefix] === newChars[prefix]) {
		prefix++;
	}

	let oldEnd = oldChars.length;
	let newEnd = newChars.length;
	while (oldEnd > prefix && newEnd > prefix && oldChars[oldEnd - 1] === newChars[newEnd - 1]) {
		oldEnd--;
		newEnd--;
	}

	const ops = [];
	// Delete removed middle slice
	for (let i = prefix; i < oldEnd; i++) {
		const op = {
			id: nextId(doc),
			docId: doc.docId,
			kind: 'text_delete',
			blockId,
			targetId: visible[i].idKey
		};
		applyOp(doc, op);
		ops.push(op);
	}

	// Insert added middle slice after `prefix - 1`
	let prevKey = prefix > 0 ? visible[prefix - 1].idKey : null;
	for (let i = prefix; i < newEnd; i++) {
		const id = nextId(doc);
		const op = {
			id,
			docId: doc.docId,
			kind: 'text_insert',
			blockId,
			originLeft: prevKey,
			char: newChars[i]
		};
		applyOp(doc, op);
		ops.push(op);
		prevKey = idToKey(id);
	}

	return ops;
}

function sortObjectCanonical(obj) {
	if (obj === null || obj === undefined || typeof obj !== 'object') return obj;
	if (Array.isArray(obj)) return obj.map(sortObjectCanonical);
	const out = {};
	const keys = Object.keys(obj).sort(compareStrings);
	for (let i = 0; i < keys.length; i++) {
		out[keys[i]] = sortObjectCanonical(obj[keys[i]]);
	}
	return out;
}

/**
 * Materialize deterministic document snapshot from CRDT state.
 */
export function materializeDocument(doc) {
	const placements = dfsFlatten(doc.placements.children, doc.placements.nodesById);
	const blocks = [];

	for (let i = 0; i < placements.length; i++) {
		const p = placements[i];
		if (doc.deletedBlocks.has(p.blockId)) continue;
		const blk = doc.blocks[p.blockId];
		if (!blk || blk.latestPlacementKey !== p.idKey) continue;

		const chars = getVisibleCharNodes(doc, p.blockId);
		let text = '';
		for (let c = 0; c < chars.length; c++) {
			text += chars[c].char;
		}

		const type = blk.attrs.type ? blk.attrs.type.value : 'paragraph';
		const indent = blk.attrs.indent ? blk.attrs.indent.value : 0;
		const baseProps = blk.attrs.props ? structuredCloneSafe(blk.attrs.props.value) : {};
		const basePropsId = blk.attrs.props ? blk.attrs.props.id : null;
		const attrKeys = Object.keys(blk.attrs);
		for (let a = 0; a < attrKeys.length; a++) {
			const ak = attrKeys[a];
			if (ak.startsWith('prop:')) {
				const subKey = ak.slice(5);
				const entry = blk.attrs[ak];
				if (!(subKey in baseProps) || !basePropsId || compareOpId(entry.id, basePropsId) > 0) {
					baseProps[subKey] = structuredCloneSafe(entry.value);
				}
			}
		}
		const props = sortObjectCanonical(baseProps);
		const comments = Object.values(blk.comments)
			.sort((a, b) => compareOpId(a.id, b.id))
			.map((c) => ({
				commentId: c.commentId,
				author: c.author,
				text: c.text,
				createdAt: c.createdAt
			}));

		blocks.push({
			id: p.blockId,
			placementKey: p.idKey,
			type,
			indent,
			text,
			props,
			comments
		});
	}

	const meta = {};
	const metaKeys = Object.keys(doc.meta).sort(compareStrings);
	for (let i = 0; i < metaKeys.length; i++) {
		meta[metaKeys[i]] = sortObjectCanonical(doc.meta[metaKeys[i]].value);
	}

	return {
		docId: doc.docId,
		meta,
		blocks
	};
}

/**
 * Produce canonical JSON string and SHA-256 hash identical to Python's `canonical_hash`.
 * @param {ReturnType<typeof createDocument>} doc
 * @returns {{ snapshot: object, canonicalJson: string, hash: string }}
 */
export function canonicalHash(doc) {
	const mat = materializeDocument(doc);
	const canonicalObj = sortObjectCanonical({
		docId: mat.docId,
		meta: mat.meta,
		blocks: mat.blocks.map((b) => ({
			id: b.id,
			type: b.type,
			indent: b.indent,
			text: b.text,
			props: b.props,
			comments: b.comments
		}))
	});
	const canonicalJson = JSON.stringify(canonicalObj);
	const hash = sha256Hex(canonicalJson);
	return { snapshot: mat, canonicalJson, hash };
}

/**
 * Rebuild a CRDT document from a saved op log (e.g., from IndexedDB or network sync).
 * @param {string} docId
 * @param {string} siteId
 * @param {object[]} ops
 */
export function hydrateFromOps(docId, siteId, ops) {
	const doc = createDocument(docId, siteId);
	mergeOps(doc, ops);
	return doc;
}
