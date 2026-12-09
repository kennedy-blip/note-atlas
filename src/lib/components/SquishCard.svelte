<script>
	import { spring } from 'svelte/motion';

	export let as = 'div';
	export let className = '';
	export let clickable = true;
	export let onClick = null;

	// Hooke's law tactile spring: F = -k*(x - target) - c*v
	// Svelte's stiffness maps to k (spring constant), damping maps to c (viscous damping ratio).
	const scale = spring(1, { stiffness: 0.24, damping: 0.58 });

	function onEnter() {
		if (clickable) scale.set(1.015);
	}
	function onLeave() {
		scale.set(1);
	}
	function onDown() {
		if (clickable) scale.set(0.96);
	}
	function onUp() {
		if (clickable) scale.set(1.015);
	}
</script>

{#if as === 'button'}
	<button
		type="button"
		class={`atlas-squish glass-panel glass-specular ${className}`}
		style={`transform: scale(${$scale});`}
		on:mouseenter={onEnter}
		on:mouseleave={onLeave}
		on:pointerdown={onDown}
		on:pointerup={onUp}
		on:click={onClick}
	>
		<slot />
	</button>
{:else}
	<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
	<div
		class={`atlas-squish glass-panel glass-specular ${className}`}
		style={`transform: scale(${$scale});`}
		on:mouseenter={onEnter}
		on:mouseleave={onLeave}
		on:pointerdown={onDown}
		on:pointerup={onUp}
		on:click={onClick}
	>
		<slot />
	</div>
{/if}

<style>
	.atlas-squish {
		border-radius: 14px;
		will-change: transform;
		text-align: left;
	}
</style>
