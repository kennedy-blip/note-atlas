/**
 * NOTE-ATLAS Knowledge Graph, BM25 Search, PageRank, Ego-Network & SM-2 SRS Engine.
 * Bit-identical parity mirror of `python_atlas/graph_search.py`.
 */

import { compareStrings } from './crdtSync.js';

export const BM25_K1 = 1.5;
export const BM25_B = 0.75;
export const PAGERANK_DAMPING = 0.85;
export const PAGERANK_ITERATIONS = 40;
export const MS_PER_DAY = 86400000;

/**
 * Deterministic half-up integer rounding matching Python `math.floor(x + 0.5)`.
 * Avoids IEEE/banker's rounding discrepancies between JS and Python.
 * @param {number} x
 * @returns {number}
 */
export function roundHalfUp(x) {
	return Math.floor(x + 0.5);
}

/**
 * Round to fixed decimal places deterministically.
 * @param {number} val
 * @param {number} [decimals]
 * @returns {number}
 */
export function roundFixed(val, decimals = 8) {
	const factor = 10 ** decimals;
	return Math.round(val * factor) / factor;
}

/**
 * Deterministic lowercase alphanumeric tokenizer.
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
	if (!text) return [];
	const matches = String(text).toLowerCase().match(/[a-z0-9]+/g);
	return matches ? matches : [];
}

/**
 * Build character trigram set for fuzzy similarity.
 * @param {string} text
 * @returns {Set<string>}
 */
export function charTrigrams(text) {
	const clean = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	const out = new Set();
	if (!clean) return out;
	const padded = `  ${clean}  `;
	for (let i = 0; i <= padded.length - 3; i++) {
		out.add(padded.slice(i, i + 3));
	}
	return out;
}

/**
 * Trigram Jaccard similarity [0..1].
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function trigramSimilarity(a, b) {
	const sa = charTrigrams(a);
	const sb = charTrigrams(b);
	if (sa.size === 0 || sb.size === 0) return 0;
	let inter = 0;
	for (const g of sa) {
		if (sb.has(g)) inter++;
	}
	const union = sa.size + sb.size - inter;
	return union === 0 ? 0 : inter / union;
}

/**
 * BM25 ranking over docs `[{ id, title, content, tags? }]` with k1=1.5, b=0.75.
 * Title tokens receive 2x weight identically in Python and JS.
 * @param {Array<{id: string, title?: string, content?: string}>} docs
 * @param {string} query
 * @param {{ fuzzy?: boolean, limit?: number }} [options]
 * @returns {Array<{id: string, title: string, score: number, matchedTerms: string[]}>}
 */
