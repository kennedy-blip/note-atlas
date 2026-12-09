<script>
	import {
		flashcardsStore,
		gradeFlashcard,
		syncFlashcardsFromWorkspace,
		createCustomFlashcard,
		selectPage
	} from '../stores/workspace.js';
	import { computeSrsStats, getDueFlashcards } from '../engines/srsScheduler.js';
	import { sm2Schedule } from '../engines/graphMirror.js';
	import { pushToast } from '../stores/settings.js';
	import SquishCard from './SquishCard.svelte';

	export let dailyCap = 30;

	let flipped = false;
	let includeHeadings = true;
	let newFront = '';
	let newBack = '';

	$: stats = computeSrsStats($flashcardsStore);
	$: dueCards = getDueFlashcards($flashcardsStore, { dailyCap, reviewedToday: stats.reviewedToday });
	$: currentCard = dueCards[0] || null;

	$: previews = currentCard
		? {
				again: sm2Schedule(currentCard, 'again'),
				hard: sm2Schedule(currentCard, 'hard'),
				good: sm2Schedule(currentCard, 'good'),
				easy: sm2Schedule(currentCard, 'easy')
			}
		: null;

	async function handleGrade(grade) {
		if (!currentCard) return;
		const res = await gradeFlashcard(currentCard.id, grade);
		flipped = false;
		if (res) {
			pushToast(`Scheduled "${currentCard.front.slice(0, 28)}" -> +${res.intervalDays}d (EF ${res.ef})`, 'ok');
		}
	}

	async function handleExtract() {
		const count = await syncFlashcardsFromWorkspace({ includeHeadings });
		pushToast(`Synced ${count} flashcards from workspace notes`, 'ok');
	}

	async function handleCreateCard() {
		if (!newFront.trim() || !newBack.trim()) return;
		await createCustomFlashcard(newFront.trim(), newBack.trim());
		newFront = '';
		newBack = '';
		pushToast('Added flashcard to SRS deck', 'ok');
	}

	function handleKey(e) {
		if (!currentCard || ['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) return;
		if (e.code === 'Space') {
			e.preventDefault();
			flipped = !flipped;
		} else if (flipped) {
			if (e.key === '1') handleGrade('again');
			else if (e.key === '2') handleGrade('hard');
			else if (e.key === '3') handleGrade('good');
			else if (e.key === '4') handleGrade('easy');
		}
	}
</script>

<svelte:window on:keydown={handleKey} />

<div class="srs-wrap">
	<!-- Stats Strip -->
	<div class="stats-grid">
		<div class="stat-pill glass-panel">
			<span class="st-val">{stats.dueCount}</span>
			<span class="st-lbl">Due Now</span>
		</div>
		<div class="stat-pill glass-panel">
			<span class="st-val">{stats.retentionPct}%</span>
			<span class="st-lbl">Retention</span>
		</div>
		<div class="stat-pill glass-panel">
			<span class="st-val">{stats.streakDays}d</span>
			<span class="st-lbl">Streak</span>
		</div>
		<div class="stat-pill glass-panel">
			<span class="st-val">{stats.reviewedToday}/{dailyCap}</span>
			<span class="st-lbl">Daily Cap</span>
		</div>
	</div>

	<div class="srs-controls">
		<label class="cap-lbl">
			Daily Cap:
			<input type="number" min="1" max="200" bind:value={dailyCap} class="cap-in" />
		</label>
		<label class="cap-lbl">
			<input type="checkbox" bind:checked={includeHeadings} /> Auto Q/A from Headings
		</label>
		<button type="button" class="chip-btn active" on:click={handleExtract}>
			↻ Scan Notes for Cards
		</button>
	</div>

	<!-- Active Card Review Stage -->
	{#if currentCard}
		<SquishCard as="button" onClick={() => (flipped = !flipped)}>
			<div class="card-stage">
				<div class="card-meta">
					<span>From: {currentCard.pageTitle}</span>
					<span>EF {currentCard.ef.toFixed(2)} · Reps {currentCard.reps} · Int {currentCard.intervalDays}d</span>
				</div>
				<div class="card-front">{currentCard.front}</div>
				{#if flipped}
					<div class="card-divider"></div>
					<div class="card-back">{currentCard.back}</div>
				{:else}
					<div class="flip-hint">Click or press Space to reveal answer</div>
				{/if}
			</div>
		</SquishCard>

		{#if flipped && previews}
			<div class="grade-row">
				<button type="button" class="grade-btn again" on:click={() => handleGrade('again')}>
					<strong>1 · Again</strong>
					<span>+{previews.again.intervalDays}d (reset)</span>
				</button>
				<button type="button" class="grade-btn hard" on:click={() => handleGrade('hard')}>
					<strong>2 · Hard</strong>
					<span>+{previews.hard.intervalDays}d</span>
				</button>
				<button type="button" class="grade-btn good" on:click={() => handleGrade('good')}>
					<strong>3 · Good</strong>
					<span>+{previews.good.intervalDays}d</span>
				</button>
				<button type="button" class="grade-btn easy" on:click={() => handleGrade('easy')}>
					<strong>4 · Easy</strong>
					<span>+{previews.easy.intervalDays}d</span>
				</button>
			</div>
		{/if}
	{:else}
		<div class="deck-done glass-panel">
			<strong>🎉 All due flashcards reviewed!</strong>
			<p>Add `#card` tags or Toggle blocks to any note, or create a manual card below.</p>
		</div>
	{/if}

	<!-- Quick Manual Card Creator -->
	<div class="new-card-box glass-panel">
		<strong>+ Create Flashcard</strong>
		<input type="text" class="mini-in" placeholder="Front (question / prompt)..." bind:value={newFront} />
		<textarea rows="2" class="mini-in" placeholder="Back (answer)..." bind:value={newBack}></textarea>
		<button type="button" class="chip-btn active" on:click={handleCreateCard}>Add to SRS Deck</button>
	</div>

	<!-- All Cards List -->
	<div class="deck-list">
		<div class="list-head">All Scheduled Cards ({$flashcardsStore.length})</div>
		{#each $flashcardsStore.slice(0, 16) as c}
			<div class="deck-row glass-panel">
				<div>
					<div class="deck-q">{c.front}</div>
					<div class="deck-sub">
						EF {c.ef} · Interval {c.intervalDays}d · Next: {new Date(c.dueAt).toLocaleDateString()}
					</div>
				</div>
				{#if c.pageId}
					<button type="button" class="chip-btn" on:click={() => selectPage(c.pageId)}>Open Note</button>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	.srs-wrap {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.stats-grid {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 8px;
	}

	.stat-pill {
		padding: 8px;
		border-radius: 12px;
		text-align: center;
		display: flex;
		flex-direction: column;
	}

	.st-val {
		font-size: 18px;
		font-weight: 800;
		color: var(--accent);
	}

	.st-lbl {
		font-size: 11px;
		color: var(--text-muted);
	}

	.srs-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		font-size: 12px;
	}

	.cap-lbl {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}

	.cap-in {
		width: 56px;
		padding: 3px 6px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
	}

	.card-stage {
		padding: 18px;
		width: 100%;
		min-height: 160px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.card-meta {
		display: flex;
		justify-content: space-between;
		font-size: 11px;
		color: var(--text-muted);
	}

	.card-front {
		font-size: 17px;
		font-weight: 700;
	}

	.card-divider {
		height: 1px;
		background: var(--border-hairline);
	}

	.card-back {
		font-size: 14px;
		white-space: pre-wrap;
		color: var(--ok);
	}

	.flip-hint {
		margin-top: auto;
		font-size: 12px;
		color: var(--text-faint);
	}

	.grade-row {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 8px;
	}

	.grade-btn {
		padding: 9px 6px;
		border-radius: 12px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		cursor: pointer;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		font-size: 12px;
	}

	.grade-btn span {
		font-size: 10.5px;
		color: var(--text-muted);
	}

	.grade-btn.again:hover {
		border-color: var(--danger);
	}
	.grade-btn.hard:hover {
		border-color: var(--warn);
	}
	.grade-btn.good:hover {
		border-color: var(--accent);
	}
	.grade-btn.easy:hover {
		border-color: var(--ok);
	}

	.deck-done,
	.new-card-box {
		padding: 12px;
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.mini-in {
		width: 100%;
		padding: 6px 10px;
		border-radius: 10px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
	}

	.deck-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.list-head {
		font-size: 12px;
		font-weight: 700;
		color: var(--text-muted);
	}

	.deck-row {
		padding: 8px 10px;
		border-radius: 10px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.deck-q {
		font-size: 13px;
		font-weight: 600;
	}

	.deck-sub {
		font-size: 11px;
		color: var(--text-muted);
	}
</style>
