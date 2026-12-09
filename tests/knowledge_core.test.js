import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	createDocument,
	insertBlock,
	insertTextAt,
	deleteTextRange,
	moveBlock,
	deleteBlock,
	setBlockProp,
	mergeOps,
	canonicalHash
} from '../src/lib/engines/crdtSync.js';
import {
	bm25Search,
	buildKnowledgeGraph,
	computeEgoNetwork,
	fruchtermanReingold,
	sm2Schedule
} from '../src/lib/engines/graphMirror.js';
import { parseMarkdown, serializeMarkdown } from '../src/lib/engines/markdownAst.js';
import {
	GOLDEN_CORPUS,
	COMPLEX_MARKDOWN_VECTOR,
	buildCrdtVectorOps,
	runJsGoldenVectors
} from '../src/lib/engines/goldenVectors.js';

test('Phase 1.1: Golden vectors pass in JS', () => {
	const report = runJsGoldenVectors();
	assert.equal(report.allPassed, true, JSON.stringify(report, null, 2));
});

test('Phase 1.2: CRDT out-of-order and permutation convergence + tombstones', () => {
	const { docId, opsA, opsB } = buildCrdtVectorOps();

	// Add a delete op on Replica A and out-of-order text inserts
	const repExtra = createDocument(docId, 'site-gamma');
	mergeOps(repExtra, opsA);
	deleteBlock(repExtra, 'blk-3');
	const allOps = [...opsA, ...opsB, ...repExtra.ops];

	// Deterministic pseudo-random shuffle
	const shuffled = [...allOps];
	let seed = 42;
	for (let i = shuffled.length - 1; i > 0; i--) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		const j = seed % (i + 1);
		[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
	}

	const d1 = createDocument(docId, 'r1');
	mergeOps(d1, allOps);
	const d2 = createDocument(docId, 'r2');
	mergeOps(d2, shuffled);

	const h1 = canonicalHash(d1);
	const h2 = canonicalHash(d2);
	assert.equal(h1.hash, h2.hash);
	assert.equal(h1.snapshot.blocks.some((b) => b.id === 'blk-3'), false);
});

test('Phase 1.3: CRDT 10,000-op merge performance < 200ms', () => {
	const source = createDocument('perf-doc', 'site-perf');
	const { placementKey } = insertBlock(source, { blockId: 'b1', initialText: '' });
	let prev = null;
	// Generate 10,000 character insert ops
	for (let i = 0; i < 9999; i++) {
		const ops = insertTextAt(source, 'b1', i, String.fromCharCode(97 + (i % 26)));
		prev = ops;
	}
	assert.equal(source.ops.length, 10000);
	const opsCopy = [...source.ops];
	const target = createDocument('perf-doc', 'site-target');

	const t0 = performance.now();
	mergeOps(target, opsCopy);
	const mat = canonicalHash(target);
	const dt = performance.now() - t0;

	assert.equal(mat.snapshot.blocks[0].text.length, 9999);
	assert.ok(dt < 200, `Expected 10k ops merge + hash < 200ms, took ${dt.toFixed(2)}ms`);
});

test('Phase 1.4: BM25 corpus search < 50ms & ranking correctness', () => {
	const largeCorpus = [...GOLDEN_CORPUS];
	for (let i = 0; i < 500; i++) {
		largeCorpus.push({
			id: `filler-${i}`,
			title: `Journal entry ${i}`,
			content: `Routine daily log about habits reading coffee sprint planning item ${i}`
		});
	}
	const t0 = performance.now();
	const hits = bm25Search(largeCorpus, 'crdt offline sync');
	const dt = performance.now() - t0;

	assert.equal(hits[0].id, 'doc-crdt');
	assert.ok(dt < 50, `Expected BM25 over 505 docs < 50ms, took ${dt.toFixed(2)}ms`);
});