export function bm25Search(docs, query, options = {}) {
	const { fuzzy = false, limit = 50 } = options;
	const queryTokens = tokenize(query);
	const uniqueQuery = [];
	const seenQ = new Set();
	for (const t of queryTokens) {
		if (!seenQ.has(t)) {
			seenQ.add(t);
			uniqueQuery.push(t);
		}
	}

	if (!docs || docs.length === 0 || uniqueQuery.length === 0) return [];

	const N = docs.length;
	const tokenizedDocs = [];
	const df = Object.create(null);
	let totalLen = 0;

	for (let i = 0; i < N; i++) {
		const d = docs[i];
		const titleToks = tokenize(d.title || '');
		const bodyToks = tokenize(d.content || '');
		const combined = titleToks.concat(titleToks, bodyToks);
		const tf = Object.create(null);
		for (let j = 0; j < combined.length; j++) {
			const tok = combined[j];
			tf[tok] = (tf[tok] || 0) + 1;
		}
		for (const term of Object.keys(tf)) {
			df[term] = (df[term] || 0) + 1;
		}
		totalLen += combined.length;
		tokenizedDocs.push({
			id: d.id,
			title: d.title || '',
			content: d.content || '',
			dl: combined.length,
			tf
		});
	}

	const avgdl = totalLen > 0 ? totalLen / N : 1.0;
	const results = [];

	for (let i = 0; i < tokenizedDocs.length; i++) {
		const doc = tokenizedDocs[i];
		let score = 0;
		const matchedTerms = [];

		for (let q = 0; q < uniqueQuery.length; q++) {
			const term = uniqueQuery[q];
			let tfVal = doc.tf[term] || 0;
			let effectiveDf = df[term] || 0;

			// Prefix expansion in fuzzy mode
			if (tfVal === 0 && fuzzy && term.length >= 2) {
				let prefixHits = 0;
				for (const docTerm of Object.keys(doc.tf)) {
					if (docTerm.startsWith(term)) {
						prefixHits += doc.tf[docTerm] * 0.65;
					}
				}
				if (prefixHits > 0) {
					tfVal = prefixHits;
					effectiveDf = Math.max(1, effectiveDf);
				}
			}

			if (tfVal > 0) {
				const idf = Math.log((N - effectiveDf + 0.5) / (effectiveDf + 0.5) + 1.0);
				const norm = 1.0 - BM25_B + BM25_B * (doc.dl / avgdl);
				const tfScore = (tfVal * (BM25_K1 + 1.0)) / (tfVal + BM25_K1 * norm);
				score += idf * tfScore;
				matchedTerms.push(term);
			}
		}

		if (score === 0 && fuzzy) {
			const simTitle = trigramSimilarity(query, doc.title);
			const simBody = trigramSimilarity(query, doc.content.slice(0, 240));
			const fuzz = Math.max(simTitle * 0.9, simBody * 0.5);
			if (fuzz >= 0.14) {
				score = fuzz * 0.25;
			}
		}

		if (score > 0) {
			results.push({
				id: doc.id,
				title: doc.title,
				score: roundFixed(score, 8),
				matchedTerms
			});
		}
	}

	results.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return compareStrings(a.id, b.id);
	});

	return results.slice(0, limit);
}

/**
 * Extract [[wikilinks]] and #tags from text deterministically.
 * @param {string} text
 * @returns {{ wikilinks: Array<{raw: string, target: string, blockRef: string|null, alias: string|null}>, tags: string[] }}
 */
export function extractWikilinksAndTags(text) {
	const wikilinks = [];
	const tags = [];
	const seenTags = new Set();

	const str = String(text || '');
	const linkRe = /\[\[([^\]]+)\]\]/g;
	let m;
	while ((m = linkRe.exec(str)) !== null) {
		const inner = m[1].trim();
		const [leftPart, aliasPart] = inner.split('|').map((s) => s.trim());
		const hashIdx = leftPart.indexOf('#');
		const target = (hashIdx >= 0 ? leftPart.slice(0, hashIdx) : leftPart).trim();
		const blockRef = hashIdx >= 0 ? leftPart.slice(hashIdx + 1).trim() : null;
		if (target) {
			wikilinks.push({
				raw: m[0],
				target,
				blockRef: blockRef || null,
				alias: aliasPart || null
			});
		}
	}

	const tagRe = /(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9_-]{0,48})/g;
	while ((m = tagRe.exec(str)) !== null) {
		const tag = m[1].toLowerCase();
		if (!seenTags.has(tag)) {
			seenTags.add(tag);
			tags.push(tag);
		}
	}

	return { wikilinks, tags };
}

/**
 * Build canonical directed backlink graph from pages `[{ id, title, folder?, content, tags? }]`.
 * @param {Array<{id: string, title: string, folder?: string, content: string, tags?: string[]}>} pages
 */
