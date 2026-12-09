/**
 * NOTE-ATLAS Template Engine:
 * Built-in templates (Meeting Notes, Project Tracker, Weekly Review, Reading Log, Habit Tracker)
 * + Save-your-own custom templates + Admin template governance.
 */

export const BUILTIN_TEMPLATES = [
	{
		id: 'tpl-meeting',
		name: 'Meeting Notes',
		icon: '🗓',
		category: 'Collaboration',
		governed: true,
		locked: false,
		title: 'Sync Meeting Notes',
		accent: '#6ea8ff',
		folder: 'meetings',
		blocks: [
			{ type: 'callout', indent: 0, text: 'Attendees: @team · Date: Today · Goal: Align sprint milestones #meeting', props: { tone: 'info' } },
			{ type: 'h2', indent: 0, text: 'Agenda & Context', props: {} },
			{ type: 'bullet', indent: 0, text: 'Review progress from [[Architecture Roadmap]]', props: {} },
			{ type: 'bullet', indent: 0, text: 'Unblock offline CRDT sync testing', props: {} },
			{ type: 'h2', indent: 0, text: 'Action Items', props: {} },
			{ type: 'todo', indent: 0, text: 'Verify Kanban formula column (`prop("Due") - now()`)', props: { checked: false } },
			{ type: 'todo', indent: 0, text: 'Export weekly report as PDF + Markdown', props: { checked: false } },
			{ type: 'h2', indent: 0, text: 'Decisions & Notes', props: {} },
			{ type: 'toggle', indent: 0, text: 'What guarantees convergence after offline edits? #card', props: { open: false, body: 'Causal-tree RGA ordering with (lamport, siteId, counter) IDs and LWW metadata.' } }
		]
	},
	{
		id: 'tpl-project',
		name: 'Project Sprint',
		icon: '🚀',
		category: 'Planning',
		governed: true,
		locked: false,
		title: 'Project Blueprint',
		accent: '#7c6eff',
		folder: 'projects',
		blocks: [
			{ type: 'h1', indent: 0, text: 'Project Scope & Architecture', props: {} },
			{ type: 'paragraph', indent: 0, text: 'Connected to [[Architecture Roadmap]] and [[Knowledge Graph Lab]]. #project', props: {} },
			{ type: 'diagram', indent: 0, text: 'graph LR\n  A[Capture] --> B[CRDT Merge]\n  B --> C[Graph + BM25]\n  C --> D[SRS Memory]', props: { engine: 'mermaid' } },
			{ type: 'h2', indent: 0, text: 'Milestones', props: {} },
			{ type: 'table', indent: 0, text: 'Phase | Owner | Status', props: { headers: ['Phase', 'Owner', 'Target'], rows: [['Core Engine', 'Atlas', 'Complete'], ['Android APK', 'Release', 'Ready']] } },
			{ type: 'todo', indent: 0, text: 'Run Runtime Inspector parity check', props: { checked: true } },
			{ type: 'todo', indent: 0, text: 'Review flashcards before sprint demo', props: { checked: false } }
		],
		createDatabase: {
			title: 'Sprint Deliverables',
			activeView: 'board',
			groupByPropId: 'status',
			datePropId: 'due',
			properties: [
				{ id: 'title', name: 'Deliverable', type: 'text' },
				{
					id: 'status',
					name: 'Status',
					type: 'select',
					options: [
						{ label: 'Backlog', color: '#64748b' },
						{ label: 'In Progress', color: '#f59e0b' },
						{ label: 'Shipped', color: '#10b981' }
					]
				},
				{ id: 'due', name: 'Due', type: 'date' },
				{ id: 'days_left', name: 'Days Left', type: 'formula', formula: 'prop("Due") - now()' },
				{ id: 'done', name: 'Verified', type: 'checkbox' }
			],
			rows: [
				{ id: 'sp-1', cells: { title: 'CRDT Offline Engine', status: 'Shipped', due: '2026-12-12', done: true } },
				{ id: 'sp-2', cells: { title: 'WebGL2 Force Graph', status: 'In Progress', due: '2026-12-15', done: false } },
				{ id: 'sp-3', cells: { title: 'Android Kotlin Haptics', status: 'Backlog', due: '2026-12-20', done: false } }
			]
		}
	},
	{
		id: 'tpl-weekly',
		name: 'Weekly Review',
		icon: '🧭',
		category: 'Reflection',
		governed: true,
		locked: false,
		title: 'Weekly Review',
		accent: '#3dd68c',
		folder: 'journal',
		blocks: [
			{ type: 'quote', indent: 0, text: 'Clarity comes from connecting fragments into a living atlas. #review', props: {} },
			{ type: 'h2', indent: 0, text: 'Wins This Week', props: {} },
			{ type: 'number', indent: 0, text: 'Zero-loss local-first workspace running offline', props: {} },
			{ type: 'number', indent: 0, text: 'Cleared daily SM-2 flashcard streak', props: {} },
			{ type: 'h2', indent: 0, text: 'Next Week Priorities', props: {} },
			{ type: 'todo', indent: 0, text: 'Audit orphan notes in Graph View', props: { checked: false } },
			{ type: 'todo', indent: 0, text: 'Deep writing session in Zen Writer', props: { checked: false } }
		]
	},
	{
		id: 'tpl-reading',
		name: 'Reading Log',
		icon: '📚',
		category: 'Knowledge',
		governed: true,
		locked: false,
		title: 'Reading Log & Synthesis',
		accent: '#f6b74b',
		folder: 'library',
		blocks: [
			{ type: 'h1', indent: 0, text: 'Book / Paper Synthesis', props: {} },
			{ type: 'paragraph', indent: 0, text: 'Capture core thesis, equations, and atomic flashcards from your reading. #reading', props: {} },
			{ type: 'h2', indent: 0, text: 'Key Formula', props: {} },
			{ type: 'math', indent: 0, text: "EF' = EF + (0.1 - (5 - q)(0.08 + (5 - q)0.02))", props: {} },
			{ type: 'h2', indent: 0, text: 'Flashcards Extracted', props: {} },
			{ type: 'toggle', indent: 0, text: 'What does BM25 b=0.75 control? #card', props: { open: false, body: 'Document length normalization weight (0 = none, 1 = full length normalization).' } }
		],
		createDatabase: {
			title: 'Reading Shelf',
			activeView: 'gallery',
			groupByPropId: 'status',
			datePropId: 'finished',
			properties: [
				{ id: 'title', name: 'Book / Paper', type: 'text' },
				{
					id: 'status',
					name: 'Stage',
					type: 'select',
					options: [
						{ label: 'Queued', color: '#64748b' },
						{ label: 'Reading', color: '#3b82f6' },
						{ label: 'Synthesized', color: '#10b981' }
					]
				},
				{ id: 'rating', name: 'Rating', type: 'number' },
				{ id: 'finished', name: 'Target Date', type: 'date' }
			],
			rows: [
				{ id: 'rd-1', cells: { title: 'Designing Data-Intensive Applications', status: 'Synthesized', rating: 5, finished: '2026-12-01' } },
				{ id: 'rd-2', cells: { title: 'How to Take Smart Notes', status: 'Reading', rating: 5, finished: '2026-12-18' } }
			]
		}
	},
	{
		id: 'tpl-habits',
		name: 'Habit Tracker',
		icon: '🔥',
		category: 'Routine',
		governed: true,
		locked: false,
		title: 'Daily Habit Compass',
		accent: '#ff7a59',
		folder: 'habits',
		blocks: [
			{ type: 'h1', indent: 0, text: 'Daily Habit Loop', props: {} },
			{ type: 'paragraph', indent: 0, text: 'Small daily actions compound across your [[Weekly Review]]. #habits', props: {} },
			{ type: 'todo', indent: 0, text: '20m Zen writing block before noon', props: { checked: true } },
			{ type: 'todo', indent: 0, text: 'Review 10 SRS Flashcards', props: { checked: false } },
			{ type: 'todo', indent: 0, text: 'Link 2 unlinked mentions in Backlinks panel', props: { checked: false } }
		]
	}
];
