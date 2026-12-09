/**
 * NOTE-ATLAS Block Model, Slash Command Catalog & Markdown Shortcuts.
 */

export const BLOCK_CATALOG = [
	{
		type: 'paragraph',
		label: 'Text',
		hint: 'Plain writing block',
		shortcut: '',
		keywords: ['text', 'p', 'paragraph', 'body'],
		icon: '¶',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'h1',
		label: 'Heading 1',
		hint: 'Large section title',
		shortcut: '# ',
		keywords: ['h1', 'heading', 'title', 'large'],
		icon: 'H1',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'h2',
		label: 'Heading 2',
		hint: 'Medium section heading',
		shortcut: '## ',
		keywords: ['h2', 'heading', 'subtitle'],
		icon: 'H2',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'h3',
		label: 'Heading 3',
		hint: 'Small subheading',
		shortcut: '### ',
		keywords: ['h3', 'heading', 'small'],
		icon: 'H3',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'todo',
		label: 'To-do List',
		hint: 'Track tasks with a checkbox',
		shortcut: '[] ',
		keywords: ['todo', 'checkbox', 'task', 'check'],
		icon: '☑',
		tier: 'standard',
		defaultProps: { checked: false }
	},
	{
		type: 'bullet',
		label: 'Bulleted List',
		hint: 'Unordered list item',
		shortcut: '- ',
		keywords: ['bullet', 'list', 'ul', 'dot'],
		icon: '•',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'number',
		label: 'Numbered List',
		hint: 'Ordered list item',
		shortcut: '1. ',
		keywords: ['number', 'ordered', 'ol', 'list'],
		icon: '1.',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'toggle',
		label: 'Toggle Block',
		hint: 'Collapsible answer or details (#card-ready)',
		shortcut: '',
		keywords: ['toggle', 'collapse', 'accordion', 'flashcard', 'details'],
		icon: '▸',
		tier: 'standard',
		defaultProps: { open: true, body: '' }
	},
	{
		type: 'quote',
		label: 'Quote',
		hint: 'Capture an insight or citation',
		shortcut: '> ',
		keywords: ['quote', 'blockquote', 'cite'],
		icon: '❝',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'callout',
		label: 'Callout',
		hint: 'Highlight key takeaways or notes',
		shortcut: '',
		keywords: ['callout', 'info', 'note', 'alert', 'tip'],
		icon: '✦',
		tier: 'standard',
		defaultProps: { tone: 'info' }
	},
	{
		type: 'divider',
		label: 'Divider',
		hint: 'Visual horizontal separator',
		shortcut: '---',
		keywords: ['divider', 'hr', 'line', 'separator'],
		icon: '―',
		tier: 'standard',
		defaultProps: {}
	},
	{
		type: 'image',
		label: 'Image / Scan',
		hint: 'Embed URL, upload, or Camera Scan-to-Note',
		shortcut: '',
		keywords: ['image', 'img', 'photo', 'scan', 'camera'],
		icon: '🖼',
		tier: 'standard',
		defaultProps: { url: '', source: 'upload' }
	},
	{
		type: 'file',
		label: 'File Attachment',
		hint: 'Attach a local document or reference',
		shortcut: '',
		keywords: ['file', 'attachment', 'pdf', 'doc'],
		icon: '📎',
		tier: 'standard',
		defaultProps: { url: '', sizeBytes: 0, mime: 'application/octet-stream' }
	},
	{
		type: 'bookmark',
		label: 'Web Bookmark',
		hint: 'Styled rich link card',
		shortcut: '',
		keywords: ['bookmark', 'link', 'url', 'card'],
		icon: '🔖',
		tier: 'standard',
		defaultProps: { url: 'https://note-atlas.local', description: 'Saved reference card' }
	},
	{
		type: 'math',
		label: 'Math Equation (KaTeX)',
		hint: 'Display LaTeX mathematics',
		shortcut: '$$',
		keywords: ['math', 'katex', 'latex', 'equation', 'formula'],
		icon: '∑',
		tier: 'pro',
		defaultProps: {}
	},
	{
		type: 'code',
		label: 'Code Sandbox',
		hint: 'Syntax-highlighted code + live JS runner',
		shortcut: '```',
		keywords: ['code', 'js', 'javascript', 'python', 'sandbox'],
		icon: '</>',
		tier: 'pro',
		defaultProps: { language: 'javascript' }
	},
	{
		type: 'table',
		label: 'Power Table',
		hint: 'Editable structured grid with headers',
		shortcut: '',
		keywords: ['table', 'grid', 'spreadsheet', 'matrix'],
		icon: '⊞',
		tier: 'standard',
		defaultProps: {
			headers: ['Metric', 'Value', 'Notes'],
			rows: [
				['Latency', '< 8 ms', 'IndexedDB p95'],
				['Sync', 'CRDT RGA', 'Zero data loss']
			]
		}
	},
	{
		type: 'diagram',
		label: 'Mermaid Diagram',
		hint: 'Pure-JS flowchart / graph SVG renderer',
		shortcut: '',
		keywords: ['diagram', 'mermaid', 'flowchart', 'chart'],
		icon: '◈',
		tier: 'pro',
		defaultProps: { engine: 'mermaid' }
	},
	{
		type: 'embed',
		label: 'Embed / Database',
		hint: 'Embed a live workspace Database or external frame',
		shortcut: '',
		keywords: ['embed', 'database', 'board', 'iframe'],
		icon: '⬡',
		tier: 'standard',
		defaultProps: { url: '', databaseId: '' }
	}
];