export function buildKnowledgeGraph(pages) {
	const sortedPages = [...pages].sort((a, b) => compareStrings(a.id, b.id));
	const byId = Object.create(null);
	const byLowerTitle = Object.create(null);

	for (const p of sortedPages) {
		byId[p.id] = p;
		if (p.title) {
			byLowerTitle[p.title.trim().toLowerCase()] = p.id;
		}
	}

	const nodes = [];
	const edgeSet = new Set();
	const edges = [];
	const degree = Object.create(null);
	const pageTags = Object.create(null);

	for (const p of sortedPages) {
		degree[p.id] = 0;
		const parsed = extractWikilinksAndTags(`${p.title || ''}\n${p.content || ''}`);
		const combinedTags = new Set([...(p.tags || []).map((t) => t.toLowerCase()), ...parsed.tags]);
		pageTags[p.id] = Array.from(combinedTags).sort(compareStrings);
	}

	for (const p of sortedPages) {
		const parsed = extractWikilinksAndTags(p.content || '');
		for (const link of parsed.wikilinks) {
			const targetId = byId[link.target]
				? link.target
				: byLowerTitle[link.target.toLowerCase()] || null;
			if (targetId && targetId !== p.id) {
				const edgeKey = `${p.id}->${targetId}`;
				if (!edgeSet.has(edgeKey)) {
					edgeSet.add(edgeKey);
					edges.push({ source: p.id, target: targetId });
					degree[p.id] += 1;
					degree[targetId] += 1;
				}
			}
		}
	}

	edges.sort((a, b) => {
		const s = compareStrings(a.source, b.source);
		return s !== 0 ? s : compareStrings(a.target, b.target);
	});

	for (const p of sortedPages) {
		nodes.push({
			id: p.id,
			title: p.title || 'Untitled',
			folder: p.folder || 'root',
			tags: pageTags[p.id],
			degree: degree[p.id],
			isOrphan: degree[p.id] === 0
		});
	}

	const pageranks = computePageRank(nodes, edges);
	for (const n of nodes) {
		n.pagerank = pageranks[n.id];
	}

	const orphans = nodes.filter((n) => n.isOrphan).map((n) => n.id);
	return { nodes, edges, orphans, pageranks };
}

/**
 * Deterministic PageRank (damping = 0.85, 40 iterations) with uniform dangling redistribution.
 */
export function computePageRank(nodes, edges, damping = PAGERANK_DAMPING, iterations = PAGERANK_ITERATIONS) {
	const N = nodes.length;
	const ranks = {};
	if (N === 0) return ranks;

	const ids = nodes.map((n) => n.id).sort(compareStrings);
	const outEdges = {};
	for (const id of ids) {
		ranks[id] = 1.0 / N;
		outEdges[id] = [];
	}
	for (const e of edges) {
		if (outEdges[e.source] && ranks[e.target] !== undefined) {
			outEdges[e.source].push(e.target);
		}
	}

	for (let iter = 0; iter < iterations; iter++) {
		let danglingSum = 0;
		const next = {};
		for (const id of ids) next[id] = (1.0 - damping) / N;

		for (const id of ids) {
			const outs = outEdges[id];
			if (outs.length === 0) {
				danglingSum += ranks[id];
			} else {
				const share = (damping * ranks[id]) / outs.length;
				for (let j = 0; j < outs.length; j++) {
					next[outs[j]] += share;
				}
			}
		}

		const danglingShare = (damping * danglingSum) / N;
		for (const id of ids) {
			ranks[id] = next[id] + danglingShare;
		}
	}

	const rounded = {};
	for (const id of ids) {
		rounded[id] = roundFixed(ranks[id], 8);
	}
	return rounded;
}

/**
 * Compute ego-network and ranked related notes for `focusId`.
 */
