/**
 * NOTE-ATLAS Golden Vectors & Parity Test Suite.
 * Shared across Node unit tests, Python parity tests, and the Admin Runtime Inspector.
 */

import {
	createDocument,
	insertBlock,
	insertTextAt,
	deleteTextRange,
	moveBlock,
	setBlockProp,
	setDocMeta,
	mergeOps,
	canonicalHash
} from './crdtSync.js';
import {
	bm25Search,
	buildKnowledgeGraph,
	computeEgoNetwork,
	fruchtermanReingold,
	sm2Schedule
} from './graphMirror.js';
import { parseMarkdown, serializeMarkdown } from './markdownAst.js';

export const GOLDEN_CORPUS = [
	{
		id: 'doc-crdt',
		title: 'Offline CRDT Sync Architecture',
		folder: 'engineering',
		content: 'Local-first offline CRDT sync using RGA causal trees ensures zero data loss across devices. Links to [[Knowledge Graph]] #architecture #crdt'
	},
	{
		id: 'doc-graph',
		title: 'Knowledge Graph',
		folder: 'knowledge',
		content: 'Force-directed PageRank and ego-network layout connects [[Offline CRDT Sync Architecture]] and [[Spaced Repetition SM-2]] #knowledge'
	},
	{
		id: 'doc-srs',
		title: 'Spaced Repetition SM-2',
		folder: 'learning',
		content: 'Turns notes into memory using SM-2 easiness factor intervals after reading [[Offline CRDT Sync Architecture]] #memory #srs'
	},
	{
		id: 'doc-zen',
		title: 'Zen Writer Mode',
		folder: 'focus',
		content: 'Distraction-free writing with typewriter scrolling and ambient soundscapes. See [[Knowledge Graph]] #focus'
	},
	{
		id: 'doc-orphan',
		title: 'Standalone Scratchpad',
		folder: 'scratch',
		content: 'An isolated draft note waiting for backlinks #draft'
	}
];

export const COMPLEX_MARKDOWN_VECTOR = `# Atlas Architecture Specification

- [ ] Verify offline CRDT convergence
- [x] Implement SM-2 scheduler

| Engine | Target | Status |
| --- | --- | --- |
| CRDT RGA | < 200ms / 10k ops | Active |
| BM25 | < 50ms search | Active |

$$
EF' = EF + (0.1 - (5 - q)(0.08 + (5 - q)0.02))
$$

\`\`\`javascript
const merge = (a, b) => [...a, ...b];
console.log(merge([1], [2]).length);
\`\`\`

> [!INFO]
> Local-first storage operates offline without any server dependency.

---`;

/**
 * Deterministic CRDT convergence scenario generating ops for two concurrent offline replicas.
 */
export function buildCrdtVectorOps() {
	const genesis = createDocument('golden-doc', 'site-genesis');
	setDocMeta(genesis, 'title', 'Golden Note');
	const b1 = insertBlock(genesis, {
		blockId: 'blk-1',
		blockType: 'h1',
		initialText: 'Atlas Notes'
	});
	const b2 = insertBlock(genesis, {
		blockId: 'blk-2',
		blockType: 'todo',
		originLeft: b1.placementKey,
		props: { checked: false },
		initialText: 'Sync offline'
	});
	const genesisOps = [...genesis.ops];

	// Replica A edits offline
	const repA = createDocument('golden-doc', 'site-alpha');
	mergeOps(repA, genesisOps);
	insertTextAt(repA, 'blk-1', 6, 'CRDT ');
	setBlockProp(repA, 'blk-2', 'checked', true);
	const b3 = insertBlock(repA, {
		blockId: 'blk-3',
		blockType: 'paragraph',
		originLeft: b2.placementKey,
		initialText: 'Alpha paragraph'
	});

	// Replica B edits concurrently offline
	const repB = createDocument('golden-doc', 'site-beta');
	mergeOps(repB, genesisOps);
	insertTextAt(repB, 'blk-1', 6, 'Local ');
	deleteTextRange(repB, 'blk-2', 0, 5); // deletes "Sync "
	insertTextAt(repB, 'blk-2', 0, 'Merge ');
	setBlockProp(repB, 'blk-2', 'priority', 'high');
	insertBlock(repB, {
		blockId: 'blk-4',
		blockType: 'quote',
		originLeft: b2.placementKey,
		initialText: 'Beta insight'
	});
	// Move blk-1 after blk-2 on B while A adds blk-3
	moveBlock(repB, 'blk-1', b2.placementKey);

	return {
		docId: 'golden-doc',
		genesisOps,
		opsA: [...repA.ops],
		opsB: [...repB.ops],
		b3Placement: b3.placementKey
	};
}

