<script>
	import { ROLES, currentRole, setRole } from '../stores/role.js';
	import { openModal } from '../stores/settings.js';

	let openMenu = false;

	$: activeRoleObj = ROLES.find((r) => r.id === $currentRole) || ROLES[0];
</script>

<div class="role-wrap">
	<button
		type="button"
		class="chip-btn active"
		aria-expanded={openMenu}
		title={activeRoleObj.summary}
		on:click={() => (openMenu = !openMenu)}
	>
		<span>🛡 {activeRoleObj.label}</span>
	</button>

	{#if openMenu}
		<div class="role-pop glass-panel glass-specular" role="menu">
			<div class="role-head">RBAC Tier (Live Switch)</div>
			{#each ROLES as r}
				<button
					type="button"
					class="role-opt"
					class:selected={$currentRole === r.id}
					on:click={() => {
						setRole(r.id);
						openMenu = false;
					}}
				>
					<div class="role-opt-top">
						<strong>{r.label} · {r.title}</strong>
						{#if $currentRole === r.id}<span>✓</span>{/if}
					</div>
					<div class="role-opt-desc">{r.summary}</div>
				</button>
			{/each}
			{#if $currentRole === 'admin'}
				<button
					type="button"
					class="chip-btn inspect-btn"
					on:click={() => {
						openMenu = false;
						openModal('inspector');
					}}
				>
					🔬 Open Polyglot Runtime Inspector
				</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.role-wrap {
		position: relative;
	}

	.role-pop {
		position: absolute;
		top: calc(100% + 8px);
		right: 0;
		width: 286px;
		padding: 10px;
		border-radius: 16px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		z-index: 60;
	}

	.role-head {
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-muted);
		padding: 0 4px;
	}

	.role-opt {
		text-align: left;
		padding: 8px 10px;
		border-radius: 10px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		cursor: pointer;
	}

	.role-opt.selected {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.role-opt-top {
		display: flex;
		justify-content: space-between;
		font-size: 12.5px;
	}

	.role-opt-desc {
		font-size: 11px;
		color: var(--text-muted);
		margin-top: 2px;
		line-height: 1.35;
	}

	.inspect-btn {
		justify-content: center;
		width: 100%;
		margin-top: 4px;
	}
</style>