export function computeEgoNetwork(focusId, nodes, edges, pageranks = null, maxResults = 6) {
	const pr = pageranks || computePageRank(nodes, edges);
	const nodeMap = Object.create(null);
	const adj = Object.create(null);
	for (const n of nodes) {
		nodeMap[n.id] = n;
		adj[n.id] = new Set();
	}
	for (const e of edges) {
		if (adj[e.source] && adj[e.target]) {
			adj[e.source].add(e.target);
			adj[e.target].add(e.source);
		}
	}
	if (!nodeMap[focusId]) {
		return { focusId, hop1: [], hop2: [], related: [] };
	}

	const hop1Set = adj[focusId];
	const hop2Set = new Set();
	for (const n1 of hop1Set) {
		for (const n2 of adj[n1]) {
			if (n2 !== focusId && !hop1Set.has(n2)) {
				hop2Set.add(n2);
			}
		}
	}

	const focusTags = new Set(nodeMap[focusId].tags || []);
	const related = [];

	for (const n of nodes) {
		if (n.id === focusId) continue;
		const isHop1 = hop1Set.has(n.id);
		const isHop2 = hop2Set.has(n.id);

		let sharedNeighbors = 0;
		for (const nb of adj[n.id]) {
			if (hop1Set.has(nb)) sharedNeighbors++;
		}
		let sharedTags = 0;
		for (const t of n.tags || []) {
			if (focusTags.has(t)) sharedTags++;
		}

		const score =
			(isHop1 ? 0.5 : 0) +
			(isHop2 ? 0.22 : 0) +
			sharedNeighbors * 0.15 +
			sharedTags * 0.18 +
			(pr[n.id] || 0) * 0.35;

		if (score > 0.0001) {
			related.push({
				id: n.id,
				title: n.title,
				score: roundFixed(score, 8),
				hop: isHop1 ? 1 : isHop2 ? 2 : 0,
				sharedTags
			});
		}
	}

	related.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return compareStrings(a.id, b.id);
	});

	return {
		focusId,
		hop1: Array.from(hop1Set).sort(compareStrings),
		hop2: Array.from(hop2Set).sort(compareStrings),
		related: related.slice(0, maxResults)
	};
}

/**
 * Deterministic Fruchterman-Reingold force-directed 2D layout.
 * @returns {Record<string, { x: number, y: number }>}
 */
export function fruchtermanReingold(nodes, edges, width = 900, height = 600, iterations = 60) {
	const sorted = [...nodes].sort((a, b) => compareStrings(a.id, b.id));
	const n = sorted.length;
	const pos = {};
	if (n === 0) return pos;

	const cx = width / 2;
	const cy = height / 2;
	const radius = Math.min(width, height) * 0.36;

	for (let i = 0; i < n; i++) {
		const angle = (2 * Math.PI * i) / n;
		pos[sorted[i].id] = {
			x: cx + radius * Math.cos(angle),
			y: cy + radius * Math.sin(angle)
		};
	}

	if (n === 1) {
		pos[sorted[0].id] = { x: roundFixed(cx, 4), y: roundFixed(cy, 4) };
		return pos;
	}

	const area = width * height;
	const k = Math.sqrt(area / n);
	const k2 = k * k;
	let t = Math.min(width, height) * 0.12;
	const disp = Object.create(null);

	for (let iter = 0; iter < iterations; iter++) {
		for (let i = 0; i < n; i++) {
			disp[sorted[i].id] = { x: 0, y: 0 };
		}

		// Repulsive forces
		for (let i = 0; i < n; i++) {
			const u = sorted[i].id;
			for (let j = i + 1; j < n; j++) {
				const v = sorted[j].id;
				const dx = pos[u].x - pos[v].x;
				const dy = pos[u].y - pos[v].y;
				const dist = Math.hypot(dx, dy) || 0.01;
				const rep = k2 / dist;
				const fx = (dx / dist) * rep;
				const fy = (dy / dist) * rep;
				disp[u].x += fx;
				disp[u].y += fy;
				disp[v].x -= fx;
				disp[v].y -= fy;
			}
		}

		// Attractive forces
		for (let eIdx = 0; eIdx < edges.length; eIdx++) {
			const e = edges[eIdx];
			if (!pos[e.source] || !pos[e.target]) continue;
			const dx = pos[e.source].x - pos[e.target].x;
			const dy = pos[e.source].y - pos[e.target].y;
			const dist = Math.hypot(dx, dy) || 0.01;
			const attr = (dist * dist) / k;
			const fx = (dx / dist) * attr;
			const fy = (dy / dist) * attr;
			disp[e.source].x -= fx;
			disp[e.source].y -= fy;
			disp[e.target].x += fx;
			disp[e.target].y += fy;
		}

		// Gravity toward center so orphans stay framed
		for (let i = 0; i < n; i++) {
			const id = sorted[i].id;
			disp[id].x += (cx - pos[id].x) * 0.05;
			disp[id].y += (cy - pos[id].y) * 0.05;
		}

		const temp = t * (1 - iter / iterations);
		const pad = 40;
		for (let i = 0; i < n; i++) {
			const id = sorted[i].id;
			const d = disp[id];
			const mag = Math.hypot(d.x, d.y) || 0.01;
			const step = Math.min(mag, temp);
			pos[id].x = Math.min(width - pad, Math.max(pad, pos[id].x + (d.x / mag) * step));
			pos[id].y = Math.min(height - pad, Math.max(pad, pos[id].y + (d.y / mag) * step));
		}
	}

	for (const id of Object.keys(pos)) {
		pos[id].x = roundFixed(pos[id].x, 4);
		pos[id].y = roundFixed(pos[id].y, 4);
	}
	return pos;
}

