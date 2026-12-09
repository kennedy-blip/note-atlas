/**
 * NOTE-ATLAS Lossless Block <-> Markdown AST Engine
 * Parity mirror of Markdown AST helpers in `python_atlas/crdt_sync.py`.
 * Preserves headings, checklists, nested lists, GFM tables, KaTeX math blocks,
 * fenced code blocks, mermaid diagrams, callouts, toggles, quotes, dividers, and media.
 */

function unescapeCell(cell) {
	return cell.trim().replace(/\\\|/g, '|');
}

function escapeCell(cell) {
	return String(cell ?? '').replace(/\|/g, '\\|');
}

function splitTableRow(line) {
	let s = line.trim();
	if (s.startsWith('|')) s = s.slice(1);
	if (s.endsWith('|')) s = s.slice(0, -1);
	const cells = [];
	let cur = '';
	for (let i = 0; i < s.length; i++) {
		if (s[i] === '\\' && i + 1 < s.length && s[i + 1] === '|') {
			cur += '\\|';
			i++;
		} else if (s[i] === '|') {
			cells.push(unescapeCell(cur));
			cur = '';
		} else {
			cur += s[i];
		}
	}
	cells.push(unescapeCell(cur));
	return cells;
}

function isTableSeparatorLine(line) {
	const trimmed = line.trim();
	if (!trimmed.includes('|')) return false;
	const parts = splitTableRow(trimmed);
	if (parts.length === 0) return false;
	return parts.every((p) => /^:?-{3,}:?$/.test(p.trim()));
}

/**
 * Parse a Markdown string into an array of canonical Note-Atlas block descriptors:
 * `{ type, indent, text, props }`.
 * @param {string} markdown
 * @returns {Array<{ type: string, indent: number, text: string, props: Record<string, any> }>}
 */
