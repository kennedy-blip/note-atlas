/**
 * NOTE-ATLAS Search Index Engine (BM25 + Trigram Fuzzy + Filters + Search-Within-Page).
 * Executes offline in < 50ms.
 */

import { bm25Search, extractWikilinksAndTags } from './graphMirror.js';

export function buildSearchCorpus({ pages = [], databases = [], flashcards = [] }) {
	const corpus = [];

	for (const p of pages) {
		if (p.trashed) continue;
		const fullText = (p.blocks || []).map((b) => `${b.text || ''} ${b.props?.body || ''}`).join('\n');
		const parsed = extractWikilinksAndTags(`${p.title || ''}\n${fullText}`);
		corpus.push({
			id: p.id,
			kind: 'page',
			title: p.title || 'Untitled',
			content: fullText,
			tags: parsed.tags,
			updatedAt: p.updatedAt || 0,
			folder: p.folder || 'root',
			pageId: p.id
		});
	}

	for (const db of databases) {
		const rowText = (db.rows || [])
			.map((r) => Object.values(r.cells || {}).join(' '))
			.join('\n');
		corpus.push({
			id: `db:${db.id}`,
			kind: 'database',
			title: db.title || 'Database',
			content: `${(db.properties || []).map((p) => p.name).join(' ')}\n${rowText}`,
			tags: ['database'],
			updatedAt: db.updatedAt || 0,
			dbId: db.id
		});
	}

	for (const card of flashcards) {
		corpus.push({
			id: `card:${card.id}`,
			kind: 'flashcard',
			title: card.front,
			content: card.back,
			tags: card.tags || ['card'],
			updatedAt: card.updatedAt || 0,
			cardId: card.id,
			pageId: card.pageId
		});
	}

	return corpus;
}

/**
 * Search workspace corpus using BM25 + fuzzy fallback + optional filters.
 */
export function searchWorkspace(corpus, query, filters = {}) {
	let filtered = corpus;

	if (filters.kind && filters.kind !== 'all') {
		filtered = filtered.filter((item) => item.kind === filters.kind);
	}
	if (filters.tag) {
		const needle = filters.tag.toLowerCase().replace(/^#/, '');
		filtered = filtered.filter((item) => (item.tags || []).includes(needle));
	}
	if (filters.afterDate) {
		const minTs = Date.parse(filters.afterDate);
		if (Number.isFinite(minTs)) {
			filtered = filtered.filter((item) => (item.updatedAt || 0) >= minTs);
		}
	}

	if (!query || !query.trim()) {
		return filtered
			.slice()
			.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
			.slice(0, 25)
			.map((item) => ({
				...item,
				score: 1,
				snippet: item.content.slice(0, 120)
			}));
	}

	const byId = new Map(filtered.map((item) => [item.id, item]));
	const hits = bm25Search(filtered, query, { fuzzy: true, limit: 35 });

	return hits.map((hit) => {
		const item = byId.get(hit.id);
		const lowerContent = (item?.content || '').toLowerCase();
		const qFirst = hit.matchedTerms[0] || query.trim().toLowerCase();
		const pos = lowerContent.indexOf(qFirst);
		const start = Math.max(0, pos - 35);
		const snippet = pos >= 0 ? item.content.slice(start, start + 140) : (item?.content || '').slice(0, 140);
		return {
			...item,
			score: hit.score,
			matchedTerms: hit.matchedTerms,
			snippet
		};
	});
}

export function searchWithinPage(page, query) {
	if (!page || !query || !query.trim()) return [];
	const needle = query.trim().toLowerCase();
	const hits = [];
	for (const blk of page.blocks || []) {
		const txt = blk.text || '';
		if (txt.toLowerCase().includes(needle)) {
			hits.push({
				blockId: blk.id,
				type: blk.type,
				text: txt
			});
		}
	}
	return hits;
}
