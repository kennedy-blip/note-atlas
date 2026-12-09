/**
 * NOTE-ATLAS Database Engine:
 * Properties: text, number, select, multi_select, date, checkbox, url, relation, formula, rollup
 * Views: table, board (Kanban), calendar, gallery
 * Query: sort, filter, group, relation resolution, rollups, formulas, block-list conversion.
 */

import { evaluateFormula } from './formulaEval.js';

export const PROPERTY_TYPES = [
	'text',
	'number',
	'select',
	'multi_select',
	'date',
	'checkbox',
	'url',
	'relation',
	'formula',
	'rollup'
];

export const DATABASE_VIEWS = ['table', 'board', 'calendar', 'gallery'];

export function computeRollupValue(propDef, row, allDatabases) {
	const relPropId = propDef.relationPropId;
	const targetFieldId = propDef.targetPropId;
	const agg = propDef.aggregation || 'count';

	const relProp = (row.__schema || []).find((p) => p.id === relPropId);
	if (!relProp || !relProp.targetDbId) return agg === 'show_original' ? '' : 0;

	const targetDb = allDatabases.find((d) => d.id === relProp.targetDbId);
	if (!targetDb) return agg === 'show_original' ? '' : 0;

	const linkedIds = Array.isArray(row.cells?.[relPropId]) ? row.cells[relPropId] : [];
	if (linkedIds.length === 0) return agg === 'show_original' ? '' : 0;

	const linkedRows = targetDb.rows.filter((r) => linkedIds.includes(r.id));
	if (agg === 'count') return linkedRows.length;

	const vals = linkedRows
		.map((r) => r.cells?.[targetFieldId])
		.filter((v) => v !== undefined && v !== null && v !== '');

	if (agg === 'show_original') return vals.join(', ');
	const nums = vals.map((v) => Number(v)).filter((n) => Number.isFinite(n));
	if (nums.length === 0) return 0;

	switch (agg) {
		case 'sum':
			return Number(nums.reduce((a, b) => a + b, 0).toFixed(2));
		case 'avg':
			return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
		case 'min':
			return Math.min(...nums);
		case 'max':
			return Math.max(...nums);
		default:
			return nums.length;
	}
}

/**
 * Compute derived values (formula & rollup) for a row cleanly without mutating stored cells.
 */
export function resolveRowValues(db, row, allDatabases = [], nowMs = Date.now()) {
	const resolved = { ...(row.cells || {}) };
	const helperRow = { ...row, __schema: db.properties };

	for (const prop of db.properties) {
		if (prop.type === 'rollup') {
			resolved[prop.id] = computeRollupValue(prop, helperRow, allDatabases);
		}
	}
	for (const prop of db.properties) {
		if (prop.type === 'formula') {
			resolved[prop.id] = evaluateFormula(prop.formula || '', resolved, {
				properties: db.properties,
				nowMs
			});
		}
	}
	return resolved;
}

/**
 * Filter, sort, and resolve all rows for a database view.
 */
export function queryDatabaseRows(db, allDatabases = [], options = {}) {
	const filters = options.filters ?? db.filters ?? [];
	const sorts = options.sorts ?? db.sorts ?? [];
	const nowMs = options.nowMs ?? Date.now();

	let enriched = (db.rows || []).map((row) => ({
		...row,
		resolved: resolveRowValues(db, row, allDatabases, nowMs)
	}));

	// Apply filters
	for (const f of filters) {
		if (!f || !f.propId) continue;
		const op = f.op || 'contains';
		const needle = String(f.value ?? '').toLowerCase();
		enriched = enriched.filter((row) => {
			const val = row.resolved[f.propId];
			const str = Array.isArray(val) ? val.join(', ').toLowerCase() : String(val ?? '').toLowerCase();
			switch (op) {
				case 'equals':
					return str === needle;
				case 'not_equals':
					return str !== needle;
				case 'contains':
					return str.includes(needle);
				case 'is_checked':
					return Boolean(val) === true;
				case 'not_empty':
					return val !== '' && val !== null && val !== undefined && (!Array.isArray(val) || val.length > 0);
				case 'gt':
					return Number(val) > Number(f.value);
				case 'lt':
					return Number(val) < Number(f.value);
				default:
					return true;
			}
		});
	}

	// Apply sorts
	if (sorts.length > 0) {
		enriched.sort((a, b) => {
			for (const s of sorts) {
				if (!s || !s.propId) continue;
				const av = a.resolved[s.propId];
				const bv = b.resolved[s.propId];
				const dir = s.dir === 'desc' ? -1 : 1;
				if (typeof av === 'number' && typeof bv === 'number') {
					if (av !== bv) return (av < bv ? -1 : 1) * dir;
				} else {
					const as = String(av ?? '');
					const bs = String(bv ?? '');
					const cmp = as.localeCompare(bs);
					if (cmp !== 0) return cmp * dir;
				}
			}
			return 0;
		});
	}

	return enriched;
}