export function parseMarkdown(markdown) {
	const normalized = String(markdown ?? '').replace(/\r\n/g, '\n');
	const lines = normalized.split('\n');
	const blocks = [];
	let i = 0;

	while (i < lines.length) {
		const line = lines[i];
		const trimmed = line.trim();

		// Skip empty separator lines
		if (trimmed === '') {
			i++;
			continue;
		}

		// 1. Fenced code / mermaid diagram block
		const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
		if (fenceMatch) {
			const lang = (fenceMatch[1] || 'plaintext').toLowerCase();
			i++;
			const buf = [];
			while (i < lines.length && !/^```\s*$/.test(lines[i])) {
				buf.push(lines[i]);
				i++;
			}
			if (i < lines.length && /^```\s*$/.test(lines[i])) i++;
			if (lang === 'mermaid') {
				blocks.push({
					type: 'diagram',
					indent: 0,
					text: buf.join('\n'),
					props: { engine: 'mermaid' }
				});
			} else {
				blocks.push({
					type: 'code',
					indent: 0,
					text: buf.join('\n'),
					props: { language: lang }
				});
			}
			continue;
		}

		// 2. Display math block ($$ ... $$)
		if (trimmed === '$$') {
			i++;
			const buf = [];
			while (i < lines.length && lines[i].trim() !== '$$') {
				buf.push(lines[i]);
				i++;
			}
			if (i < lines.length && lines[i].trim() === '$$') i++;
			blocks.push({
				type: 'math',
				indent: 0,
				text: buf.join('\n'),
				props: {}
			});
			continue;
		}
		if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
			blocks.push({
				type: 'math',
				indent: 0,
				text: trimmed.slice(2, -2).trim(),
				props: {}
			});
			i++;
			continue;
		}

		// 3. Toggle block (<details><summary>...</summary>...</details>)
		const detailsOpen = trimmed.match(/^<details>\s*<summary>([\s\S]*?)<\/summary>\s*$/i);
		if (detailsOpen) {
			const title = detailsOpen[1].trim();
			i++;
			const bodyBuf = [];
			while (i < lines.length && !/<\/details>\s*$/i.test(lines[i].trim())) {
				bodyBuf.push(lines[i]);
				i++;
			}
			if (i < lines.length && /<\/details>\s*$/i.test(lines[i].trim())) i++;
			const body = bodyBuf.join('\n').trim();
			blocks.push({
				type: 'toggle',
				indent: 0,
				text: title,
				props: { open: false, body }
			});
			continue;
		}

		// 4. Divider
		if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
			blocks.push({ type: 'divider', indent: 0, text: '', props: {} });
			i++;
			continue;
		}

		// 5. Headings H1-H3
		const hMatch = line.match(/^(#{1,3})\s+(.*)$/);
		if (hMatch) {
			blocks.push({
				type: `h${hMatch[1].length}`,
				indent: 0,
				text: hMatch[2],
				props: {}
			});
			i++;
			continue;
		}

		// 6. GFM Table
		if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
			const headers = splitTableRow(line);
			i += 2;
			const rows = [];
			while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
				const row = splitTableRow(lines[i]);
				while (row.length < headers.length) row.push('');
				rows.push(row.slice(0, headers.length));
				i++;
			}
			blocks.push({
				type: 'table',
				indent: 0,
				text: headers.join(' | '),
				props: { headers, rows }
			});
			continue;
		}

		// 7. Callout or Quote
		const calloutHead = line.match(/^>\s*\[!(INFO|NOTE|TIP|WARN|WARNING)\]\s*(.*)$/i);
		if (calloutHead) {
			const tone = calloutHead[1].toLowerCase() === 'warning' ? 'warn' : calloutHead[1].toLowerCase();
			const quoteLines = [];
			if (calloutHead[2]) quoteLines.push(calloutHead[2]);
			i++;
			while (i < lines.length && /^>\s?/.test(lines[i])) {
				quoteLines.push(lines[i].replace(/^>\s?/, ''));
				i++;
			}
			blocks.push({
				type: 'callout',
				indent: 0,
				text: quoteLines.join('\n'),
				props: { tone }
			});
			continue;
		}
		if (/^>\s?/.test(line)) {
			const quoteLines = [];
			while (i < lines.length && /^>\s?/.test(lines[i])) {
				quoteLines.push(lines[i].replace(/^>\s?/, ''));
				i++;
			}
			blocks.push({
				type: 'quote',
				indent: 0,
				text: quoteLines.join('\n'),
				props: {}
			});
			continue;
		}

		// 8. To-do checkbox
		const todoMatch = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
		if (todoMatch) {
			const indent = Math.floor(todoMatch[1].length / 2);
			blocks.push({
				type: 'todo',
				indent,
				text: todoMatch[3],
				props: { checked: todoMatch[2].toLowerCase() === 'x' }
			});
			i++;
			continue;
		}

		// 9. Bullet list
		const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
		if (bulletMatch) {
			const indent = Math.floor(bulletMatch[1].length / 2);
			blocks.push({
				type: 'bullet',
				indent,
				text: bulletMatch[2],
				props: {}
			});
			i++;
			continue;
		}

		// 10. Numbered list
		const numMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
		if (numMatch) {
			const indent = Math.floor(numMatch[1].length / 2);
			blocks.push({
				type: 'number',
				indent,
				text: numMatch[2],
				props: {}
			});
			i++;
			continue;
		}

		// 11. Image / File / Bookmark / Embed
		const imgMatch = trimmed.match(/^!\[(.*?)\]\((.*?)\)$/);
		if (imgMatch) {
			blocks.push({
				type: 'image',
				indent: 0,
				text: imgMatch[1],
				props: { url: imgMatch[2] }
			});
			i++;
			continue;
		}
		const specialLinkMatch = trimmed.match(/^\[(file|bookmark|embed):(.*?)\]\((.*?)\)$/);
		if (specialLinkMatch) {
			blocks.push({
				type: specialLinkMatch[1],
				indent: 0,
				text: specialLinkMatch[2],
				props: { url: specialLinkMatch[3] }
			});
			i++;
			continue;
		}

		// 12. Paragraph (consume contiguous plain lines until blank or block starter)
		const pLines = [line];
		i++;
		while (
			i < lines.length &&
			lines[i].trim() !== '' &&
			!/^(?:#{1,3}\s|```|\$\$|>\s?|<details>|(?:---|\*\*\*|___)$|\s*[-*+]\s|\s*\d+\.\s)/.test(lines[i])
		) {
			if (lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) break;
			pLines.push(lines[i]);
			i++;
		}
		blocks.push({
			type: 'paragraph',
			indent: 0,
			text: pLines.join('\n'),
			props: {}
		});
	}

	return blocks;
}

