/**
 * NOTE-ATLAS Real Formula Expression Evaluator (Recursive-Descent Parser)
 * Supports:
 * - prop("Field Name")
 * - Date functions: now(), today(), dateAdd(d, n, unit), dateBetween(d1, d2, unit)
 * - Date subtraction: prop("Due") - now() -> difference in days
 * - Arithmetic: +, -, *, /, %, unary -, parentheses
 * - Comparisons & logic: ==, !=, <, <=, >, >=, &&/and, ||/or, !/not, if(cond, a, b)
 * - Helpers: concat(...), len(x), round(x), abs(x), min(...), max(...), contains(s, sub), empty(x)
 */

const MS_PER_DAY = 86400000;

function isDateBox(v) {
	return v && typeof v === 'object' && typeof v.__dateMs === 'number';
}

function toDateBox(val) {
	if (isDateBox(val)) return val;
	if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
		const ms = Date.parse(val.trim());
		if (Number.isFinite(ms)) return { __dateMs: ms };
	}
	return null;
}

function toNumber(val) {
	if (isDateBox(val)) return val.__dateMs / MS_PER_DAY;
	if (typeof val === 'boolean') return val ? 1 : 0;
	const n = Number(val);
	return Number.isFinite(n) ? n : 0;
}

function toDisplay(val) {
	if (val === null || val === undefined) return '';
	if (isDateBox(val)) return new Date(val.__dateMs).toISOString().slice(0, 10);
	if (typeof val === 'number') return Number.isInteger(val) ? val : Number(val.toFixed(2));
	return val;
}

function tokenizeFormula(expr) {
	const tokens = [];
	let i = 0;
	const s = String(expr || '');

	while (i < s.length) {
		const ch = s[i];
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		// Two-char operators
		const two = s.slice(i, i + 2);
		if (two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '&&' || two === '||') {
			tokens.push({ type: 'op', value: two });
			i += 2;
			continue;
		}
		if ('+-*/%<>!(),'.includes(ch)) {
			tokens.push({ type: ch === '(' || ch === ')' || ch === ',' ? ch : 'op', value: ch });
			i++;
			continue;
		}
		// String literal
		if (ch === '"' || ch === "'") {
			const quote = ch;
			i++;
			let buf = '';
			while (i < s.length && s[i] !== quote) {
				if (s[i] === '\\' && i + 1 < s.length) {
					buf += s[i + 1];
					i += 2;
				} else {
					buf += s[i];
					i++;
				}
			}
			i++; // closing quote
			tokens.push({ type: 'string', value: buf });
			continue;
		}
		// Number literal
		if (/\d/.test(ch) || (ch === '.' && /\d/.test(s[i + 1] || ''))) {
			let buf = '';
			while (i < s.length && /[\d.]/.test(s[i])) {
				buf += s[i++];
			}
			tokens.push({ type: 'number', value: parseFloat(buf) });
			continue;
		}
		// Identifier / keyword
		if (/[A-Za-z_]/.test(ch)) {
			let buf = '';
			while (i < s.length && /[A-Za-z0-9_]/.test(s[i])) {
				buf += s[i++];
			}
			const lower = buf.toLowerCase();
			if (lower === 'true') tokens.push({ type: 'bool', value: true });
			else if (lower === 'false') tokens.push({ type: 'bool', value: false });
			else if (lower === 'and') tokens.push({ type: 'op', value: '&&' });
			else if (lower === 'or') tokens.push({ type: 'op', value: '||' });
			else if (lower === 'not') tokens.push({ type: 'op', value: '!' });
			else tokens.push({ type: 'ident', value: buf });
			continue;
		}
		throw new Error(`Unexpected token "${ch}" at position ${i}`);
	}
	return tokens;
}

/**
 * Evaluate a formula string against a database row (`row.cells`) and optional schema (`properties`).
 * @param {string} expr
 * @param {Record<string, any>} rowCells
 * @param {{ properties?: Array<{id: string, name: string, type: string}>, nowMs?: number }} [ctx]
 */
