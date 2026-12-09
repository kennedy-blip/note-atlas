/**
 * NOTE-ATLAS Export Engine:
 * - Lossless Markdown (.md)
 * - Styled Standalone HTML (.html)
 * - Valid RFC 4180 CSV (.csv) for Databases
 * - Printable PDF via @media print stylesheet
 */

import { serializeMarkdown } from './markdownAst.js';
import { escapeHtml } from './editorCore.js';
import { resolveRowValues } from './databaseEngine.js';

export function exportPageToMarkdown(page) {
	return serializeMarkdown(page?.blocks || []);
}

export function exportPageToHtml(page) {
	const title = escapeHtml(page?.title || 'Untitled Note');
	const bodyBlocks = (page?.blocks || [])
		.map((b) => {
			const txt = escapeHtml(b.text || '');
			switch (b.type) {
				case 'h1':
					return `<h1>${txt}</h1>`;
				case 'h2':
					return `<h2>${txt}</h2>`;
				case 'h3':
					return `<h3>${txt}</h3>`;
				case 'todo':
					return `<div class="todo"><input type="checkbox" ${b.props?.checked ? 'checked' : ''} disabled /> <span>${txt}</span></div>`;
				case 'bullet':
					return `<ul><li>${txt}</li></ul>`;
				case 'number':
					return `<ol><li>${txt}</li></ol>`;
				case 'quote':
					return `<blockquote>${txt}</blockquote>`;
				case 'callout':
					return `<div class="callout">${txt}</div>`;
				case 'divider':
					return `<hr />`;
				case 'code':
					return `<pre><code>${txt}</code></pre>`;
				case 'math':
					return `<div class="math">$$ ${txt} $$</div>`;
				case 'table': {
					const headers = (b.props?.headers || []).map((h) => `<th>${escapeHtml(h)}</th>`).join('');
					const rows = (b.props?.rows || [])
						.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`)
						.join('');
					return `<table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
				}
				case 'toggle':
					return `<details><summary>${txt}</summary><p>${escapeHtml(b.props?.body || '')}</p></details>`;
				case 'image':
					return `<figure><img src="${escapeHtml(b.props?.url || '')}" alt="${txt}" style="max-width:100%" /><figcaption>${txt}</figcaption></figure>`;
				default:
					return `<p>${txt}</p>`;
			}
		})
		.join('\n');

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${title} — NOTE-ATLAS</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 780px; margin: 40px auto; padding: 0 24px; color: #111827; line-height: 1.6; }
  h1, h2, h3 { margin-top: 1.4em; }
  blockquote { border-left: 3px solid #3b82f6; padding-left: 14px; color: #374151; }
  .callout { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 12px 16px; margin: 12px 0; }
  pre { background: #0f172a; color: #e2e8f0; padding: 14px; border-radius: 10px; overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; }
  th { background: #f8fafc; }
</style>
</head>
<body>
<h1>${title}</h1>
${bodyBlocks}
</body>
</html>`;
}

function escapeCsvCell(val) {
	const s = Array.isArray(val) ? val.join('; ') : String(val ?? '');
	if (/[",\n\r]/.test(s)) {
		return `"${s.replace(/"/g, '""')}"`;
	}
	return s;
}

export function exportDatabaseToCsv(db, allDatabases = []) {
	if (!db) return '';
	const props = db.properties || [];
	const header = props.map((p) => escapeCsvCell(p.name)).join(',');
	const rows = (db.rows || []).map((row) => {
		const resolved = resolveRowValues(db, row, allDatabases);
		return props.map((p) => escapeCsvCell(resolved[p.id])).join(',');
	});
	return [header, ...rows].join('\r\n');
}

export function triggerPrintPdf() {
	if (typeof window !== 'undefined' && typeof window.print === 'function') {
		window.print();
	}
}