test('Phase 1.5: Markdown complex document edit -> export preserves exact structure', () => {
	const blocks = parseMarkdown(COMPLEX_MARKDOWN_VECTOR);
	// Edit paragraph/todo text slightly and round-trip
	const reserialized = serializeMarkdown(blocks);
	assert.equal(reserialized, COMPLEX_MARKDOWN_VECTOR);

	blocks[0].text = 'Atlas Architecture Specification v2';
	const editedMd = serializeMarkdown(blocks);
	const reparsed = parseMarkdown(editedMd);
	assert.equal(reparsed.length, blocks.length);
	assert.equal(reparsed[3].type, 'table');
	assert.deepEqual(reparsed[3].props.headers, ['Engine', 'Target', 'Status']);
	assert.equal(reparsed[4].type, 'math');
	assert.equal(reparsed[5].type, 'code');
	assert.equal(reparsed[5].props.language, 'javascript');
	assert.equal(reparsed[1].props.checked, false);
	assert.equal(reparsed[2].props.checked, true);
});

test('Phase 1.6: Python <-> JS bit-identical parity on all Golden Vectors', () => {
	const jsReport = runJsGoldenVectors();
	const { opsA, opsB } = buildCrdtVectorOps();

	const payload = JSON.stringify({
		docId: 'golden-doc',
		opsA,
		opsB,
		corpus: GOLDEN_CORPUS,
		query: 'crdt offline sync',
		markdown: COMPLEX_MARKDOWN_VECTOR
	});

	const pyScript = `
import json, sys
from python_atlas import (
    create_document, merge_ops, canonical_hash,
    bm25_search, build_knowledge_graph, compute_ego_network,
    fruchterman_reingold, sm2_schedule, parse_markdown, serialize_markdown
)
data = json.loads(sys.stdin.read())
doc = create_document(data["docId"], "py-verifier")
merge_ops(doc, data["opsA"])
merge_ops(doc, data["opsB"])
crdt_res = canonical_hash(doc)
bm25_hits = bm25_search(data["corpus"], data["query"])
graph = build_knowledge_graph(data["corpus"])
ego = compute_ego_network("doc-crdt", graph["nodes"], graph["edges"], graph["pageranks"])
layout = fruchterman_reingold(graph["nodes"], graph["edges"], 900, 600, 40)
s1 = sm2_schedule({"ef": 2.5, "intervalDays": 0, "reps": 0}, "good", 0)
s2 = sm2_schedule(s1, "good", s1["dueAt"])
s3 = sm2_schedule(s2, "good", s2["dueAt"])
s4 = sm2_schedule(s3, "again", s3["dueAt"])
md_out = serialize_markdown(parse_markdown(data["markdown"]))
print(json.dumps({
    "crdtHash": crdt_res["hash"],
    "crdtCanonical": crdt_res["canonicalJson"],
    "bm25": bm25_hits,
    "pageranks": graph["pageranks"],
    "orphans": graph["orphans"],
    "egoRelated": ego["related"],
    "layout": layout,
    "sm2": [s1, s2, s3, s4],
    "mdEqual": md_out == data["markdown"]
}))
`;

	const proc = spawnSync('python3', ['-c', pyScript], {
		input: payload,
		encoding: 'utf-8'
	});
	assert.equal(proc.status, 0, proc.stderr);
	const py = JSON.parse(proc.stdout);

	assert.equal(py.crdtHash, jsReport.vectors.crdt.hash, 'CRDT SHA-256 hash parity mismatch');
	assert.equal(py.crdtCanonical, jsReport.vectors.crdt.canonicalJson, 'CRDT canonical JSON mismatch');
	assert.deepEqual(py.bm25, jsReport.vectors.bm25.hits, 'BM25 hits parity mismatch');
	assert.deepEqual(py.pageranks, jsReport.vectors.graph.pageranks, 'PageRank parity mismatch');
	assert.deepEqual(py.orphans, jsReport.vectors.graph.orphans, 'Orphan detection parity mismatch');
	assert.deepEqual(py.egoRelated, jsReport.vectors.graph.egoRelated, 'Ego-network parity mismatch');
	assert.deepEqual(py.layout, jsReport.vectors.graph.layout, 'FR layout parity mismatch');
	assert.deepEqual(py.sm2, jsReport.vectors.sm2.sequence, 'SM-2 sequence parity mismatch');
	assert.equal(py.mdEqual, true, 'Python Markdown AST round-trip failed');
});