const GRADE_MAP = {
	again: 1,
	hard: 3,
	good: 4,
	easy: 5
};

/**
 * Normalize numeric (0..5) or named ('again'|'hard'|'good'|'easy') SM-2 grade.
 * @param {number | string} grade
 * @returns {number}
 */
export function normalizeSm2Grade(grade) {
	if (typeof grade === 'string') {
		const key = grade.trim().toLowerCase();
		if (key in GRADE_MAP) return GRADE_MAP[key];
	}
	const num = Number(grade);
	if (!Number.isFinite(num)) return 4;
	return Math.max(0, Math.min(5, Math.round(num)));
}

/**
 * SM-2 Spaced Repetition Variant:
 * EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))  (clamped >= 1.3)
 * I_1 = 1 day, I_2 = 6 days, I_n = roundHalfUp(I_{n-1} * EF')
 *
 * @param {{ ef?: number, intervalDays?: number, reps?: number, lapses?: number }} card
 * @param {number | string} grade
 * @param {number} [nowMs]
 */
export function sm2Schedule(card, grade, nowMs = 0) {
	const q = normalizeSm2Grade(grade);
	const prevEf = typeof card?.ef === 'number' ? card.ef : 2.5;
	const prevInterval = typeof card?.intervalDays === 'number' ? card.intervalDays : 0;
	const prevReps = typeof card?.reps === 'number' ? card.reps : 0;
	const prevLapses = typeof card?.lapses === 'number' ? card.lapses : 0;

	const diff = 5 - q;
	const rawEf = prevEf + (0.1 - diff * (0.08 + diff * 0.02));
	const efNext = roundFixed(Math.max(1.3, rawEf), 6);

	let repsNext;
	let intervalDays;
	let lapsesNext = prevLapses;

	if (q < 3) {
		repsNext = 0;
		intervalDays = 1;
		lapsesNext += 1;
	} else {
		if (prevReps === 0) {
			intervalDays = 1;
		} else if (prevReps === 1) {
			intervalDays = 6;
		} else {
			intervalDays = Math.max(1, roundHalfUp(prevInterval * efNext));
		}
		repsNext = prevReps + 1;
	}

	const dueAt = nowMs + intervalDays * MS_PER_DAY;
	return {
		q,
		ef: efNext,
		intervalDays,
		reps: repsNext,
		lapses: lapsesNext,
		dueAt,
		requeueInSession: q < 3
	};
}
