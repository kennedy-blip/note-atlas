import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import zlib from 'node:zlib';

import { evaluateFormula } from '../src/lib/engines/formulaEval.js';
import { queryDatabaseRows, PROPERTY_TYPES, DATABASE_VIEWS } from '../src/lib/engines/databaseEngine.js';
import { BUILTIN_TEMPLATES } from '../src/lib/engines/templateEngine.js';
import { computeBacklinksForPage, convertMentionToWikilink } from '../src/lib/engines/backlinks.js';
import { extractCardsFromPage } from '../src/lib/engines/flashcards.js';
import { computeSrsStats, reviewFlashcard } from '../src/lib/engines/srsScheduler.js';
import { encodeShareCode, decodeShareCode } from '../src/lib/engines/shareCodes.js';
import {
	createOfflineSandboxPair,
	applyDeviceASimEdit,
	applyDeviceBSimEdit,
	reconnectAndMergeSandbox
} from '../src/lib/engines/collab.js';
import { exportPageToMarkdown, exportPageToHtml, exportDatabaseToCsv } from '../src/lib/engines/exportEngine.js';
import { encodeQrMatrix } from '../src/lib/engines/qrEncoder.js';
import { APK_METADATA, generateBootstrapApk } from '../src/lib/engines/apkStreamGenerator.js';
import { runJsGoldenVectors, GOLDEN_CORPUS, buildCrdtVectorOps } from '../src/lib/engines/goldenVectors.js';
import { GET as downloadApkGet } from '../src/routes/download/apk/+server.js';

test('Phase 3: Formulas, 10-property database query, rollup, CSV & templates', () => {
	assert.equal(PROPERTY_TYPES.length, 10);
	assert.deepEqual(DATABASE_VIEWS, ['table', 'board', 'calendar', 'gallery']);

	const targetDb = {
		id: 'db-targets',
		properties: [
			{ id: 't', name: 'Name', type: 'text' },
			{ id: 'done', name: 'Done', type: 'checkbox' },
			{ id: 'pts', name: 'Points', type: 'number' }
		],
		rows: [
			{ id: 'tr1', cells: { t: 'Core', done: true, pts: 10 } },
			{ id: 'tr2', cells: { t: 'UI', done: false, pts: 6 } }
		]
	};

	const properties = [
		{ id: 'title', name: 'Title', type: 'text' },
		{ id: 'due', name: 'Due', type: 'date' },
		{ id: 'rel', name: 'Tasks', type: 'relation', targetDbId: 'db-targets' },
		{ id: 'roll', name: 'SumPts', type: 'rollup', relationPropId: 'rel', targetPropId: 'pts', aggregation: 'sum' },
		{ id: 'days', name: 'DaysLeft', type: 'formula', formula: 'prop("Due") - now()' }
	];

	const nowMs = Date.UTC(2026, 11, 9);
	const daysLeft = evaluateFormula('prop("Due") - now()', { due: '2026-12-12' }, { properties, nowMs });
	assert.equal(daysLeft, 3);

	const db = {
		id: 'db-main',
		properties,
		rows: [
			{ id: 'r1', cells: { title: 'Release', due: '2026-12-12', rel: ['tr1', 'tr2'] } },
			{ id: 'r2', cells: { title: 'Audit', due: '2026-12-10', rel: ['tr1'] } }
		],
		filters: [],
		sorts: [{ propId: 'title', dir: 'asc' }],
		groupBy: null
	};

	const queried = queryDatabaseRows(db, [db, targetDb], { nowMs });
	assert.equal(queried[0].id, 'r2');
	assert.equal(queried[0].resolved.roll, 10);
	assert.equal(queried[1].resolved.roll, 16);
	assert.equal(queried[1].resolved.days, 3);

	const csv = exportDatabaseToCsv(db, [db, targetDb]);
	assert.match(csv, /Release/);

	assert.ok(BUILTIN_TEMPLATES.length >= 5);
});

