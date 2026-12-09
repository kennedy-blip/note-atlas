/**
 * NOTE-ATLAS Backlinks & Related Notes Engine.
 * Uses `graphMirror.js` for directed graph, PageRank, Ego-Network, and BM25 unlinked suggestions.
 */

import {
	bm25Search,
	buildKnowledgeGraph,
	computeEgoNetwork,
	extractWikilinksAndTags
} from './graphMirror.js';

function escapeRegex(s) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function computeWorkspaceGraph(pages) {
	const active = (pages || []).filter((p) => !p.trashed);
	const graphDocs = active.map((p) => ({
		id: p.id,
		title: p.title || 'Untitled',
		folder: p.folder || 'root',
		content: (p.blocks || []).map((b) => `${b.text || ''} ${b.props?.body || ''}`).join('\n')
	}));
	return buildKnowledgeGraph(graphDocs);
}

/**
 * Find Linked Mentions, Unlinked Mentions (BM25 + substring), and Related Notes for `targetPage`.
 */
export function computeBacklinksForPage(targetPage, allPages, graphData = null) {
	if (!targetPage) {
		return { linked: [], unlinked: [], related: [] };
	}

	const active = (allPages || []).filter((p) => !p.trashed);
	const targetTitle = (targetPage.title || '').trim();
	const targetLower = targetTitle.toLowerCase();
	const linked = [];
	const unlinked = [];
	const linkedPageIds = new Set();

	for (const p of active) {
		if (p.id === targetPage.id) continue;
		let hasLinked = false;
		for (const blk of p.blocks || []) {
			const txt = blk.text || '';
			const { wikilinks } = extractWikilinksAndTags(txt);
			const matchedLink = wikilinks.find(
				(w) => w.target === targetPage.id || w.target.toLowerCase() === targetLower
			);
			if (matchedLink) {
				hasLinked = true;
				linkedPageIds.add(p.id);
				linked.push({
					sourcePageId: p.id,
					sourceTitle: p.title || 'Untitled',
					blockId: blk.id,
					excerpt: txt.slice(0, 160),
					rawLink: matchedLink.raw
				});
			}
		}

		// Check unlinked literal title mentions when title >= 3 chars
		if (!hasLinked && targetLower.length >= 3) {
			const re = new RegExp(`(?<!\\[\\[)\\b${escapeRegex(targetTitle)}\\b(?![^\\[]*\\]\\])`, 'i');
			for (const blk of p.blocks || []) {
				const txt = blk.text || '';
				if (re.test(txt)) {
					unlinked.push({
						sourcePageId: p.id,
						sourceTitle: p.title || 'Untitled',
						blockId: blk.id,
						excerpt: txt.slice(0, 160),
						reason: 'Exact title mention'
					});
					break;
				}
			}
		}
	}

	// Supplement unlinked mentions with BM25 term-overlap suggestions if few literal matches
	if (targetTitle.length >= 2) {
		const candidateDocs = active
			.filter((p) => p.id !== targetPage.id && !linkedPageIds.has(p.id) && !unlinked.some((u) => u.sourcePageId === p.id))
			.map((p) => ({
				id: p.id,
				title: p.title || 'Untitled',
				content: (p.blocks || []).map((b) => b.text || '').join(' ')
			}));

		const targetBody = (targetPage.blocks || []).map((b) => b.text || '').join(' ').slice(0, 180);
		const bm25Hints = bm25Search(candidateDocs, `${targetTitle} ${targetBody}`, { limit: 4 });
		for (const hint of bm25Hints) {
			if (hint.score >= 0.45) {
				const srcPage = active.find((p) => p.id === hint.id);
				const firstTextBlk = (srcPage?.blocks || []).find((b) => (b.text || '').trim().length > 0);
				if (srcPage && firstTextBlk) {
					unlinked.push({
						sourcePageId: srcPage.id,
						sourceTitle: srcPage.title || 'Untitled',
						blockId: firstTextBlk.id,
						excerpt: firstTextBlk.text.slice(0, 160),
						reason: `BM25 overlap (${hint.matchedTerms.slice(0, 3).join(', ')})`,
						isBm25Suggestion: true
					});
				}
			}
		}
	}

	const g = graphData || computeWorkspaceGraph(active);
	const ego = computeEgoNetwork(targetPage.id, g.nodes, g.edges, g.pageranks, 6);

	return {
		linked,
		unlinked,
		related: ego.related,
		ego
	};
}

/**
 * Convert an unlinked mention inside `blockText` into a `[[Target Title]]` wikilink.
 */
export function convertMentionToWikilink(blockText, targetTitle) {
	if (!targetTitle) return blockText;
	const re = new RegExp(`(?<!\\[\\[)\\b(${escapeRegex(targetTitle)})\\b(?![^\\[]*\\]\\])`, 'i');
	if (re.test(blockText)) {
		return blockText.replace(re, `[[$1]]`);
	}
	return `${blockText.trim()} [[${targetTitle}]]`;
}
