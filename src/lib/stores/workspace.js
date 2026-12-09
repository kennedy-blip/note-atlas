/**
 * NOTE-ATLAS Workspace Store (CRDT Documents + Databases + Flashcards + Templates + Version History).
 * Local-first IndexedDB persistence (`note_atlas_db_v1`) with real CRDT op logs.
 */

import { writable, derived, get } from 'svelte/store';
import {
	createDocument,
	hydrateFromOps,
	insertBlock as crdtInsertBlock,
	moveBlock as crdtMoveBlock,
	deleteBlock as crdtDeleteBlock,
	setBlockAttr as crdtSetBlockAttr,
	setBlockProp as crdtSetBlockProp,
	setBlockTextDiff as crdtSetBlockTextDiff,
	addBlockComment as crdtAddComment,
	setDocMeta as crdtSetDocMeta,
	mergeOps as crdtMergeOps,
	materializeDocument,
	canonicalHash
} from '../engines/crdtSync.js';
import { STORES, idbGetAll, idbPut, idbDelete, idbGet } from '../db/idb.js';
import { enqueueSyncItem, refreshSyncQueue } from '../db/syncQueue.js';
import { computeWorkspaceGraph } from '../engines/backlinks.js';
import { buildSearchCorpus } from '../engines/searchIndex.js';
import { extractCardsFromPage, mergeExtractedCards } from '../engines/flashcards.js';
import { reviewFlashcard } from '../engines/srsScheduler.js';
import { BUILTIN_TEMPLATES } from '../engines/templateEngine.js';
import { convertBlocksToDatabase } from '../engines/databaseEngine.js';
import { parseMarkdown } from '../engines/markdownAst.js';
import {
	localSiteId,
	startBroadcastCollab,
	broadcastCrdtOps,
	broadcastPresence
} from '../engines/collab.js';
import { sendMeshOps, setMeshOpsHandler } from '../engines/webrtcMesh.js';
import { triggerHapticFeedback } from '../engines/permissionGatekeeper.js';
import { bumpTypingCadence, pushToast } from './settings.js';
import { currentRole, hasCapability } from './role.js';