test('Phase 4: Backlinks linked + BM25 unlinked conversion & Flashcards extraction', () => {
	const pages = [
		{
			id: 'p1',
			title: 'CRDT Sync',
			updatedAt: 100,
			blocks: [
				{ id: 'b1', type: 'paragraph', text: 'Uses [[Graph Engine]] #card', props: {} },
				{ id: 'b2', type: 'toggle', text: 'What is RGA?', props: { body: 'Replicated Growable Array' } }
			]
		},
		{
			id: 'p2',
			title: 'Graph Engine',
			updatedAt: 100,
			blocks: [{ id: 'b3', type: 'paragraph', text: 'Combines CRDT Sync with PageRank cleanly.', props: {} }]
		}
	];

	const back = computeBacklinksForPage(pages[0], pages);
	assert.equal(back.unlinked.length, 1);
	assert.equal(back.unlinked[0].sourcePageId, 'p2');

	const converted = convertMentionToWikilink('Combines CRDT Sync with PageRank cleanly.', 'CRDT Sync');
	assert.match(converted, /\[\[CRDT Sync\]\]/);

	const cards = extractCardsFromPage(pages[0], { includeHeadings: true });
	assert.equal(cards.length, 2);
	const stats = computeSrsStats(cards, 1000);
	assert.equal(stats.totalCards, 2);
	const reviewed = reviewFlashcard(cards[0], 'good', 1000);
	assert.equal(reviewed.intervalDays, 1);
});

test('Phase 5: Share codes CRC-32, 2-device offline merge, and MD/HTML export', () => {
	const samplePage = {
		id: 'share-1',
		title: 'Shared Architecture',
		icon: '✦',
		blocks: [
			{ id: 's1', type: 'h1', indent: 0, text: 'Shared Architecture', props: {} },
			{ id: 's2', type: 'todo', indent: 0, text: 'Verify offline merge', props: { checked: true } }
		]
	};

	const code = encodeShareCode(samplePage);
	assert.ok(code.startsWith('NOTE-ATLAS://v1:'));
	const decoded = decodeShareCode(code);
	assert.equal(decoded.title, 'Shared Architecture');
	assert.equal(decoded.blocks.length, 2);

	const tampered = code.slice(0, -2) + (code.endsWith('a0') ? 'ff' : 'a0');
	assert.throws(() => decodeShareCode(tampered), /CRC-32/i);

	const pair = createOfflineSandboxPair('Shared Field Notes', 'Atlas sync works offline.');
	applyDeviceASimEdit(pair, ' [Desktop]');
	applyDeviceBSimEdit(pair, ' [Android]');
	const mergeRes = reconnectAndMergeSandbox(pair);
	assert.equal(mergeRes.converged, true);
	assert.equal(mergeRes.hashA, mergeRes.hashB);

	assert.match(exportPageToMarkdown(samplePage), /\[x\] Verify offline merge/);
	assert.match(exportPageToHtml(samplePage), /<!doctype html>/i);
});

test('Phase 6-7: QR Matrix EC-M, Bootstrap APK ZIP stream, release tag & /download/apk route', async () => {
	assert.equal(APK_METADATA.releaseTag, 'v1.0.0-build.51');
	const qr = encodeQrMatrix('https://note-atlas.vercel.app/download/apk?tag=' + APK_METADATA.releaseTag);
	assert.equal(qr.ecLevel, 'M');
	assert.ok(qr.size >= 21);

	const boot = generateBootstrapApk({ originUrl: 'https://note-atlas.vercel.app' });
	assert.equal(boot.releaseTag, 'v1.0.0-build.51');
	assert.equal(boot.bytes[0], 0x50);
	assert.equal(boot.bytes[1], 0x4b);
	assert.equal(boot.bytes[2], 0x03);
	assert.equal(boot.bytes[3], 0x04);
	assert.match(boot.sha256, /^[a-f0-9]{64}$/);

	const metaRes = await downloadApkGet({ url: new URL('http://localhost:4173/download/apk?meta=1&tag=v1.0.0-build.51') });
	assert.equal(metaRes.status, 200);
	const meta = await metaRes.json();
	assert.equal(meta.ok, true);
	assert.equal(meta.releaseTag, 'v1.0.0-build.51');
	assert.match(meta.releaseUrl, /v1\.0\.0-build\.51/);

	const response = await downloadApkGet({ url: new URL('http://localhost:4173/download/apk?tag=v1.0.0-build.51') });
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('content-type'), 'application/vnd.android.package-archive');
	assert.equal(response.headers.get('x-atlas-release-tag'), 'v1.0.0-build.51');
	const buf = new Uint8Array(await response.arrayBuffer());
	assert.equal(buf[0], 0x50);
	assert.equal(buf[1], 0x4b);
});

