import { writable, derived } from 'svelte/store';

export const ROLES = [
	{
		id: 'standard',
		label: 'Standard',
		title: 'Writer',
		maxWorkspaces: 3,
		summary: 'Unlimited blocks & pages, databases, backlinks, Graph View, offline CRDT, 3 workspaces'
	},
	{
		id: 'pro',
		label: 'Pro',
		title: 'Knowledge Manager',
		maxWorkspaces: Infinity,
		summary: 'Unlocks SRS Flashcards, NOTE-ATLAS://v1 share codes + QR, Math/Code-Run/Diagrams, full version history, unlimited workspaces & collab hosting'
	},
	{
		id: 'admin',
		label: 'Admin',
		title: 'Workspace Director',
		maxWorkspaces: Infinity,
		summary: 'All Pro features + Template Governance + Polyglot Runtime Inspector (Python/JS parity & telemetry)'
	}
];

const STORAGE_KEY = 'note_atlas_role_v1';

function getInitialRole() {
	if (typeof localStorage !== 'undefined') {
		const saved = localStorage.getItem(STORAGE_KEY);
		if (ROLES.some((r) => r.id === saved)) return saved;
	}
	return 'pro'; // Default to Pro or switchable live in 1 click so features shine immediately while testing Standard/Admin freely
}

export const currentRole = writable(getInitialRole());

export const roleMeta = derived(currentRole, ($role) => ROLES.find((r) => r.id === $role) || ROLES[0]);

export function setRole(roleId) {
	if (!ROLES.some((r) => r.id === roleId)) return;
	currentRole.set(roleId);
	if (typeof localStorage !== 'undefined') {
		localStorage.setItem(STORAGE_KEY, roleId);
	}
}

export function hasCapability(roleId, feature) {
	switch (feature) {
		case 'flashcards':
		case 'share_codes':
		case 'advanced_blocks':
		case 'full_history':
		case 'unlimited_workspaces':
		case 'collab_host':
			return roleId === 'pro' || roleId === 'admin';
		case 'template_governance':
		case 'runtime_inspector':
			return roleId === 'admin';
		default:
			return true;
	}
}