const LIST_TYPES = new Set(['todo', 'bullet', 'number']);

/**
 * Serialize canonical Note-Atlas blocks into clean, lossless Markdown.
 * @param {Array<{ type: string, indent?: number, text?: string, props?: Record<string, any> }>} blocks
 * @returns {string}
 */
export function serializeMarkdown(blocks) {
	if (!Array.isArray(blocks) || blocks.length === 0) return '';
	const out = [];
	const numberCounters = Object.create(null);

	for (let i = 0; i < blocks.length; i++) {
		const b = blocks[i];
		const indent = Math.max(0, b.indent || 0);
		const pad = '  '.repeat(indent);
		const text = b.text ?? '';
		const props = b.props || {};

		if (b.type !== 'number') {
			for (const k of Object.keys(numberCounters)) delete numberCounters[k];
		}

		let chunk = '';
		switch (b.type) {
			case 'h1':
				chunk = `# ${text}`;
				break;
			case 'h2':
				chunk = `## ${text}`;
				break;
			case 'h3':
				chunk = `### ${text}`;
				break;
			case 'todo':
				chunk = `${pad}- [${props.checked ? 'x' : ' '}] ${text}`;
				break;
			case 'bullet':
				chunk = `${pad}- ${text}`;
				break;
			case 'number': {
				const cur = (numberCounters[indent] || 0) + 1;
				numberCounters[indent] = cur;
				chunk = `${pad}${cur}. ${text}`;
				break;
			}
			case 'divider':
				chunk = '---';
				break;
			case 'code': {
				const lang = props.language || 'plaintext';
				chunk = `\`\`\`${lang}\n${text}\n\`\`\``;
				break;
			}
			case 'diagram':
				chunk = `\`\`\`mermaid\n${text}\n\`\`\``;
				break;
			case 'math':
				chunk = `$$\n${text}\n$$`;
				break;
			case 'quote':
				chunk = text
					.split('\n')
					.map((l) => `> ${l}`)
					.join('\n');
				break;
			case 'callout': {
				const tone = (props.tone || 'info').toUpperCase();
				const lines = text.split('\n').map((l) => `> ${l}`);
				chunk = [`> [!${tone}]`, ...lines].join('\n');
				break;
			}
			case 'toggle': {
				const body = props.body || '';
				chunk = `<details><summary>${text}</summary>\n\n${body}\n</details>`;
				break;
			}
			case 'table': {
				const headers = Array.isArray(props.headers) && props.headers.length > 0 ? props.headers : ['Column 1', 'Column 2'];
				const rows = Array.isArray(props.rows) ? props.rows : [];
				const headerLine = `| ${headers.map(escapeCell).join(' | ')} |`;
				const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
				const rowLines = rows.map((r) => {
					const padded = headers.map((_, idx) => escapeCell(r[idx] ?? ''));
					return `| ${padded.join(' | ')} |`;
				});
				chunk = [headerLine, sepLine, ...rowLines].join('\n');
				break;
			}
			case 'image':
				chunk = `![${text}](${props.url || ''})`;
				break;
			case 'file':
			case 'bookmark':
			case 'embed':
				chunk = `[${b.type}:${text}](${props.url || ''})`;
				break;
			case 'paragraph':
			default:
				chunk = text;
				break;
		}

		if (i > 0) {
			const prevType = blocks[i - 1].type;
			const sameListRun = LIST_TYPES.has(prevType) && LIST_TYPES.has(b.type);
			out.push(sameListRun ? '\n' : '\n\n');
		}
		out.push(chunk);
	}

	return out.join('');
}
