import { writable } from 'svelte/store';

export const THEMES = [
	{ id: 'obsidian', label: 'Obsidian', short: 'Obsidian', modeIndex: 0 },
	{ id: 'daylight', label: 'Daylight Frost', short: 'Daylight', modeIndex: 1 },
	{ id: 'darkroom', label: 'Darkroom 620nm', short: '620nm', modeIndex: 2 },
	{ id: 'eco', label: 'Eco-Glass', short: 'Eco', modeIndex: 3 }
];

const STORAGE_KEY = 'note_atlas_theme_v1';

function getInitialTheme() {
	if (typeof localStorage !== 'undefined') {
		const saved = localStorage.getItem(STORAGE_KEY);
		if (THEMES.some((t) => t.id === saved)) return saved;
	}
	return 'obsidian';
}

export const currentTheme = writable(getInitialTheme());
export const ecoAutoReason = writable(null);

export function applyTheme(themeId) {
	const valid = THEMES.some((t) => t.id === themeId) ? themeId : 'obsidian';
	currentTheme.set(valid);
	if (typeof document !== 'undefined') {
		document.documentElement.setAttribute('data-theme', valid);
	}
	if (typeof localStorage !== 'undefined') {
		localStorage.setItem(STORAGE_KEY, valid);
	}
}

/**
 * Auto-enable Eco-Glass if Android API < 31 or device Battery Saver is active.
 */
export async function detectEcoMode({ apiLevel = null, batterySaver = false } = {}) {
	let reason = null;
	if (apiLevel !== null && apiLevel < 31) {
		reason = `Android API ${apiLevel} (< 31)`;
	} else if (batterySaver) {
		reason = 'Battery Saver active';
	} else if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
		try {
			const bat = await navigator.getBattery();
			if (bat && !bat.charging && bat.level <= 0.18) {
				reason = `Low battery (${Math.round(bat.level * 100)}%)`;
			}
		} catch {
			// Ignore unsupported battery API
		}
	}
	ecoAutoReason.set(reason);
	if (reason) {
		applyTheme('eco');
	}
	return reason;
}