/**
 * Execute all 5 Knowledge Core golden vector verifications in JS and return structured report.
 */
export function runJsGoldenVectors() {
	// 1. CRDT Convergence (Order A->B vs Reverse Shuffled B->A)
	const { docId, opsA, opsB } = buildCrdtVectorOps();
	const mergedAB = createDocument(docId, 'verifier-ab');
	mergeOps(mergedAB, opsA);
	mergeOps(mergedAB, opsB);

	const mergedRev = createDocument(docId, 'verifier-ba');
	mergeOps(mergedRev, [...opsB].reverse());
	mergeOps(mergedRev, [...opsA].reverse());

	const resAB = canonicalHash(mergedAB);
	const resRev = canonicalHash(mergedRev);
	const crdtPass =
		resAB.hash === resRev.hash &&
		resAB.snapshot.blocks.length === 4 &&
		resAB.snapshot.blocks.some((b) => b.id === 'blk-2' && b.props.checked === true && b.props.priority === 'high');

	// 2. BM25 Search
	const bm25Hits = bm25Search(GOLDEN_CORPUS, 'crdt offline sync');
	const bm25Pass = bm25Hits.length >= 2 && bm25Hits[0].id === 'doc-crdt' && bm25Hits[0].score > bm25Hits[1].score;

	// 3. Graph PageRank + Ego-Network + FR Layout
	const graph = buildKnowledgeGraph(GOLDEN_CORPUS);
	const ego = computeEgoNetwork('doc-crdt', graph.nodes, graph.edges, graph.pageranks);
	const layout = fruchtermanReingold(graph.nodes, graph.edges, 900, 600, 40);
	const graphPass =
		graph.orphans.includes('doc-orphan') &&
		!graph.orphans.includes('doc-crdt') &&
		ego.hop1.includes('doc-graph') &&
		Object.keys(layout).length === GOLDEN_CORPUS.length;

	// 4. SM-2 Spaced Repetition
	const s1 = sm2Schedule({ ef: 2.5, intervalDays: 0, reps: 0 }, 'good', 0);
	const s2 = sm2Schedule(s1, 'good', s1.dueAt);
	const s3 = sm2Schedule(s2, 'good', s2.dueAt);
	const s4 = sm2Schedule(s3, 'again', s3.dueAt);
	const sm2Pass =
		s1.intervalDays === 1 &&
		s2.intervalDays === 6 &&
		s3.intervalDays === 15 &&
		s4.intervalDays === 1 &&
		s4.reps === 0;

	// 5. Markdown AST Lossless Round-Trip
	const parsed = parseMarkdown(COMPLEX_MARKDOWN_VECTOR);
	const exported = serializeMarkdown(parsed);
	const mdPass = exported === COMPLEX_MARKDOWN_VECTOR;

	return {
		allPassed: crdtPass && bm25Pass && graphPass && sm2Pass && mdPass,
		vectors: {
			crdt: {
				passed: crdtPass,
				hash: resAB.hash,
				reverseHash: resRev.hash,
				blockCount: resAB.snapshot.blocks.length,
				canonicalJson: resAB.canonicalJson
			},
			bm25: {
				passed: bm25Pass,
				topId: bm25Hits[0]?.id || null,
				topScore: bm25Hits[0]?.score || 0,
				hits: bm25Hits
			},
			graph: {
				passed: graphPass,
				nodeCount: graph.nodes.length,
				edgeCount: graph.edges.length,
				orphans: graph.orphans,
				pageranks: graph.pageranks,
				egoRelated: ego.related,
				layout
			},
			sm2: {
				passed: sm2Pass,
				sequence: [s1, s2, s3, s4]
			},
			markdown: {
				passed: mdPass,
				blockCount: parsed.length,
				byteLength: exported.length
			}
		}
	};
}
