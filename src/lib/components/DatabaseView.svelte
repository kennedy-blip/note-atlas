<script>
	import {
		PROPERTY_TYPES,
		DATABASE_VIEWS,
		queryDatabaseRows,
		groupRowsByProperty
	} from '../engines/databaseEngine.js';
	import { databasesStore, saveDatabase } from '../stores/workspace.js';
	import { exportDatabaseToCsv } from '../engines/exportEngine.js';
	import { triggerBrowserDownload } from '../db/exporter.js';
	import { pushToast } from '../stores/settings.js';
	import SquishCard from './SquishCard.svelte';

	export let db;

	let newColName = '';
	let newColType = 'text';
	let newColFormula = 'prop("Due") - now()';
	let newColTargetDb = '';
	let filterPropId = '';
	let filterVal = '';
	let sortPropId = '';
	let sortDir = 'asc';
	let showAddProp = false;
	let calYear = 2026;
	let calMonth = 11; // 0-indexed (11 = December)

	$: allDbs = $databasesStore;
	$: activeFilters = filterPropId && filterVal ? [{ propId: filterPropId, op: 'contains', value: filterVal }] : db?.filters || [];
	$: activeSorts = sortPropId ? [{ propId: sortPropId, dir: sortDir }] : db?.sorts || [];
	$: rows = db ? queryDatabaseRows(db, allDbs, { filters: activeFilters, sorts: activeSorts }) : [];
	$: kanbanGroups = db ? groupRowsByProperty(db, rows, db.groupByPropId) : [];

	const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

	$: calendarCells = (() => {
		const firstDay = new Date(Date.UTC(calYear, calMonth, 1)).getUTCDay();
		const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
		const dateProp = db?.properties?.find((p) => p.id === db.datePropId || p.type === 'date')?.id;
		const cells = [];
		for (let i = 0; i < firstDay; i++) cells.push({ empty: true });
		for (let d = 1; d <= daysInMonth; d++) {
			const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
			const dayRows = dateProp ? rows.filter((r) => String(r.resolved[dateProp] || '').startsWith(iso)) : [];
			cells.push({ day: d, iso, dayRows });
		}
		return cells;
	})();

	async function setView(view) {
		await saveDatabase({ ...db, activeView: view });
	}

	async function updateCell(rowId, propId, value) {
		const nextRows = db.rows.map((r) =>
			r.id === rowId ? { ...r, cells: { ...r.cells, [propId]: value } } : r
		);
		await saveDatabase({ ...db, rows: nextRows });
	}

	async function toggleMultiOption(rowId, propId, label) {
		const row = db.rows.find((r) => r.id === rowId);
		const cur = Array.isArray(row?.cells?.[propId]) ? row.cells[propId] : [];
		const next = cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label];
		await updateCell(rowId, propId, next);
	}

	async function toggleRelationRow(rowId, propId, targetRowId) {
		const row = db.rows.find((r) => r.id === rowId);
		const cur = Array.isArray(row?.cells?.[propId]) ? row.cells[propId] : [];
		const next = cur.includes(targetRowId) ? cur.filter((x) => x !== targetRowId) : [...cur, targetRowId];
		await updateCell(rowId, propId, next);
	}

	async function addRow(seedCells = {}) {
		const newRow = {
			id: `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
			cells: {
				title: 'New Entry',
				due: new Date().toISOString().slice(0, 10),
				...seedCells
			}
		};
		await saveDatabase({ ...db, rows: [...db.rows, newRow] });
	}

	async function deleteRow(rowId) {
		await saveDatabase({ ...db, rows: db.rows.filter((r) => r.id !== rowId) });
	}

	async function addProperty() {
		if (!newColName.trim()) return;
		const id = `prop-${Date.now().toString(36)}`;
		const prop = { id, name: newColName.trim(), type: newColType };
		if (newColType === 'select' || newColType === 'multi_select') {
			prop.options = [
				{ label: 'Backlog', color: '#64748b' },
				{ label: 'Active', color: '#3b82f6' },
				{ label: 'Done', color: '#10b981' }
			];
		} else if (newColType === 'formula') {
			prop.formula = newColFormula || 'prop("Due") - now()';
		} else if (newColType === 'relation') {
			prop.targetDbId = newColTargetDb || allDbs[0]?.id || db.id;
		} else if (newColType === 'rollup') {
			const rel = db.properties.find((p) => p.type === 'relation');
			prop.relationPropId = rel?.id || '';
			prop.targetPropId = 'points';
			prop.aggregation = 'count';
		}
		await saveDatabase({ ...db, properties: [...db.properties, prop] });
		newColName = '';
		showAddProp = false;
	}

	async function updateFormulaExpr(propId, formula) {
		const nextProps = db.properties.map((p) => (p.id === propId ? { ...p, formula } : p));
		await saveDatabase({ ...db, properties: nextProps });
	}

	function exportCsv() {
		const csv = exportDatabaseToCsv(db, allDbs);
		triggerBrowserDownload(`${(db.title || 'database').toLowerCase().replace(/\s+/g, '-')}.csv`, csv, 'text/csv;charset=utf-8');
		pushToast(`Exported "${db.title}" as CSV`, 'ok');
	}
</script>

{#if db}
	<div class="db-shell">
		<!-- Toolbar -->
		<div class="db-toolbar">
			<div class="view-tabs" role="tablist">
				{#each DATABASE_VIEWS as v}
					<button
						type="button"
						role="tab"
						aria-selected={db.activeView === v}
						class="chip-btn"
						class:active={db.activeView === v}
						on:click={() => setView(v)}
					>
						{#if v === 'table'}⊞ Table
						{:else if v === 'board'}📋 Board
						{:else if v === 'calendar'}📅 Calendar
						{:else}🖼 Gallery{/if}
					</button>
				{/each}
			</div>

			<div class="db-controls">
				<select class="mini-sel" bind:value={filterPropId} aria-label="Filter property">
					<option value="">Filter field...</option>
					{#each db.properties as p}
						<option value={p.id}>{p.name}</option>
					{/each}
				</select>
				{#if filterPropId}
					<input type="text" class="mini-txt" placeholder="contains..." bind:value={filterVal} />
				{/if}

				<select class="mini-sel" bind:value={sortPropId} aria-label="Sort property">
					<option value="">Sort by...</option>
					{#each db.properties as p}
						<option value={p.id}>{p.name}</option>
					{/each}
				</select>
				{#if sortPropId}
					<button type="button" class="chip-btn" on:click={() => (sortDir = sortDir === 'asc' ? 'desc' : 'asc')}>
						{sortDir === 'asc' ? '↑ Asc' : '↓ Desc'}
					</button>
				{/if}

				<button type="button" class="chip-btn" on:click={() => (showAddProp = !showAddProp)}>+ Property</button>
				<button type="button" class="chip-btn active" on:click={() => addRow()}>+ Row</button>
				<button type="button" class="chip-btn" on:click={exportCsv}>⬇ CSV</button>
			</div>
		</div>

		{#if showAddProp}
			<div class="add-prop-bar glass-panel">
				<input type="text" class="mini-txt" placeholder="Property name..." bind:value={newColName} />
				<select class="mini-sel" bind:value={newColType}>
					{#each PROPERTY_TYPES as t}
						<option value={t}>{t}</option>
					{/each}
				</select>
				{#if newColType === 'formula'}
					<input type="text" class="mini-txt wide" placeholder='Formula e.g. prop("Due") - now()' bind:value={newColFormula} />
				{:else if newColType === 'relation'}
					<select class="mini-sel" bind:value={newColTargetDb}>
						{#each allDbs as target}
							<option value={target.id}>{target.title}</option>
						{/each}
					</select>
				{/if}
				<button type="button" class="chip-btn active" on:click={addProperty}>Create Property</button>
			</div>
		{/if}

		<!-- TABLE VIEW -->
		{#if db.activeView === 'table'}
			<div class="table-wrap glass-panel">
				<table class="db-table">
					<thead>
						<tr>
							{#each db.properties as p}
								<th>
									<div class="th-top">
										<span>{p.name}</span>
										<span class="type-tag">{p.type}</span>
									</div>
									{#if p.type === 'formula'}
										<input
											type="text"
											class="formula-edit"
											value={p.formula || ''}
											title="Edit formula expression"
											on:change={(e) => updateFormulaExpr(p.id, e.currentTarget.value)}
										/>
									{/if}
								</th>
							{/each}
							<th style="width: 44px;"></th>
						</tr>
					</thead>
					<tbody>
						{#each rows as row (row.id)}
							<tr>
								{#each db.properties as p}
									<td>
										{#if p.type === 'checkbox'}
											<input
												type="checkbox"
												checked={Boolean(row.cells[p.id])}
												on:change={(e) => updateCell(row.id, p.id, e.currentTarget.checked)}
											/>
										{:else if p.type === 'select'}
											<select
												class="cell-sel"
												value={row.cells[p.id] || ''}
												on:change={(e) => updateCell(row.id, p.id, e.currentTarget.value)}
											>
												<option value="">—</option>
												{#each p.options || [] as opt}
													<option value={opt.label}>{opt.label}</option>
												{/each}
											</select>
										{:else if p.type === 'multi_select'}
											<div class="multi-pills">
												{#each p.options || [] as opt}
													{@const active = Array.isArray(row.cells[p.id]) && row.cells[p.id].includes(opt.label)}
													<button
														type="button"
														class="mini-pill"
														class:on={active}
														on:click={() => toggleMultiOption(row.id, p.id, opt.label)}
													>{opt.label}</button>
												{/each}
											</div>
										{:else if p.type === 'date'}
											<input
												type="date"
												class="cell-in"
												value={row.cells[p.id] || ''}
												on:change={(e) => updateCell(row.id, p.id, e.currentTarget.value)}
											/>
										{:else if p.type === 'number'}
											<input
												type="number"
												class="cell-in"
												value={row.cells[p.id] ?? 0}
												on:input={(e) => updateCell(row.id, p.id, Number(e.currentTarget.value))}
											/>
										{:else if p.type === 'relation'}
											{@const targetDb = allDbs.find((d) => d.id === p.targetDbId)}
											<div class="multi-pills">
												{#each targetDb?.rows || [] as tr}
													{@const linked = Array.isArray(row.cells[p.id]) && row.cells[p.id].includes(tr.id)}
													<button
														type="button"
														class="mini-pill"
														class:on={linked}
														on:click={() => toggleRelationRow(row.id, p.id, tr.id)}
													>{tr.cells.title || tr.id}</button>
												{/each}
											</div>
										{:else if p.type === 'formula' || p.type === 'rollup'}
											<span class="computed-val">{row.resolved[p.id]}</span>
										{:else if p.type === 'url'}
											<input
												type="url"
												class="cell-in url-val"
												value={row.cells[p.id] || ''}
												on:change={(e) => updateCell(row.id, p.id, e.currentTarget.value)}
											/>
										{:else}
											<input
												type="text"
												class="cell-in"
												value={row.cells[p.id] || ''}
												on:input={(e) => updateCell(row.id, p.id, e.currentTarget.value)}
											/>
										{/if}
									</td>
								{/each}
								<td>
									<button type="button" class="del-row" on:click={() => deleteRow(row.id)} title="Delete row">✕</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

		<!-- KANBAN BOARD VIEW -->
		{:else if db.activeView === 'board'}
			{@const groupProp = db.properties.find((p) => p.id === db.groupByPropId) || db.properties.find((p) => p.type === 'select')}
			<div class="kanban-board">
				{#each kanbanGroups as col}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="kanban-col glass-panel"
						on:dragover|preventDefault
						on:drop|preventDefault={(e) => {
							const rId = e.dataTransfer?.getData('text/atlas-db-row');
							if (rId && groupProp) updateCell(rId, groupProp.id, col.key);
						}}
					>
						<div class="kanban-head">
							<span class="col-dot" style={`background: ${col.color};`}></span>
							<strong>{col.label}</strong>
							<span class="col-cnt">{col.rows.length}</span>
						</div>

						<div class="kanban-cards">
							{#each col.rows as row (row.id)}
								<div
									draggable="true"
									on:dragstart={(e) => e.dataTransfer?.setData('text/atlas-db-row', row.id)}
								>
									<SquishCard className="k-card-inner" clickable={false}>
										<div class="k-card-pad">
											<input
												type="text"
												class="k-title-in"
												value={row.cells.title || ''}
												on:change={(e) => updateCell(row.id, 'title', e.currentTarget.value)}
											/>
											<div class="k-meta">
												{#each db.properties.filter((p) => p.id !== 'title' && p.id !== groupProp?.id).slice(0, 3) as p}
													<span class="k-badge">
														{p.name}: <strong>{row.resolved[p.id]}</strong>
													</span>
												{/each}
											</div>
											{#if groupProp?.options?.length}
												<select
													class="mini-sel"
													value={row.cells[groupProp.id] || ''}
													on:change={(e) => updateCell(row.id, groupProp.id, e.currentTarget.value)}
												>
													{#each groupProp.options as opt}
														<option value={opt.label}>Move → {opt.label}</option>
													{/each}
												</select>
											{/if}
										</div>
									</SquishCard>
								</div>
							{/each}
						</div>

						<button
							type="button"
							class="chip-btn"
							on:click={() => addRow(groupProp ? { [groupProp.id]: col.key } : {})}
						>
							+ Add to {col.label}
						</button>
					</div>
				{/each}
			</div>

		<!-- CALENDAR VIEW -->
		{:else if db.activeView === 'calendar'}
			<div class="cal-wrap glass-panel">
				<div class="cal-head">
					<button type="button" class="chip-btn" on:click={() => (calMonth === 0 ? (calMonth = 11, calYear--) : calMonth--)}>◀</button>
					<strong>{MONTH_NAMES[calMonth]} {calYear}</strong>
					<button type="button" class="chip-btn" on:click={() => (calMonth === 11 ? (calMonth = 0, calYear++) : calMonth++)}>▶</button>
				</div>
				<div class="cal-grid">
					{#each ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as wd}
						<div class="cal-wd">{wd}</div>
					{/each}
					{#each calendarCells as cell}
						{#if cell.empty}
							<div class="cal-cell empty"></div>
						{:else}
							<div class="cal-cell">
								<div class="cal-day-row">
									<span>{cell.day}</span>
									<button
										type="button"
										class="cal-add"
										title="Add item on this date"
										on:click={() => addRow({ [db.datePropId || 'due']: cell.iso })}
									>+</button>
								</div>
								{#each cell.dayRows as dr}
									<div class="cal-event">{dr.cells.title || 'Untitled'}</div>
								{/each}
							</div>
						{/if}
					{/each}
				</div>
			</div>

		<!-- GALLERY VIEW -->
		{:else}
			<div class="gallery-grid">
				{#each rows as row (row.id)}
					<SquishCard clickable={false}>
						<div class="gal-card">
							<div class="gal-banner"></div>
							<input
								type="text"
								class="k-title-in"
								value={row.cells.title || ''}
								on:change={(e) => updateCell(row.id, 'title', e.currentTarget.value)}
							/>
							<div class="gal-props">
								{#each db.properties.filter((p) => p.id !== 'title') as p}
									<div class="gal-prop-row">
										<span class="gal-pk">{p.name}</span>
										<span class="gal-pv">{Array.isArray(row.resolved[p.id]) ? row.resolved[p.id].join(', ') : row.resolved[p.id]}</span>
									</div>
								{/each}
							</div>
						</div>
					</SquishCard>
				{/each}
			</div>
		{/if}
	</div>
{/if}

<style>
	.db-shell {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.db-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.view-tabs,
	.db-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
	}

	.mini-sel,
	.mini-txt {
		padding: 4px 8px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-size: 12px;
	}

	.mini-txt.wide {
		min-width: 220px;
	}

	.add-prop-bar {
		padding: 10px;
		border-radius: 12px;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}

	.table-wrap {
		border-radius: 14px;
		overflow-x: auto;
	}

	.db-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 12.5px;
	}

	.db-table th,
	.db-table td {
		border: 1px solid var(--border-hairline);
		padding: 6px 8px;
		vertical-align: middle;
	}

	.th-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		font-weight: 700;
	}

	.type-tag {
		font-size: 10px;
		padding: 1px 5px;
		border-radius: 6px;
		background: var(--surface-subtle);
		color: var(--text-muted);
	}

	.formula-edit {
		margin-top: 4px;
		width: 100%;
		font-family: var(--font-mono);
		font-size: 10.5px;
		padding: 2px 5px;
		border-radius: 5px;
		border: 1px solid var(--border-hairline);
		background: rgba(0, 0, 0, 0.2);
		color: var(--accent);
	}

	.cell-in,
	.cell-sel {
		width: 100%;
		min-width: 90px;
		border: none;
		background: transparent;
		outline: none;
	}

	.url-val {
		color: var(--accent);
		font-family: var(--font-mono);
		font-size: 11.5px;
	}

	.computed-val {
		font-family: var(--font-mono);
		font-weight: 600;
		color: var(--ok);
	}

	.multi-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 3px;
	}

	.mini-pill {
		font-size: 10.5px;
		padding: 1px 6px;
		border-radius: 999px;
		border: 1px solid var(--border-hairline);
		background: transparent;
		cursor: pointer;
	}

	.mini-pill.on {
		background: var(--accent-soft);
		border-color: var(--accent);
		color: var(--accent);
	}

	.del-row {
		border: none;
		background: transparent;
		color: var(--text-faint);
		cursor: pointer;
	}

	.kanban-board {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 10px;
	}

	.kanban-col {
		border-radius: 14px;
		padding: 10px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-height: 220px;
	}

	.kanban-head {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
	}

	.col-dot {
		width: 9px;
		height: 9px;
		border-radius: 999px;
	}

	.col-cnt {
		margin-left: auto;
		font-size: 11px;
		color: var(--text-muted);
	}

	.kanban-cards {
		display: flex;
		flex-direction: column;
		gap: 7px;
	}

	.k-card-pad {
		padding: 9px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.k-title-in {
		border: none;
		background: transparent;
		font-weight: 700;
		font-size: 13px;
		width: 100%;
		outline: none;
	}

	.k-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.k-badge {
		font-size: 10.5px;
		padding: 1px 6px;
		border-radius: 6px;
		background: var(--surface-subtle);
		color: var(--text-muted);
	}

	.cal-wrap {
		border-radius: 14px;
		padding: 12px;
	}

	.cal-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 10px;
	}

	.cal-grid {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		gap: 4px;
	}

	.cal-wd {
		font-size: 11px;
		font-weight: 700;
		color: var(--text-muted);
		text-align: center;
	}

	.cal-cell {
		min-height: 68px;
		padding: 4px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-size: 11px;
	}

	.cal-cell.empty {
		opacity: 0.25;
	}

	.cal-day-row {
		display: flex;
		justify-content: space-between;
		color: var(--text-muted);
	}

	.cal-add {
		border: none;
		background: transparent;
		cursor: pointer;
		color: var(--accent);
	}

	.cal-event {
		margin-top: 2px;
		padding: 2px 4px;
		border-radius: 4px;
		background: var(--accent-soft);
		font-size: 10px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.gallery-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
		gap: 10px;
	}

	.gal-card {
		padding: 10px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.gal-banner {
		height: 36px;
		border-radius: 8px;
		background: linear-gradient(120deg, var(--accent-soft), rgba(61, 214, 140, 0.22));
	}

	.gal-props {
		display: flex;
		flex-direction: column;
		gap: 3px;
		font-size: 11.5px;
	}

	.gal-prop-row {
		display: flex;
		justify-content: space-between;
		gap: 6px;
	}

	.gal-pk {
		color: var(--text-muted);
	}
</style>