/**
 * Group resolved rows by a select/text/checkbox property for Kanban Board view.
 */
export function groupRowsByProperty(db, resolvedRows, groupPropId) {
	const prop = db.properties.find((p) => p.id === groupPropId) || db.properties.find((p) => p.type === 'select');
	if (!prop) {
		return [{ key: 'All Items', label: 'All Items', color: '#6ea8ff', rows: resolvedRows }];
	}

	const groupsMap = new Map();
	if (prop.type === 'select' && Array.isArray(prop.options)) {
		for (const opt of prop.options) {
			groupsMap.set(opt.label, { key: opt.label, label: opt.label, color: opt.color || '#6ea8ff', rows: [] });
		}
	}

	for (const row of resolvedRows) {
		const rawVal = row.resolved[prop.id];
		const key = rawVal === undefined || rawVal === null || rawVal === '' ? 'Uncategorized' : String(rawVal);
		if (!groupsMap.has(key)) {
			groupsMap.set(key, { key, label: key, color: '#8f9bb3', rows: [] });
		}
		groupsMap.get(key).rows.push(row);
	}

	return Array.from(groupsMap.values());
}

/**
 * Convert an array of editor blocks into a queryable Note-Atlas Database.
 */
export function convertBlocksToDatabase(title, blocks, dbId = `db-${Date.now()}`) {
	const nonEmpty = (blocks || []).filter((b) => b.type !== 'divider' && (b.text || '').trim().length > 0);
	const today = new Date();
	const fmtDate = (offsetDays) => {
		const d = new Date(today.getTime() + offsetDays * 86400000);
		return d.toISOString().slice(0, 10);
	};

	const properties = [
		{ id: 'title', name: 'Name', type: 'text' },
		{
			id: 'status',
			name: 'Status',
			type: 'select',
			options: [
				{ label: 'Backlog', color: '#64748b' },
				{ label: 'In Progress', color: '#f59e0b' },
				{ label: 'Done', color: '#10b981' }
			]
		},
		{ id: 'done', name: 'Done', type: 'checkbox' },
		{ id: 'due', name: 'Due', type: 'date' },
		{ id: 'days_left', name: 'Days Left', type: 'formula', formula: 'prop("Due") - now()' },
		{ id: 'effort', name: 'Effort', type: 'number' }
	];

	const rows = nonEmpty.map((b, idx) => {
		const isDone = Boolean(b.props?.checked);
		return {
			id: `row-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
			cells: {
				title: b.text.trim().slice(0, 120),
				status: isDone ? 'Done' : idx === 0 ? 'In Progress' : 'Backlog',
				done: isDone,
				due: fmtDate(idx + 2),
				effort: ((idx % 4) + 1) * 2
			}
		};
	});

	if (rows.length === 0) {
		rows.push({
			id: 'row-1',
			cells: {
				title: 'Initial Task',
				status: 'Backlog',
				done: false,
				due: fmtDate(3),
				effort: 2
			}
		});
	}

	return {
		id: dbId,
		title: title || 'Converted List Database',
		icon: '⊞',
		activeView: 'table',
		groupByPropId: 'status',
		datePropId: 'due',
		filters: [],
		sorts: [],
		properties,
		rows,
		updatedAt: Date.now()
	};
}