test('Phase 7 Live Python HTTP API Parity & Persistence Check', async () => {
	const port = 18945;
	const proc = spawn('python3', ['api/note_atlas.py', '--host', '127.0.0.1', '--port', String(port)], {
		stdio: ['ignore', 'pipe', 'pipe']
	});

	try {
		const base = `http://127.0.0.1:${port}`;
		let health = null;
		for (let attempt = 0; attempt < 25; attempt++) {
			try {
				const res = await fetch(`${base}/api/health`);
				if (res.ok) {
					health = await res.json();
					break;
				}
			} catch {
				await new Promise((r) => setTimeout(r, 80));
			}
		}
		assert.ok(health && health.ok === true, 'Python API health probe should respond OK');

		const jsReport = runJsGoldenVectors();
		const { docId, opsA, opsB } = buildCrdtVectorOps();
		const crdt = await fetch(`${base}/api/crdt/merge`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ docId, ops: [...opsA, ...opsB] })
		}).then((r) => r.json());
		assert.equal(crdt.hash, jsReport.vectors.crdt.hash);

		const search = await fetch(`${base}/api/search`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ docs: GOLDEN_CORPUS, query: 'crdt offline sync' })
		}).then((r) => r.json());
		assert.deepEqual(search.hits, jsReport.vectors.bm25.hits);

		const graph = await fetch(`${base}/api/graph`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ pages: GOLDEN_CORPUS, focusId: 'doc-crdt' })
		}).then((r) => r.json());
		assert.deepEqual(graph.pageranks, jsReport.vectors.graph.pageranks);

		const srs = await fetch(`${base}/api/srs/schedule`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ card: { ef: 2.5, intervalDays: 0, reps: 0 }, grade: 'good', nowMs: 0 })
		}).then((r) => r.json());
		assert.equal(srs.intervalDays, 1);

		const sync = await fetch(`${base}/api/sync`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ clientId: 'e2e-suite', deltas: [{ id: 'sync-test-1', type: 'op' }] })
		}).then((r) => r.json());
		assert.equal(sync.ok, true);
		assert.ok(sync.ackIds.includes('sync-test-1'));
	} finally {
		proc.kill('SIGTERM');
	}
});

test('Section 10 Build Budget & 0.0% TypeScript Check', () => {
	const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'lang-manifest.json'), 'utf-8'));
	assert.equal(manifest.typescriptPct, 0);

	const clientDir = path.resolve(process.cwd(), '.svelte-kit/output/client/_app/immutable');
	if (fs.existsSync(clientDir)) {
		let totalGzip = 0;
		const walkJs = (dir) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walkJs(full);
				else if (entry.name.endsWith('.js') && !entry.name.includes('katex')) {
					totalGzip += zlib.gzipSync(fs.readFileSync(full)).byteLength;
				}
			}
		};
		walkJs(clientDir);
		const totalKb = totalGzip / 1024;
		assert.ok(totalKb <= 450, `Expected non-lazy JS bundle <= 450 KB gzip, got ${totalKb.toFixed(1)} KB`);
	}
});
