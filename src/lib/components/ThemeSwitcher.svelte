<script>
	import { THEMES, currentTheme, applyTheme, ecoAutoReason } from '../stores/theme.js';

	export let compact = true;
</script>

<div class="theme-switcher" role="group" aria-label="Theme selector">
	{#each THEMES as t}
		<button
			type="button"
			class="chip-btn"
			class:active={$currentTheme === t.id}
			title={t.id === 'eco' && $ecoAutoReason ? `${t.label} (${$ecoAutoReason})` : t.label}
			on:click={() => applyTheme(t.id)}
		>
			{#if t.id === 'obsidian'}🌑
			{:else if t.id === 'daylight'}☀
			{:else if t.id === 'darkroom'}🔴
			{:else}🔋{/if}
			{#if !compact || $currentTheme === t.id}
				<span>{t.short}</span>
			{/if}
		</button>
	{/each}
</div>

<style>
	.theme-switcher {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
</style>
