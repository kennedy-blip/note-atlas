/**
 * NOTE-ATLAS Spaced Repetition Scheduler (SM-2 Variant).
 * Delegates exact schedule math to `graphMirror.js` for bit-identical Python parity.
 */

import { sm2Schedule, MS_PER_DAY } from './graphMirror.js';

export function reviewFlashcard(card, grade, nowMs = Date.now()) {
	const result = sm2Schedule(card, grade, nowMs);
	const history = [...(card.history || []), { grade: result.q, at: nowMs, intervalDays: result.intervalDays }];
	return {
		...card,
		ef: result.ef,
		intervalDays: result.intervalDays,
		reps: result.reps,
		lapses: result.lapses,
		dueAt: result.dueAt,
		lastReviewedAt: nowMs,
		requeueInSession: result.requeueInSession,
		history
	};
}

export function getDueFlashcards(cards, { nowMs = Date.now(), dailyCap = 30, reviewedToday = 0 } = {}) {
	const remainingQuota = Math.max(0, dailyCap - reviewedToday);
	const due = (cards || [])
		.filter((c) => (c.dueAt ?? 0) <= nowMs || c.requeueInSession)
		.sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
	return due.slice(0, remainingQuota);
}

export function computeSrsStats(cards, nowMs = Date.now()) {
	const list = cards || [];
	let dueCount = 0;
	let matureCount = 0;
	let totalReviews = 0;
	let passedReviews = 0;

	const dayBuckets = new Set();
	for (const c of list) {
		if ((c.dueAt ?? 0) <= nowMs) dueCount++;
		if ((c.intervalDays || 0) >= 6) matureCount++;
		for (const h of c.history || []) {
			totalReviews++;
			if (h.grade >= 3) passedReviews++;
			const dayKey = new Date(h.at).toISOString().slice(0, 10);
			dayBuckets.add(dayKey);
		}
	}

	// Streak calculation ending today or yesterday
	let streakDays = 0;
	const todayIso = new Date(nowMs).toISOString().slice(0, 10);
	let cursorMs = dayBuckets.has(todayIso) ? nowMs : nowMs - MS_PER_DAY;
	while (dayBuckets.has(new Date(cursorMs).toISOString().slice(0, 10))) {
		streakDays++;
		cursorMs -= MS_PER_DAY;
	}

	const retentionPct = totalReviews === 0 ? 100 : Math.round((passedReviews / totalReviews) * 100);
	const reviewedToday = list.filter(
		(c) => c.lastReviewedAt && new Date(c.lastReviewedAt).toISOString().slice(0, 10) === todayIso
	).length;

	return {
		totalCards: list.length,
		dueCount,
		matureCount,
		totalReviews,
		retentionPct,
		streakDays,
		reviewedToday
	};
}