function uid(prefix = 'id') {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

// In-memory CRDT runtime cache keyed by pageId
const crdtRuntime = new Map();

export const workspaceSlots = writable([{ id: 'ws-main', name: 'Atlas Personal', icon: '✦' }]);
export const activeWorkspaceId = writable('ws-main');
export const pagesStore = writable([]);
export const activePageId = writable('page-welcome');
export const activeBlockId = writable(null);
export const databasesStore = writable([]);
export const activeDatabaseId = writable('db-roadmap');
export const flashcardsStore = writable([]);
export const customTemplatesStore = writable([]);
export const governedOverrides = writable({}); // { [tplId]: { locked?: bool, deleted?: bool } }
export const recentSearches = writable(['crdt offline', 'sm-2', 'graph']);
export const workspaceReady = writable(false);

export const activePage = derived([pagesStore, activePageId], ([$pages, $id]) => {
	return $pages.find((p) => p.id === $id && !p.trashed) || $pages.find((p) => !p.trashed) || null;
});

export const knowledgeGraph = derived(pagesStore, ($pages) => computeWorkspaceGraph($pages));

export const searchCorpus = derived(
	[pagesStore, databasesStore, flashcardsStore],
	([$pages, $dbs, $cards]) =>
		buildSearchCorpus({ pages: $pages, databases: $dbs, flashcards: $cards })
);

function buildPageFromCrdt(doc, existingMeta = {}) {
	const mat = materializeDocument(doc);
	const hashInfo = canonicalHash(doc);
	return {
		id: doc.docId,
		workspaceId: mat.meta.workspaceId ?? existingMeta.workspaceId ?? 'ws-main',
		parentId: mat.meta.parentId ?? existingMeta.parentId ?? null,
		title: mat.meta.title ?? existingMeta.title ?? 'Untitled',
		icon: mat.meta.icon ?? existingMeta.icon ?? '📄',
		accent: mat.meta.accent ?? existingMeta.accent ?? '#6ea8ff',
		folder: mat.meta.folder ?? existingMeta.folder ?? 'notes',
		favorite: Boolean(mat.meta.favorite ?? existingMeta.favorite),
		trashed: Boolean(mat.meta.trashed ?? existingMeta.trashed),
		blocks: mat.blocks,
		crdtOps: doc.ops,
		crdtHash: hashInfo.hash,
		opCount: doc.ops.length,
		versions: existingMeta.versions || [
			{
				id: uid('ver'),
				timestamp: Date.now(),
				label: 'Initial CRDT Snapshot',
				hash: hashInfo.hash,
				blocks: structuredClone(mat.blocks),
				title: mat.meta.title ?? existingMeta.title ?? 'Untitled'
			}
		],
		updatedAt: Date.now()
	};
}

function createSeedPage({ id, title, icon, accent, folder, parentId = null, favorite = false, blocks }) {
	const doc = createDocument(id, localSiteId);
	crdtSetDocMeta(doc, 'workspaceId', 'ws-main');
	crdtSetDocMeta(doc, 'parentId', parentId);
	crdtSetDocMeta(doc, 'title', title);
	crdtSetDocMeta(doc, 'icon', icon);
	crdtSetDocMeta(doc, 'accent', accent);
	crdtSetDocMeta(doc, 'folder', folder);
	crdtSetDocMeta(doc, 'favorite', favorite);
	crdtSetDocMeta(doc, 'trashed', false);

	let prevKey = null;
	for (const b of blocks) {
		const res = crdtInsertBlock(doc, {
			blockId: b.id || uid('blk'),
			blockType: b.type || 'paragraph',
			indent: b.indent || 0,
			props: b.props || {},
			originLeft: prevKey,
			initialText: b.text || ''
		});
		prevKey = res.placementKey;
	}
	crdtRuntime.set(id, doc);
	return buildPageFromCrdt(doc);
}

function createSeedWorkspaceData() {
	const pages = [
		createSeedPage({
			id: 'page-welcome',
			title: 'Quick Note — Atlas Scratchpad',
			icon: '✦',
			accent: '#6ea8ff',
			folder: 'workspace',
			favorite: true,
			blocks: [
				{
					id: 'blk-w1',
					type: 'paragraph',
					text: "Start writing right here — type '/' for 17+ blocks or '[[' to link notes like [[Architecture Roadmap]]. #welcome"
				},
				{
					id: 'blk-w2',
					type: 'todo',
					props: { checked: false },
					text: 'Try typing # , [] , > , or ``` to trigger instant Markdown blocks'
				},
				{
					id: 'blk-w3',
					type: 'todo',
					props: { checked: true },
					text: 'Local-first CRDT vault persists offline inside IndexedDB (note_atlas_db_v1)'
				},
				{
					id: 'blk-w4',
					type: 'toggle',
					props: {
						open: false,
						body: 'Every block & character edit creates an RGA causal-tree op (lamport, siteId, counter), so offline devices merge with zero data loss.'
					},
					text: 'How does Note-Atlas guarantee conflict-free offline collaboration? #card'
				},
				{
					id: 'blk-w5',
					type: 'callout',
					props: { tone: 'info' },
					text: 'Open the Gooey Module Orb in the bottom-right to jump into Databases, GPU Graph View, SRS Flashcards, Zen Writer, or APK Hub.'
				}
			]
		}),
		createSeedPage({
			id: 'page-roadmap',
			title: 'Architecture Roadmap',
			icon: '🧭',
			accent: '#7c6eff',
			folder: 'engineering',
			favorite: true,
			blocks: [
				{ id: 'blk-r1', type: 'h1', text: 'NOTE-ATLAS Polyglot Core' },
				{
					id: 'blk-r2',
					type: 'paragraph',
					text: 'Built with zero TypeScript, linking [[Knowledge Graph Lab]] and [[Spaced Repetition Notes]] over a unified CRDT core. #architecture'
				},
				{
					id: 'blk-r3',
					type: 'diagram',
					props: { engine: 'mermaid' },
					text: 'graph LR\n  A[Block Editor] --> B[RGA CRDT]\n  B --> C[IndexedDB Vault]\n  B --> D[Python Parity API]\n  C --> E[Graph + SRS]'
				},
				{
					id: 'blk-r4',
					type: 'math',
					text: "EF' = EF + (0.1 - (5 - q)(0.08 + (5 - q)0.02))"
				},
				{
					id: 'blk-r5',
					type: 'code',
					props: { language: 'javascript' },
					text: '// Sandboxed JS power block — click Run!\nconst ops = ["insert", "merge", "converge"];\nconsole.log("CRDT pipeline:", ops.join(" -> "));\nreturn ops.length;'
				},
				{
					id: 'blk-r6',
					type: 'table',
					props: {
						headers: ['Module', 'Algorithm', 'Target'],
						rows: [
							['Sync Engine', 'Causal-Tree RGA + LWW', '< 200ms / 10k ops'],
							['Search', 'BM25 (k1=1.5, b=0.75)', '< 50ms offline'],
							['Flashcards', 'SM-2 Variant', '+1d -> +6d -> EF']
						]
					},
					text: 'Module | Algorithm | Target'
				}
			]
		}),
		createSeedPage({
			id: 'page-graph-lab',
			title: 'Knowledge Graph Lab',
			icon: '🕸',
			accent: '#3dd68c',
			folder: 'knowledge',
			parentId: 'page-roadmap',
			blocks: [
				{ id: 'blk-g1', type: 'h2', text: 'PageRank & Ego-Network Discovery' },
				{
					id: 'blk-g2',
					type: 'paragraph',
					text: 'Graph View computes Fruchterman-Reingold forces, PageRank weights, and 2-hop ego neighborhoods connecting [[Architecture Roadmap]] and [[Quick Note — Atlas Scratchpad]]. #graph'
				},
				{
					id: 'blk-g3',
					type: 'paragraph',
					text: 'Mentioning Spaced Repetition Notes without brackets demonstrates automatic BM25 Unlinked Mentions detection.'
				},
				{
					id: 'blk-g4',
					type: 'toggle',
					props: {
						open: true,
						body: 'Damping factor d = 0.85 across 40 deterministic iterations with uniform dangling-node redistribution.'
					},
					text: 'What parameters drive Note-Atlas PageRank? #card'
				}
			]
		}),
		createSeedPage({
			id: 'page-srs-notes',
			title: 'Spaced Repetition Notes',
			icon: '⚡',
			accent: '#f6b74b',
			folder: 'learning',
			blocks: [
				{ id: 'blk-s1', type: 'h2', text: 'Turning Active Notes into Long-Term Memory' },
				{
					id: 'blk-s2',
					type: 'paragraph',
					text: 'Tag any block with #card or use Toggle blocks. Links back to [[Knowledge Graph Lab]]. #srs'
				},
				{
					id: 'blk-s3',
					type: 'paragraph',
					text: 'BM25 Term Saturation :: Controls how rapidly repeated query words saturate via k1 = 1.5 #card'
				},
				{
					id: 'blk-s4',
					type: 'quote',
					text: 'Memory is the residue of linked attention — review due cards right inside your workspace.'
				}
			]
		}),
		createSeedPage({
			id: 'page-orphan',
			title: 'Field Notes — Unlinked Island',
			icon: '🏝',
			accent: '#ff7a59',
			folder: 'scratch',
			blocks: [
				{
					id: 'blk-o1',
					type: 'paragraph',
					text: 'An intentionally unlinked page so Graph View highlights orphan nodes with a warm amber pulse ring. #draft'
				}
			]
		})
	];

	const databases = [
		{
			id: 'db-milestones',
			workspaceId: 'ws-main',
			title: 'Core Milestones',
			icon: '🎯',
			activeView: 'table',
			groupByPropId: 'phase',
			datePropId: 'target',
			filters: [],
			sorts: [],
			properties: [
				{ id: 'title', name: 'Milestone', type: 'text' },
				{ id: 'phase', name: 'Phase', type: 'select', options: [{ label: 'Core', color: '#3b82f6' }, { label: 'Native', color: '#10b981' }] },
				{ id: 'points', name: 'Points', type: 'number' },
				{ id: 'target', name: 'Target', type: 'date' }
			],
			rows: [
				{ id: 'ms-1', cells: { title: 'Phase 1 Math Parity', phase: 'Core', points: 10, target: '2026-12-10' } },
				{ id: 'ms-2', cells: { title: 'Phase 6 Android APK', phase: 'Native', points: 15, target: '2026-12-16' } }
			],
			updatedAt: Date.now()
		},
		{
			id: 'db-roadmap',
			workspaceId: 'ws-main',
			title: 'Atlas Build Tracker',
			icon: '⊞',
			activeView: 'board',
			groupByPropId: 'status',
			datePropId: 'due',
			filters: [],
			sorts: [],
			properties: [
				{ id: 'title', name: 'Task', type: 'text' },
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
				{
					id: 'tags',
					name: 'Area',
					type: 'multi_select',
					options: [
						{ label: 'CRDT', color: '#6ea8ff' },
						{ label: 'WebGL2', color: '#a855f7' },
						{ label: 'Android', color: '#3dd68c' }
					]
				},
				{ id: 'due', name: 'Due', type: 'date' },
				{ id: 'days_left', name: 'Days Left', type: 'formula', formula: 'prop("Due") - now()' },
				{ id: 'milestone', name: 'Milestone', type: 'relation', targetDbId: 'db-milestones' },
				{ id: 'ms_points', name: 'Milestone Pts', type: 'rollup', relationPropId: 'milestone', targetPropId: 'points', aggregation: 'sum' },
				{ id: 'verified', name: 'Done', type: 'checkbox' },
				{ id: 'spec', name: 'Spec URL', type: 'url' }
			],
			rows: [
				{
					id: 'row-1',
					cells: {
						title: 'RGA Causal-Tree Sync + SHA-256 Parity',
						status: 'Done',
						tags: ['CRDT'],
						due: '2026-12-11',
						milestone: ['ms-1'],
						verified: true,
						spec: 'https://note-atlas.local/crdt'
					}
				},
				{
					id: 'row-2',
					cells: {
						title: 'GPU Force-Directed Knowledge Graph Shader',
						status: 'In Progress',
						tags: ['WebGL2'],
						due: '2026-12-15',
						milestone: ['ms-1'],
						verified: false,
						spec: 'https://note-atlas.local/graph'
					}
				},
				{
					id: 'row-3',
					cells: {
						title: 'Kotlin Focus & Haptics Capacitor Plugins',
						status: 'Backlog',
						tags: ['Android'],
						due: '2026-12-20',
						milestone: ['ms-2'],
						verified: false,
						spec: 'https://note-atlas.local/apk'
					}
				}
			],
			updatedAt: Date.now()
		}
	];

	let cards = [];
	for (const p of pages) {
		cards = mergeExtractedCards(cards, extractCardsFromPage(p, { includeHeadings: false }));
	}

	return { pages, databases, cards };
}

let pagePersistTimers = new Map();

function scheduleSavePage(page, opsToQueue = []) {
	clearTimeout(pagePersistTimers.get(page.id));
	const timer = setTimeout(async () => {
		await idbPut(STORES.PAGES_DOCS, {
			id: page.id,
			workspaceId: page.workspaceId,
			parentId: page.parentId,
			title: page.title,
			icon: page.icon,
			accent: page.accent,
			folder: page.folder,
			favorite: page.favorite,
			trashed: page.trashed,
			crdtOps: page.crdtOps,
			crdtHash: page.crdtHash,
			versions: page.versions,
			updatedAt: page.updatedAt
		});
		if (opsToQueue.length > 0) {
			await enqueueSyncItem('crdt_ops', { docId: page.id, ops: opsToQueue });
		}
	}, 180);
	pagePersistTimers.set(page.id, timer);
}

export async function flushAllPendingSaves() {
	const pages = get(pagesStore);
	for (const page of pages) {
		await idbPut(STORES.PAGES_DOCS, {
			id: page.id,
			workspaceId: page.workspaceId,
			parentId: page.parentId,
			title: page.title,
			icon: page.icon,
			accent: page.accent,
			folder: page.folder,
			favorite: page.favorite,
			trashed: page.trashed,
			crdtOps: page.crdtOps,
			crdtHash: page.crdtHash,
			versions: page.versions,
			updatedAt: page.updatedAt
		});
	}
}

function applyIncomingRemoteOps(docId, ops) {
	if (!ops || ops.length === 0) return;
	let doc = crdtRuntime.get(docId);
	if (!doc) {
		doc = createDocument(docId, localSiteId);
		crdtRuntime.set(docId, doc);
	}
	const applied = crdtMergeOps(doc, ops);
	if (applied > 0) {
		pagesStore.update((list) => {
			const idx = list.findIndex((p) => p.id === docId);
			const updated = buildPageFromCrdt(doc, idx >= 0 ? list[idx] : {});
			scheduleSavePage(updated, []);
			if (idx >= 0) {
				const copy = [...list];
				copy[idx] = updated;
				return copy;
			}
			return [...list, updated];
		});
	}
}

export async function initWorkspace() {
	if (get(workspaceReady)) return;

	const [profileRow, savedPages, savedDbs, savedCards] = await Promise.all([
		idbGet(STORES.WRITER_PROFILE, 'default_profile'),
		idbGetAll(STORES.PAGES_DOCS),
		idbGetAll(STORES.DATABASES_SETS),
		idbGetAll(STORES.FLASHCARDS_SRS)
	]);

	if (profileRow) {
		if (Array.isArray(profileRow.workspaces) && profileRow.workspaces.length > 0) {
			workspaceSlots.set(profileRow.workspaces);
		}
		if (profileRow.activeWorkspaceId) activeWorkspaceId.set(profileRow.activeWorkspaceId);
		if (Array.isArray(profileRow.customTemplates)) customTemplatesStore.set(profileRow.customTemplates);
		if (profileRow.governedOverrides) governedOverrides.set(profileRow.governedOverrides);
		if (Array.isArray(profileRow.recentSearches)) recentSearches.set(profileRow.recentSearches);
	}

	if (savedPages.length > 0) {
		const hydrated = savedPages.map((row) => {
			const doc = hydrateFromOps(row.id, localSiteId, row.crdtOps || []);
			crdtRuntime.set(row.id, doc);
			return buildPageFromCrdt(doc, row);
		});
		pagesStore.set(hydrated);
		const firstActive = profileRow?.lastPageId && hydrated.some((p) => p.id === profileRow.lastPageId && !p.trashed)
			? profileRow.lastPageId
			: hydrated.find((p) => !p.trashed)?.id || hydrated[0].id;
		activePageId.set(firstActive);
	} else {
		const seed = createSeedWorkspaceData();
		pagesStore.set(seed.pages);
		databasesStore.set(seed.databases);
		flashcardsStore.set(seed.cards);
		activePageId.set('page-welcome');

		for (const p of seed.pages) {
			await idbPut(STORES.PAGES_DOCS, {
				id: p.id,
				workspaceId: p.workspaceId,
				parentId: p.parentId,
				title: p.title,
				icon: p.icon,
				accent: p.accent,
				folder: p.folder,
				favorite: p.favorite,
				trashed: p.trashed,
				crdtOps: p.crdtOps,
				crdtHash: p.crdtHash,
				versions: p.versions,
				updatedAt: p.updatedAt
			});
		}
		for (const db of seed.databases) await idbPut(STORES.DATABASES_SETS, db);
		for (const card of seed.cards) await idbPut(STORES.FLASHCARDS_SRS, card);
	}

	if (savedDbs.length > 0) {
		databasesStore.set(savedDbs);
		activeDatabaseId.set(savedDbs[0].id);
	}
	if (savedCards.length > 0) {
		flashcardsStore.set(savedCards);
	}

	await persistProfile();
	await refreshSyncQueue();

	startBroadcastCollab(applyIncomingRemoteOps);
	setMeshOpsHandler(applyIncomingRemoteOps);

	workspaceReady.set(true);
}

export async function persistProfile() {
	await idbPut(STORES.WRITER_PROFILE, {
		id: 'default_profile',
		workspaces: get(workspaceSlots),
		activeWorkspaceId: get(activeWorkspaceId),
		lastPageId: get(activePageId),
		customTemplates: get(customTemplatesStore),
		governedOverrides: get(governedOverrides),
		recentSearches: get(recentSearches),
		updatedAt: Date.now()
	});
}

function getOrHydrateDoc(pageId) {
	let doc = crdtRuntime.get(pageId);
	if (!doc) {
		const existing = get(pagesStore).find((p) => p.id === pageId);
		doc = hydrateFromOps(pageId, localSiteId, existing?.crdtOps || []);
		crdtRuntime.set(pageId, doc);
	}
	return doc;
}

function commitDocChange(pageId, emittedOps = [], { createVersion = false, versionLabel = 'Edit snapshot' } = {}) {
	const doc = getOrHydrateDoc(pageId);
	let updatedPage;
	pagesStore.update((list) => {
		const idx = list.findIndex((p) => p.id === pageId);
		const prev = idx >= 0 ? list[idx] : {};
		updatedPage = buildPageFromCrdt(doc, prev);

		if (createVersion) {
			const isPro = hasCapability(get(currentRole), 'full_history');
			const maxDepth = isPro ? 50 : 5;
			const nextVer = {
				id: uid('ver'),
				timestamp: Date.now(),
				label: versionLabel,
				hash: updatedPage.crdtHash,
				title: updatedPage.title,
				blocks: structuredClone(updatedPage.blocks)
			};
			updatedPage.versions = [nextVer, ...(prev.versions || [])].slice(0, maxDepth);
		}

		if (idx >= 0) {
			const copy = [...list];
			copy[idx] = updatedPage;
			return copy;
		}
		return [...list, updatedPage];
	});

	if (updatedPage) {
		scheduleSavePage(updatedPage, emittedOps);
		if (emittedOps.length > 0) {
			broadcastCrdtOps(pageId, emittedOps);
			sendMeshOps(pageId, emittedOps, localSiteId);
		}
	}
	return updatedPage;
}

export function selectPage(pageId) {
	activePageId.set(pageId);
	broadcastPresence({ pageId, blockId: get(activeBlockId) });
	persistProfile().catch(() => {});
}

export function createNewPage({
	title = 'Untitled Note',
	icon = '📄',
	accent = '#6ea8ff',
	folder = 'notes',
	parentId = null,
	blocks = [{ type: 'paragraph', text: '', props: {} }],
	switchTo = true
} = {}) {
	const id = uid('page');
	const page = createSeedPage({
		id,
		title,
		icon,
		accent,
		folder,
		parentId,
		blocks: blocks.map((b) => ({ ...b, id: b.id || uid('blk') }))
	});
	page.workspaceId = get(activeWorkspaceId);
	const doc = crdtRuntime.get(id);
	const metaOp = crdtSetDocMeta(doc, 'workspaceId', page.workspaceId);
	const rebuilt = buildPageFromCrdt(doc, page);

	pagesStore.update((list) => [rebuilt, ...list]);
	scheduleSavePage(rebuilt, [metaOp]);
	if (switchTo) {
		activePageId.set(id);
		if (rebuilt.blocks[0]) activeBlockId.set(rebuilt.blocks[0].id);
	}
	return rebuilt;
}

export function createBlankQuickPage() {
	return createNewPage({
		title: 'Untitled',
		icon: '✦',
		blocks: [{ type: 'paragraph', text: '', props: {} }]
	});
}

export function updatePageTitle(pageId, title) {
	const doc = getOrHydrateDoc(pageId);
	const op = crdtSetDocMeta(doc, 'title', title);
	commitDocChange(pageId, [op]);
}

export function updatePageMeta(pageId, key, value) {
	const doc = getOrHydrateDoc(pageId);
	const op = crdtSetDocMeta(doc, key, value);
	commitDocChange(pageId, [op]);
}

export function togglePageFavorite(pageId) {
	const page = get(pagesStore).find((p) => p.id === pageId);
	if (!page) return;
	updatePageMeta(pageId, 'favorite', !page.favorite);
}

export function trashPage(pageId) {
	updatePageMeta(pageId, 'trashed', true);
	if (get(activePageId) === pageId) {
		const next = get(pagesStore).find((p) => !p.trashed && p.id !== pageId);
		if (next) activePageId.set(next.id);
	}
}

export function restorePage(pageId) {
	updatePageMeta(pageId, 'trashed', false);
	activePageId.set(pageId);
}

export async function purgePage(pageId) {
	crdtRuntime.delete(pageId);
	pagesStore.update((list) => list.filter((p) => p.id !== pageId));
	await idbDelete(STORES.PAGES_DOCS, pageId);
}

export function updateBlockText(pageId, blockId, newText) {
	const doc = getOrHydrateDoc(pageId);
	const ops = crdtSetBlockTextDiff(doc, blockId, newText);
	if (ops.length > 0) {
		bumpTypingCadence();
		commitDocChange(pageId, ops);
	}
}

export function changeBlockType(pageId, blockId, blockType, extraProps = null) {
	const doc = getOrHydrateDoc(pageId);
	const ops = [crdtSetBlockAttr(doc, blockId, 'type', blockType)];
	if (extraProps) {
		for (const [k, v] of Object.entries(extraProps)) {
			ops.push(crdtSetBlockProp(doc, blockId, k, v));
		}
	}
	commitDocChange(pageId, ops, { createVersion: true, versionLabel: `Converted block to ${blockType}` });
}

export function updateBlockProp(pageId, blockId, propKey, propValue) {
	const doc = getOrHydrateDoc(pageId);
	const op = crdtSetBlockProp(doc, blockId, propKey, propValue);
	if (propKey === 'checked') {
		triggerHapticFeedback('todoTick');
	}
	commitDocChange(pageId, [op]);
}

export function setBlockIndent(pageId, blockId, indent) {
	const doc = getOrHydrateDoc(pageId);
	const op = crdtSetBlockAttr(doc, blockId, 'indent', Math.max(0, Math.min(6, indent)));
	commitDocChange(pageId, [op]);
}

export function insertBlockAfter(pageId, afterBlockId, { type = 'paragraph', indent = 0, props = {}, text = '' } = {}) {
	const doc = getOrHydrateDoc(pageId);
	const mat = materializeDocument(doc);
	const afterBlk = afterBlockId ? mat.blocks.find((b) => b.id === afterBlockId) : mat.blocks[mat.blocks.length - 1];
	const originLeft = afterBlk ? afterBlk.placementKey : null;
	const newBlockId = uid('blk');
	const res = crdtInsertBlock(doc, {
		blockId: newBlockId,
		blockType: type,
		indent,
		props,
		originLeft,
		initialText: text
	});
	commitDocChange(pageId, res.ops);
	activeBlockId.set(newBlockId);
	return newBlockId;
}

export function deleteBlockById(pageId, blockId) {
	const doc = getOrHydrateDoc(pageId);
	const op = crdtDeleteBlock(doc, blockId);
	commitDocChange(pageId, [op]);
}

export function reorderBlock(pageId, draggedBlockId, targetAfterBlockId) {
	if (draggedBlockId === targetAfterBlockId) return;
	const doc = getOrHydrateDoc(pageId);
	const mat = materializeDocument(doc);
	const originLeft = targetAfterBlockId
		? mat.blocks.find((b) => b.id === targetAfterBlockId)?.placementKey ?? null
		: null;
	const op = crdtMoveBlock(doc, draggedBlockId, originLeft);
	triggerHapticFeedback('blockSnap');
	commitDocChange(pageId, [op]);
}

export function duplicateBlockById(pageId, blockId) {
	const page = get(pagesStore).find((p) => p.id === pageId);
	const blk = page?.blocks.find((b) => b.id === blockId);
	if (!blk) return null;
	return insertBlockAfter(pageId, blockId, {
		type: blk.type,
		indent: blk.indent,
		props: structuredClone(blk.props),
		text: blk.text
	});
}

export function addBlockCommentById(pageId, blockId, text, author = 'Writer') {
	const doc = getOrHydrateDoc(pageId);
	const op = crdtAddComment(doc, blockId, {
		commentId: uid('cmt'),
		author,
		text,
		createdAt: Date.now()
	});
	commitDocChange(pageId, [op]);
}

export function saveVersionSnapshot(pageId, label = 'Manual Snapshot') {
	commitDocChange(pageId, [], { createVersion: true, versionLabel: label });
	pushToast(`Snapshot "${label}" saved to CRDT version history`, 'ok');
}

export function restoreVersionSnapshot(pageId, versionId) {
	const page = get(pagesStore).find((p) => p.id === pageId);
	const ver = page?.versions?.find((v) => v.id === versionId);
	if (!page || !ver) return;

	const doc = getOrHydrateDoc(pageId);
	const emitted = [];
	// Tombstone existing blocks and re-insert snapshot blocks in CRDT
	for (const b of page.blocks) {
		emitted.push(crdtDeleteBlock(doc, b.id));
	}
	if (ver.title && ver.title !== page.title) {
		emitted.push(crdtSetDocMeta(doc, 'title', ver.title));
	}
	let prevKey = null;
	for (const b of ver.blocks) {
		const res = crdtInsertBlock(doc, {
			blockId: uid('blk'),
			blockType: b.type,
			indent: b.indent || 0,
			props: b.props || {},
			originLeft: prevKey,
			initialText: b.text || ''
		});
		emitted.push(...res.ops);
		prevKey = res.placementKey;
	}
	commitDocChange(pageId, emitted, { createVersion: true, versionLabel: `Restored "${ver.label}"` });
	pushToast(`Restored version "${ver.label}"`, 'ok');
}

export function importMarkdownAsPage(title, markdownText) {
	const blocks = parseMarkdown(markdownText);
	const cleanBlocks = blocks.length > 0 ? blocks : [{ type: 'paragraph', text: markdownText || '' }];
	return createNewPage({
		title: title || 'Imported Markdown',
		icon: '📥',
		blocks: cleanBlocks
	});
}

// ---------------------------------------------------------------------------
// Databases
// ---------------------------------------------------------------------------

export async function saveDatabase(db) {
	const next = { ...db, updatedAt: Date.now() };
	databasesStore.update((list) => {
		const idx = list.findIndex((d) => d.id === next.id);
		if (idx >= 0) {
			const copy = [...list];
			copy[idx] = next;
			return copy;
		}
		return [...list, next];
	});
	activeDatabaseId.set(next.id);
	await idbPut(STORES.DATABASES_SETS, next);
	await enqueueSyncItem('database_patch', { dbId: next.id, updatedAt: next.updatedAt });
	return next;
}

export async function convertCurrentPageBlocksToDatabase(pageId, blockIds = null) {
	const page = get(pagesStore).find((p) => p.id === pageId);
	if (!page) return null;
	const sourceBlocks = blockIds?.length
		? page.blocks.filter((b) => blockIds.includes(b.id))
		: page.blocks;
	const newDb = convertBlocksToDatabase(`${page.title} DB`, sourceBlocks, uid('db'));
	newDb.workspaceId = page.workspaceId || get(activeWorkspaceId);
	await saveDatabase(newDb);
	pushToast(`Created queryable database "${newDb.title}"`, 'ok');
	return newDb;
}

// ---------------------------------------------------------------------------
// Flashcards (SRS)
// ---------------------------------------------------------------------------

export async function syncFlashcardsFromWorkspace({ includeHeadings = true } = {}) {
	const pages = get(pagesStore);
	let candidates = [];
	for (const p of pages) {
		candidates.push(...extractCardsFromPage(p, { includeHeadings }));
	}
	const merged = mergeExtractedCards(get(flashcardsStore), candidates);
	flashcardsStore.set(merged);
	for (const card of merged) {
		await idbPut(STORES.FLASHCARDS_SRS, card);
	}
	return merged.length;
}

export async function gradeFlashcard(cardId, grade) {
	const list = get(flashcardsStore);
	const card = list.find((c) => c.id === cardId);
	if (!card) return null;
	const updated = reviewFlashcard(card, grade, Date.now());
	flashcardsStore.update((arr) => arr.map((c) => (c.id === cardId ? updated : c)));
	await idbPut(STORES.FLASHCARDS_SRS, updated);
	await enqueueSyncItem('srs_review', { cardId, grade, intervalDays: updated.intervalDays });
	triggerHapticFeedback('todoTick');
	return updated;
}

export async function createCustomFlashcard(front, back, pageId = null) {
	const card = {
		id: uid('fc'),
		pageId: pageId || get(activePageId),
		pageTitle: get(activePage)?.title || 'Deck',
		sourceType: 'manual',
		front,
		back,
		tags: ['card'],
		ef: 2.5,
		intervalDays: 0,
		reps: 0,
		lapses: 0,
		dueAt: Date.now(),
		createdAt: Date.now(),
		history: []
	};
	flashcardsStore.update((arr) => [card, ...arr]);
	await idbPut(STORES.FLASHCARDS_SRS, card);
	return card;
}

// ---------------------------------------------------------------------------
// Templates & Workspace Slots
// ---------------------------------------------------------------------------

export async function instantiateTemplate(tpl) {
	const page = createNewPage({
		title: tpl.title || tpl.name,
		icon: tpl.icon || '📄',
		accent: tpl.accent || '#6ea8ff',
		folder: tpl.folder || 'templates',
		blocks: tpl.blocks || []
	});
	if (tpl.createDatabase) {
		const newDb = {
			...structuredClone(tpl.createDatabase),
			id: uid('db'),
			workspaceId: get(activeWorkspaceId),
			filters: [],
			sorts: [],
			updatedAt: Date.now()
		};
		await saveDatabase(newDb);
	}
	pushToast(`Instantiated template "${tpl.name}"`, 'ok');
	return page;
}

export async function savePageAsTemplate(page, name) {
	const tpl = {
		id: uid('tpl-custom'),
		name: name || `${page.title} Template`,
		icon: page.icon || '📑',
		category: 'Custom',
		governed: false,
		locked: false,
		title: page.title,
		accent: page.accent || '#6ea8ff',
		folder: page.folder || 'notes',
		blocks: page.blocks.map((b) => ({
			type: b.type,
			indent: b.indent || 0,
			text: b.text || '',
			props: structuredClone(b.props || {})
		}))
	};
	customTemplatesStore.update((arr) => [tpl, ...arr]);
	await persistProfile();
	pushToast(`Saved "${tpl.name}" as custom template`, 'ok');
	return tpl;
}

export async function toggleTemplateLock(tplId) {
	if (!hasCapability(get(currentRole), 'template_governance')) return;
	governedOverrides.update((ov) => ({
		...ov,
		[tplId]: { ...ov[tplId], locked: !ov[tplId]?.locked }
	}));
	customTemplatesStore.update((arr) =>
		arr.map((t) => (t.id === tplId ? { ...t, locked: !t.locked } : t))
	);
	await persistProfile();
}

export async function deleteTemplate(tplId) {
	if (!hasCapability(get(currentRole), 'template_governance')) return;
	const isBuiltin = BUILTIN_TEMPLATES.some((b) => b.id === tplId);
	if (isBuiltin) {
		governedOverrides.update((ov) => ({ ...ov, [tplId]: { ...ov[tplId], deleted: true } }));
	} else {
		customTemplatesStore.update((arr) => arr.filter((t) => t.id !== tplId));
	}
	await persistProfile();
}

export async function addWorkspaceSlot(name) {
	const role = get(currentRole);
	const current = get(workspaceSlots);
	if (!hasCapability(role, 'unlimited_workspaces') && current.length >= 3) {
		pushToast('Standard tier supports up to 3 workspace slots. Switch to Pro for unlimited slots.', 'warn');
		return null;
	}
	const ws = { id: uid('ws'), name: name || `Atlas Space ${current.length + 1}`, icon: '◈' };
	workspaceSlots.update((arr) => [...arr, ws]);
	activeWorkspaceId.set(ws.id);
	createNewPage({ title: `${ws.name} Home`, icon: '◈' });
	await persistProfile();
	return ws;
}
