import { writable } from 'svelte/store';

export const ASSIST_PRESETS = [
	{
		id: 'guided',
		label: 'Guided',
		description: 'Slash hints, markdown shortcut tooltips, auto-suggest backlinks, template prompts'
	},
	{
		id: 'writer',
		label: 'Writer',
		description: 'Full manual, clean surface (default)'
	},
	{
		id: 'zen',
		label: 'Zen',
		description: 'Zen Writer forced, typewriter scroll, word-goal + reading-time chip, minimal chrome'
	}
];

function readLocal(key, fallback) {
	if (typeof localStorage === 'undefined') return fallback;
	return localStorage.getItem(key) || fallback;
}

export const assistPreset = writable(readLocal('note_atlas_preset_v1', 'writer'));
export const viewportMode = writable(readLocal('note_atlas_viewport_v1', 'desktop')); // 'desktop' | 'mobile'
export const sidebarOpen = writable(readLocal('note_atlas_sidebar_v1', 'false') === 'true');
export const zenActive = writable(false);
export const zenWordGoal = writable(Number(readLocal('note_atlas_wordgoal_v1', '500')) || 500);
export const ambientSound = writable(readLocal('note_atlas_ambient_v1', 'off')); // 'off' | 'rain' | 'fireplace' | 'brown'

export const activeDrawer = writable(null); // null | 'databases' | 'graph' | 'flashcards' | 'collab' | 'gatekeeper' | 'download' | 'history' | 'sync' | 'settings'
export const gatekeeperTab = writable('sensors'); // 'sensors' | 'sync' | 'apk'
export const activeModal = writable(null); // null | 'command' | 'inspector' | 'share' | 'camera' | 'export'
export const typingCadence = writable(0); // [0..1] telemetry for GLSL shader
export const toasts = writable([]);

let cadenceTimer = null;
let toastSeq = 1;

export function setAssistPreset(id) {
	if (!ASSIST_PRESETS.some((p) => p.id === id)) return;
	assistPreset.set(id);
	if (typeof localStorage !== 'undefined') {
		localStorage.setItem('note_atlas_preset_v1', id);
	}
	if (id === 'zen') {
		zenActive.set(true);
	} else {
		zenActive.set(false);
	}
}

export function setViewportMode(mode) {
	const clean = mode === 'mobile' ? 'mobile' : 'desktop';
	viewportMode.set(clean);
	if (typeof localStorage !== 'undefined') {
		localStorage.setItem('note_atlas_viewport_v1', clean);
	}
}

export function toggleSidebar(forceState = null) {
	sidebarOpen.update((open) => {
		const next = forceState === null ? !open : Boolean(forceState);
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem('note_atlas_sidebar_v1', String(next));
		}
		return next;
	});
}

export function bumpTypingCadence() {
	typingCadence.update((v) => Math.min(1, v + 0.22));
	clearTimeout(cadenceTimer);
	cadenceTimer = setTimeout(() => {
		typingCadence.set(0.05);
		setTimeout(() => typingCadence.set(0), 600);
	}, 260);
}

export function pushToast(message, tone = 'info', durationMs = 3400) {
	const id = toastSeq++;
	toasts.update((list) => [...list.slice(-3), { id, message, tone }]);
	if (durationMs > 0) {
		setTimeout(() => {
			toasts.update((list) => list.filter((t) => t.id !== id));
		}, durationMs);
	}
}

export function openDrawer(name, subTab = null) {
	if (subTab) {
		let curDrawer = null;
		let curTab = null;
		activeDrawer.subscribe((v) => (curDrawer = v))();
		gatekeeperTab.subscribe((v) => (curTab = v))();
		if (curDrawer === name && curTab === subTab) {
			activeDrawer.set(null);
			return;
		}
		gatekeeperTab.set(subTab);
		activeDrawer.set(name);
		return;
	}
	activeDrawer.update((cur) => (cur === name ? null : name));
}

export function openModal(name) {
	activeModal.set(name);
}

export function closeAllOverlays() {
	activeDrawer.set(null);
	activeModal.set(null);
}
