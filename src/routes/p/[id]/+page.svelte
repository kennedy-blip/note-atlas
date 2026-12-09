<script>
	import { page } from '$app/stores';
	import { selectPage, workspaceReady } from '$lib/stores/workspace.js';
	import { openDrawer } from '$lib/stores/settings.js';
	import BlockEditor from '$lib/components/BlockEditor.svelte';

	$: if ($workspaceReady && $page.params?.id) {
		selectPage($page.params.id);
	}
</script>

{#if $workspaceReady}
	<BlockEditor onOpenScanForBlock={() => openDrawer('gatekeeper')} />
{:else}
	<div class="boot-hint">Loading page...</div>
{/if}

<style>
	.boot-hint {
		padding: 36px;
		text-align: center;
		color: var(--text-muted);
	}
</style>
