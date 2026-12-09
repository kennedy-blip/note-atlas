<script>
	import { filterSlashCommands } from '../engines/blockModel.js';
	import { currentRole, hasCapability } from '../stores/role.js';

	export let open = false;
	export let query = '';
	export let selectedIndex = 0;
	export let onSelect = () => {};
	export let onClose = () => {};

	$: items = filterSlashCommands(query);
	$: clampedIdx = items.length > 0 ? Math.max(0, Math.min(selectedIndex, items.length - 1)) : 0;

	function choose(item) {
		if (item.tier === 'pro' && !hasCapability($currentRole, 'advanced_blocks')) {
			onSelect({ ...item, blockedByRole: true });
			return;
		}
		onSelect(item);
	}
</script>

{#if open}
	<div class="slash-menu glass-panel glass-specular" role="listbox" aria-label="Slash commands">
		<div class="slash-header">
			<span>Insert or Turn Into</span>
			<span class="slash-hint">{items.length} blocks · ↑↓ Enter</span>
		</div>
		<div class="slash-list">
			{#each items as item, idx}
				{@const locked = item.tier === 'pro' && !hasCapability($currentRole, 'advanced_blocks')}
				<button
					type="button"
					class="slash-item"
					class:selected={idx === clampedIdx}
					class:locked
					role="option"
					aria-selected={idx === clampedIdx}
					on:mousedown|preventDefault={() => choose(item)}
				>
					<span class="slash-ico">{item.icon}</span>
					<div class="slash-meta">
						<div class="slash-label">
							{item.label}
							{#if item.shortcut}
								<code class="slash-sc">{item.shortcut.trim()}</code>
							{/if}
							{#if locked}
								<span class="pro-badge">PRO</span>
							{/if}
						</div>
						<div class="slash-desc">{item.hint}</div>
					</div>
				</button>
			{/each}
			{#if items.length === 0}
				<div class="slash-empty">No matching blocks. Press Esc to close.</div>
			{/if}
		</div>
		<div class="slash-foot">
			<button type="button" class="icon-close" on:click={onClose}>Esc to close</button>
		</div>
	</div>
{/if}

<style>
	.slash-menu {
		position: absolute;
		left: 28px;
		top: calc(100% + 4px);
		width: min(340px, 88vw);
		border-radius: 16px;
		padding: 8px;
		z-index: 45;
	}

	.slash-header {
		display: flex;
		justify-content: space-between;
		font-size: 11px;
		color: var(--text-muted);
		padding: 2px 6px 6px;
	}

	.slash-list {
		max-height: 280px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.slash-item {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 8px;
		border-radius: 10px;
		border: 1px solid transparent;
		background: transparent;
		text-align: left;
		cursor: pointer;
		width: 100%;
	}

	.slash-item:hover,
	.slash-item.selected {
		background: var(--accent-soft);
		border-color: var(--border-hairline);
	}

	.slash-item.locked {
		opacity: 0.68;
	}

	.slash-ico {
		width: 28px;
		height: 28px;
		border-radius: 8px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-hairline);
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 13px;
		font-weight: 700;
		flex-shrink: 0;
	}

	.slash-meta {
		min-width: 0;
		flex: 1;
	}

	.slash-label {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		font-weight: 600;
	}

	.slash-sc {
		font-size: 10px;
		padding: 1px 4px;
		border-radius: 4px;
		background: var(--surface-subtle);
		color: var(--text-muted);
	}

	.pro-badge {
		font-size: 9px;
		font-weight: 700;
		padding: 1px 5px;
		border-radius: 999px;
		background: var(--warn);
		color: #090b10;
	}

	.slash-desc {
		font-size: 11px;
		color: var(--text-muted);
	}

	.slash-empty {
		padding: 12px;
		font-size: 12px;
		color: var(--text-muted);
		text-align: center;
	}

	.slash-foot {
		display: flex;
		justify-content: flex-end;
		padding-top: 4px;
	}

	.icon-close {
		border: none;
		background: transparent;
		font-size: 11px;
		color: var(--text-faint);
		cursor: pointer;
	}
</style>