export function evaluateFormula(expr, rowCells = {}, ctx = {}) {
	if (!expr || !String(expr).trim()) return '';
	const nowMs = ctx.nowMs ?? Date.now();
	const props = ctx.properties || [];
	const tokens = tokenizeFormula(expr);
	let pos = 0;

	const peek = () => tokens[pos] || null;
	const consume = () => tokens[pos++];

	function getProp(name) {
		const target = String(name || '').trim();
		const propDef = props.find(
			(p) => p.name.toLowerCase() === target.toLowerCase() || p.id === target
		);
		const raw = propDef ? rowCells[propDef.id] ?? rowCells[propDef.name] : rowCells[target];
		if (propDef?.type === 'date' || (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw))) {
			const box = toDateBox(raw);
			if (box) return box;
		}
		if (propDef?.type === 'number') {
			return raw === '' || raw === null || raw === undefined ? 0 : Number(raw);
		}
		if (propDef?.type === 'checkbox') {
			return Boolean(raw);
		}
		return raw ?? '';
	}

	function callFn(name, args) {
		switch (name) {
			case 'prop':
				return getProp(args[0]);
			case 'now':
				return { __dateMs: nowMs };
			case 'today': {
				const d = new Date(nowMs);
				d.setUTCHours(0, 0, 0, 0);
				return { __dateMs: d.getTime() };
			}
			case 'dateAdd': {
				const base = toDateBox(args[0]) || { __dateMs: nowMs };
				const amount = toNumber(args[1]);
				const unit = String(args[2] || 'days').toLowerCase();
				const mult = unit.startsWith('hour') ? 3600000 : unit.startsWith('week') ? 7 * MS_PER_DAY : MS_PER_DAY;
				return { __dateMs: base.__dateMs + amount * mult };
			}
			case 'dateBetween': {
				const a = toDateBox(args[0]);
				const b = toDateBox(args[1]);
				if (!a || !b) return 0;
				const unit = String(args[2] || 'days').toLowerCase();
				const div = unit.startsWith('hour') ? 3600000 : MS_PER_DAY;
				return Number(((a.__dateMs - b.__dateMs) / div).toFixed(1));
			}
			case 'if':
				return args[0] ? args[1] : args[2];
			case 'concat':
				return args.map((a) => String(toDisplay(a) ?? '')).join('');
			case 'len':
				return Array.isArray(args[0]) ? args[0].length : String(args[0] ?? '').length;
			case 'round':
				return Math.round(toNumber(args[0]));
			case 'abs':
				return Math.abs(toNumber(args[0]));
			case 'min':
				return Math.min(...args.map(toNumber));
			case 'max':
				return Math.max(...args.map(toNumber));
			case 'contains':
				return String(args[0] ?? '').toLowerCase().includes(String(args[1] ?? '').toLowerCase());
			case 'empty':
				return args[0] === '' || args[0] === null || args[0] === undefined || (Array.isArray(args[0]) && args[0].length === 0);
			case 'format':
				return String(toDisplay(args[0]) ?? '');
			default:
				throw new Error(`Unknown function "${name}"`);
		}
	}

	function parseOr() {
		let left = parseAnd();
		while (peek()?.type === 'op' && peek().value === '||') {
			consume();
			const right = parseAnd();
			left = Boolean(left) || Boolean(right);
		}
		return left;
	}

	function parseAnd() {
		let left = parseEq();
		while (peek()?.type === 'op' && peek().value === '&&') {
			consume();
			const right = parseEq();
			left = Boolean(left) && Boolean(right);
		}
		return left;
	}

	function parseEq() {
		let left = parseCmp();
		while (peek()?.type === 'op' && (peek().value === '==' || peek().value === '!=')) {
			const op = consume().value;
			const right = parseCmp();
			const lVal = isDateBox(left) ? left.__dateMs : left;
			const rVal = isDateBox(right) ? right.__dateMs : right;
			left = op === '==' ? lVal === rVal : lVal !== rVal;
		}
		return left;
	}

	function parseCmp() {
		let left = parseAdd();
		while (peek()?.type === 'op' && ['<', '<=', '>', '>='].includes(peek().value)) {
			const op = consume().value;
			const right = parseAdd();
			const l = isDateBox(left) ? left.__dateMs : toNumber(left);
			const r = isDateBox(right) ? right.__dateMs : toNumber(right);
			if (op === '<') left = l < r;
			else if (op === '<=') left = l <= r;
			else if (op === '>') left = l > r;
			else left = l >= r;
		}
		return left;
	}

	function parseAdd() {
		let left = parseMul();
		while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
			const op = consume().value;
			const right = parseMul();
			if (op === '+') {
				if (isDateBox(left) && typeof right === 'number') {
					left = { __dateMs: left.__dateMs + right * MS_PER_DAY };
				} else if (typeof left === 'string' || typeof right === 'string') {
					left = `${toDisplay(left)}${toDisplay(right)}`;
				} else {
					left = toNumber(left) + toNumber(right);
				}
			} else {
				if (isDateBox(left) && isDateBox(right)) {
					left = Number(((left.__dateMs - right.__dateMs) / MS_PER_DAY).toFixed(1));
				} else if (isDateBox(left) && typeof right === 'number') {
					left = { __dateMs: left.__dateMs - right * MS_PER_DAY };
				} else {
					left = toNumber(left) - toNumber(right);
				}
			}
		}
		return left;
	}

	function parseMul() {
		let left = parseUnary();
		while (peek()?.type === 'op' && ['*', '/', '%'].includes(peek().value)) {
			const op = consume().value;
			const right = parseUnary();
			const l = toNumber(left);
			const r = toNumber(right);
			if (op === '*') left = l * r;
			else if (op === '/') left = r === 0 ? 0 : l / r;
			else left = r === 0 ? 0 : l % r;
		}
		return left;
	}

	function parseUnary() {
		if (peek()?.type === 'op' && (peek().value === '-' || peek().value === '!')) {
			const op = consume().value;
			const v = parseUnary();
			return op === '-' ? -toNumber(v) : !v;
		}
		return parsePrimary();
	}

	function parsePrimary() {
		const tok = peek();
		if (!tok) throw new Error('Unexpected end of formula');

		if (tok.type === 'number' || tok.type === 'string' || tok.type === 'bool') {
			consume();
			return tok.value;
		}
		if (tok.type === '(') {
			consume();
			const val = parseOr();
			if (peek()?.type !== ')') throw new Error('Missing closing ")"');
			consume();
			return val;
		}
		if (tok.type === 'ident') {
			const name = consume().value;
			if (peek()?.type === '(') {
				consume();
				const args = [];
				while (peek() && peek().type !== ')') {
					args.push(parseOr());
					if (peek()?.type === ',') consume();
				}
				if (peek()?.type !== ')') throw new Error(`Missing ")" after ${name}(...)`);
				consume();
				return callFn(name, args);
			}
			return getProp(name);
		}
		throw new Error(`Unexpected token "${tok.value}"`);
	}

	try {
		const rawResult = parseOr();
		return toDisplay(rawResult);
	} catch (err) {
		return `#ERR: ${err.message}`;
	}
}
