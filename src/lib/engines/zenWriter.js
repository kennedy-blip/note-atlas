/**
 * NOTE-ATLAS Zen Writer Metrics & Typewriter Utilities.
 */

export function computeDocumentMetrics(blocks) {
	let words = 0;
	let chars = 0;
	for (const b of blocks || []) {
		const txt = `${b.text || ''} ${b.props?.body || ''}`.trim();
		if (!txt) continue;
		chars += txt.length;
		words += txt.split(/\s+/).filter(Boolean).length;
	}
	const readingMinutes = Math.max(1, Math.ceil(words / 220));
	return { words, chars, readingMinutes };
}

export function computeWordGoalProgress(words, goal = 500) {
	const safeGoal = Math.max(1, goal || 500);
	return Math.min(1, words / safeGoal);
}