export function getBlockSpec(type) {
	return BLOCK_CATALOG.find((b) => b.type === type) || BLOCK_CATALOG[0];
}

export function filterSlashCommands(query) {
	const q = String(query || '').trim().toLowerCase();
	if (!q) return BLOCK_CATALOG;
	return BLOCK_CATALOG.filter(
		(item) =>
			item.label.toLowerCase().includes(q) ||
			item.type.toLowerCase().includes(q) ||
			item.keywords.some((k) => k.includes(q))
	);
}

/**
 * Match prefix Markdown shortcut at start of text input.
 * Returns `{ type, props, remainingText }` or null.
 */
export function matchMarkdownShortcut(text) {
	if (!text) return null;
	if (text.startsWith('### ')) {
		return { type: 'h3', props: {}, remainingText: text.slice(4) };
	}
	if (text.startsWith('## ')) {
		return { type: 'h2', props: {}, remainingText: text.slice(3) };
	}
	if (text.startsWith('# ')) {
		return { type: 'h1', props: {}, remainingText: text.slice(2) };
	}
	if (text.startsWith('- [ ] ') || text.startsWith('[] ')) {
		const offset = text.startsWith('- [ ] ') ? 6 : 3;
		return { type: 'todo', props: { checked: false }, remainingText: text.slice(offset) };
	}
	if (text.startsWith('- [x] ') || text.startsWith('[x] ')) {
		const offset = text.startsWith('- [x] ') ? 6 : 4;
		return { type: 'todo', props: { checked: true }, remainingText: text.slice(offset) };
	}
	if (text.startsWith('- ') || text.startsWith('* ')) {
		return { type: 'bullet', props: {}, remainingText: text.slice(2) };
	}
	if (/^\d+\.\s/.test(text)) {
		return { type: 'number', props: {}, remainingText: text.replace(/^\d+\.\s/, '') };
	}
	if (text.startsWith('> ')) {
		return { type: 'quote', props: {}, remainingText: text.slice(2) };
	}
	if (text === '---') {
		return { type: 'divider', props: {}, remainingText: '' };
	}
	if (text.startsWith('```')) {
		const lang = text.slice(3).trim() || 'javascript';
		return {
			type: 'code',
			props: { language: lang },
			remainingText: '// Write code and click Run\nconsole.log("Hello Note-Atlas!");'
		};
	}
	if (text === '$$') {
		return { type: 'math', props: {}, remainingText: "EF' = EF + 0.1" };
	}
	return null;
}
