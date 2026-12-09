/**
 * NOTE-ATLAS Flashcard Generator:
 * Extracts flashcards from `#card`-tagged blocks, `toggle` blocks, or heading + body Q/A pairs,
 * preserving existing SRS scheduling state when updating decks.
 */

export function extractCardsFromPage(page, { includeHeadings = true } = {}) {
	if (!page || page.trashed) return [];
	const blocks = page.blocks || [];
	const extracted = [];

	for (let i = 0; i < blocks.length; i++) {
		const b = blocks[i];
		const text = (b.text || '').trim();
		if (!text) continue;

		// 1. Toggle block (explicit #card or toggle with non-empty body)
		if (b.type === 'toggle' && (text.includes('#card') || (b.props?.body || '').trim().length > 0)) {
			const cleanFront = text.replace(/#card/gi, '').trim();
			const back = (b.props?.body || '').trim() || 'Review toggle contents';
			extracted.push({
				id: `fc:${page.id}:${b.id}`,
				pageId: page.id,
				pageTitle: page.title || 'Untitled',
				blockId: b.id,
				sourceType: 'toggle',
				front: cleanFront,
				back,
				tags: ['card', page.folder || 'notes']
			});
			continue;
		}

		// 2. Explicit #card tag on any block (`Front :: Back` or next block as answer)
		if (text.toLowerCase().includes('#card')) {
			const stripped = text.replace(/#card/gi, '').trim();
			let front = stripped;
			let back = '';
			if (stripped.includes('::')) {
				const parts = stripped.split('::');
				front = parts[0].trim();
				back = parts.slice(1).join('::').trim();
			} else if (i + 1 < blocks.length && (blocks[i + 1].text || '').trim()) {
				back = blocks[i + 1].text.trim();
			} else {
				back = `From page "${page.title || 'Untitled'}"`;
			}
			if (front) {
				extracted.push({
					id: `fc:${page.id}:${b.id}`,
					pageId: page.id,
					pageTitle: page.title || 'Untitled',
					blockId: b.id,
					sourceType: 'tag',
					front,
					back,
					tags: ['card', page.folder || 'notes']
				});
			}
			continue;
		}

		// 3. Auto Q/A from headings ending with `?` or followed by list/paragraph
		if (includeHeadings && (b.type === 'h2' || b.type === 'h3') && (text.endsWith('?') || i + 1 < blocks.length)) {
			const answerParts = [];
			let j = i + 1;
			while (j < blocks.length && ['paragraph', 'bullet', 'number', 'todo', 'math', 'code'].includes(blocks[j].type)) {
				const ans = (blocks[j].text || '').trim();
				if (ans) answerParts.push(blocks[j].type === 'bullet' ? `• ${ans}` : ans);
				j++;
				if (answerParts.length >= 4) break;
			}
			if (answerParts.length > 0 && (text.endsWith('?') || text.length >= 8)) {
				extracted.push({
					id: `fc:${page.id}:${b.id}`,
					pageId: page.id,
					pageTitle: page.title || 'Untitled',
					blockId: b.id,
					sourceType: 'heading',
					front: text.endsWith('?') ? text : `Explain: ${text}`,
					back: answerParts.join('\n'),
					tags: ['auto-qa', page.folder || 'notes']
				});
			}
		}
	}

	return extracted;
}

export function mergeExtractedCards(existingCards, candidateCards, nowMs = Date.now()) {
	const byId = new Map((existingCards || []).map((c) => [c.id, c]));
	for (const cand of candidateCards) {
		const prev = byId.get(cand.id);
		if (prev) {
			byId.set(cand.id, {
				...prev,
				front: cand.front,
				back: cand.back,
				pageTitle: cand.pageTitle,
				tags: cand.tags
			});
		} else {
			byId.set(cand.id, {
				...cand,
				ef: 2.5,
				intervalDays: 0,
				reps: 0,
				lapses: 0,
				dueAt: nowMs,
				createdAt: nowMs,
				history: []
			});
		}
	}
	return Array.from(byId.values());
}
