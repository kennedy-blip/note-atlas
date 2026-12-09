<script>
	import { tweened } from 'svelte/motion';
	import { cubicOut } from 'svelte/easing';
	import { activePage } from '../stores/workspace.js';
	import { zenActive, zenWordGoal, ambientSound, setAssistPreset, assistPreset } from '../stores/settings.js';
	import { sensorsState } from '../stores/sensors.js';
	import { computeDocumentMetrics, computeWordGoalProgress } from '../engines/zenWriter.js';
	import { startAmbientSound, stopAmbientSound, setAmbientVolume } from '../engines/audioEngine.js';

	export let embedded = false;

	let volume = 0.25;

	$: metrics = computeDocumentMetrics($activePage?.blocks || []);
	$: goalRatio = computeWordGoalProgress(metrics.words, $zenWordGoal);
	$: stillness = $sensorsState.motion.stillnessLevel ?? 0.65;

	const zenBarOpacity = tweened(0, { duration: 320, easing: cubicOut });
	$: zenBarOpacity.set($zenActive ? 1 : 0);

	function chooseAmbient(mode) {
		ambientSound.set(mode);
		if (typeof localStorage !== 'undefined') localStorage.setItem('note_atlas_ambient_v1', mode);
		if (mode === 'off') stopAmbientSound();
		else startAmbientSound(mode, volume);
	}

	function toggleZen() {
		if ($zenActive) {
			zenActive.set(false);
			if ($assistPreset === 'zen') setAssistPreset('writer');
		} else {
			zenActive.set(true);
		}
	}
</script>

{#if embedded}
	<div class="zen-card glass-panel">
		<div class="zen-row">
			<div>
				<strong>🧘 Zen Writer Focus</strong>
				<div class="zen-sub">{metrics.words} words · ~{metrics.readingMinutes} min read · Breathing sync {Math.round(stillness * 100)}%</div>
			</div>
			<button type="button" class="chip-btn" class:active={$zenActive} on:click={toggleZen}>
				{$zenActive ? 'Exit Zen' : 'Enter Zen'}
			</button>
		</div>

		<div class="zen-row">
			<label class="goal-lbl">
				Word Goal:
				<input
					type="number"
					min="50"
					max="20000"
					step="50"
					class="goal-in"
					bind:value={$zenWordGoal}
				/>
			</label>
			<div class="goal-bar"><div class="goal-fill" style={`width: ${Math.round(goalRatio * 100)}%;`}></div></div>
			<span class="zen-pct">{Math.round(goalRatio * 100)}%</span>
		</div>

		<div class="zen-row">
			<span>Soundscape:</span>
			<div class="sound-pills">
				{#each [['off', 'Muted'], ['rain', '🌧 Rain'], ['fireplace', '🔥 Fire'], ['brown', '🌊 Brown']] as [id, label]}
					<button
						type="button"
						class="chip-btn"
						class:active={$ambientSound === id}
						on:click={() => chooseAmbient(id)}
					>
						{label}
					</button>
				{/each}
			</div>
			{#if $ambientSound !== 'off'}
				<input
					type="range"
					min="0.05"
					max="0.7"
					step="0.05"
					bind:value={volume}
					on:input={() => setAmbientVolume(volume)}
					title="Soundscape volume"
				/>
			{/if}
		</div>
	</div>
{:else if $zenActive}
	<div class="zen-hud glass-panel no-print" style={`opacity: ${$zenBarOpacity};`}>
		<span>🧘 {metrics.words} / {$zenWordGoal} words</span>
		<span>·</span>
		<span>~{metrics.readingMinutes} min read</span>
		<span>·</span>
		<button type="button" class="chip-btn" on:click={() => chooseAmbient($ambientSound === 'rain' ? 'off' : 'rain')}>
			{$ambientSound === 'off' ? '🔇 Sound' : `🔊 ${$ambientSound}`}
		</button>
		<button type="button" class="chip-btn active" on:click={toggleZen}>Exit Zen</button>
	</div>
{/if}

<style>
	.zen-hud {
		position: fixed;
		bottom: 18px;
		left: 50%;
		transform: translateX(-50%);
		padding: 6px 14px;
		border-radius: 999px;
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 12px;
		z-index: 38;
	}

	.zen-card {
		padding: 12px;
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.zen-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.zen-sub {
		font-size: 11.5px;
		color: var(--text-muted);
	}

	.goal-lbl {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
	}

	.goal-in {
		width: 72px;
		padding: 3px 6px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
	}

	.goal-bar {
		flex: 1;
		min-width: 90px;
		height: 7px;
		border-radius: 999px;
		background: var(--surface-subtle);
		overflow: hidden;
	}

	.goal-fill {
		height: 100%;
		background: var(--ok);
	}

	.zen-pct {
		font-size: 12px;
		font-weight: 700;
		color: var(--ok);
	}

	.sound-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
</style>
