<script>
	import { viewportMode, setViewportMode } from '../stores/settings.js';
</script>

{#if $viewportMode === 'mobile'}
	<div class="phone-frame-stage">
		<div class="phone-bezel" role="region" aria-label="Mobile APK 390x844 Preview">
			<div class="phone-notch" aria-hidden="true"></div>
			<div class="phone-screen">
				<slot />
			</div>
		</div>
		<button
			type="button"
			class="chip-btn frame-exit-btn no-print"
			on:click={() => setViewportMode('desktop')}
		>
			🖥 Exit Mobile 390×844 Preview
		</button>
	</div>
{:else}
	<slot />
{/if}

<style>
	.frame-exit-btn {
		position: fixed;
		top: 14px;
		right: 18px;
		z-index: 60;
		background: var(--surface-strong);
	}
</style>
