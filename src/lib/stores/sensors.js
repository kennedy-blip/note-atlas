import { writable } from 'svelte/store';

export const SENSOR_KEYS = ['camera', 'storage', 'microphone', 'haptics', 'motion', 'notifications'];

export const sensorsState = writable({
	camera: {
		id: 'camera',
		label: 'Camera (Scan-to-Note)',
		status: 'SIMULATOR ACTIVE', // 'ACTIVE' | 'SIMULATOR ACTIVE' | 'RESTRICTED'
		simulator: true,
		detail: 'Bundled whiteboard/doc scan simulator ready (or grant camera for live capture)'
	},
	storage: {
		id: 'storage',
		label: 'Storage (Offline Vault)',
		status: 'ACTIVE',
		simulator: false,
		persisted: false,
		usageBytes: 0,
		quotaBytes: 0,
		detail: 'IndexedDB note_atlas_db_v1 active'
	},
	microphone: {
		id: 'microphone',
		label: 'Microphone (Voice-to-Note)',
		status: 'SIMULATOR ACTIVE',
		simulator: true,
		detail: 'Typed dictation simulator ready (Web Speech optional when permitted)'
	},
	haptics: {
		id: 'haptics',
		label: 'Haptics',
		status: 'SIMULATOR ACTIVE',
		simulator: true,
		nativeLatencyMs: null,
		detail: 'Visual haptic pulse simulator (Kotlin AtlasHapticsPlugin on Android)'
	},
	motion: {
		id: 'motion',
		label: 'Motion (Zen Breathing)',
		status: 'SIMULATOR ACTIVE',
		simulator: true,
		stillnessLevel: 0.65,
		nativeApiLevel: null,
		detail: 'Manual Zen stillness slider (Kotlin AtlasFocusPlugin on Android)'
	},
	notifications: {
		id: 'notifications',
		label: 'Notifications',
		status: 'SIMULATOR ACTIVE',
		simulator: true,
		detail: 'In-app toast reminders active (Browser Notification optional)'
	}
});

export const hapticPulseTick = writable(0);

export function triggerHapticPulse() {
	hapticPulseTick.update((n) => n + 1);
}

export function updateSensor(id, patch) {
	sensorsState.update((state) => ({
		...state,
		[id]: { ...state[id], ...patch }
	}));
}
