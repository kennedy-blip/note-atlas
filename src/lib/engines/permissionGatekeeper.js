/**
 * NOTE-ATLAS Hardware & OS Sensor Permission Gatekeeper.
 * Probes native Capacitor Kotlin plugins (`AtlasFocusPlugin`, `AtlasHapticsPlugin`)
 * and Web platform APIs (`getUserMedia`, `storage.persist`, Web Speech, DeviceOrientation, Notification),
 * with transparent ACTIVE / SIMULATOR ACTIVE / RESTRICTED states and 1-tap simulators.
 */

import { Capacitor } from '@capacitor/core';
import { updateSensor, triggerHapticPulse } from '../stores/sensors.js';
import { detectEcoMode } from '../stores/theme.js';
import { pushToast } from '../stores/settings.js';

function getNativePlugin(name) {
	if (typeof window === 'undefined') return null;
	if (!Capacitor.isNativePlatform()) return null;
	return Capacitor.Plugins?.[name] || window.Capacitor?.Plugins?.[name] || null;
}

export function isNativeCapacitor() {
	return typeof window !== 'undefined' && Capacitor.isNativePlatform();
}

/**
 * Generate a realistic bundled whiteboard/notebook SVG data URL for the Camera Scan-to-Note simulator.
 */
export function getBundledSampleScan(variant = 0) {
	const samples = [
		{
			title: 'Whiteboard Architecture Scan (Simulated Capture)',
			svg: `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="420" viewBox="0 0 760 420">
				<defs>
					<linearGradient id="wb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f8fafc"/><stop offset="100%" stop-color="#e2e8f0"/></linearGradient>
				</defs>
				<rect width="760" height="420" rx="18" fill="url(#wb)"/>
				<rect x="20" y="20" width="720" height="380" rx="10" fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="6 6"/>
				<text x="48" y="68" font-family="sans-serif" font-size="24" font-weight="700" fill="#0f172a">CRDT Offline Topology — Whiteboard Sketch</text>
				<rect x="60" y="110" width="170" height="72" rx="12" fill="#dbeafe" stroke="#2563eb" stroke-width="2.5"/>
				<text x="86" y="152" font-family="sans-serif" font-size="16" font-weight="600" fill="#1e3a8a">Device A (Offline)</text>
				<rect x="295" y="110" width="170" height="72" rx="12" fill="#dcfce7" stroke="#16a34a" stroke-width="2.5"/>
				<text x="325" y="152" font-family="sans-serif" font-size="16" font-weight="600" fill="#14532d">RGA Merge Core</text>
				<rect x="530" y="110" width="170" height="72" rx="12" fill="#fef3c7" stroke="#d97706" stroke-width="2.5"/>
				<text x="556" y="152" font-family="sans-serif" font-size="16" font-weight="600" fill="#78350f">Device B (Android)</text>
				<path d="M230 146 L295 146 M530 146 L465 146" stroke="#334155" stroke-width="3" marker-end="url(#arr)"/>
				<rect x="145" y="245" width="470" height="115" rx="14" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>
				<text x="172" y="282" font-family="monospace" font-size="15" fill="#1e293b">• Op ID = (lamport, siteId, counter)</text>
				<text x="172" y="312" font-family="monospace" font-size="15" fill="#1e293b">• SHA-256 convergence across replicas</text>
				<text x="172" y="342" font-family="monospace" font-size="15" fill="#2563eb">• Zero data loss on reconnect ✓</text>
			</svg>`
		},
		{
			title: 'Lecture Notes SM-2 Scan (Simulated Capture)',
			svg: `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="420" viewBox="0 0 760 420">
				<rect width="760" height="420" rx="18" fill="#fffbeb"/>
				<line x1="88" y1="0" x2="88" y2="420" stroke="#fca5a5" stroke-width="2"/>
				<line x1="0" y1="88" x2="760" y2="88" stroke="#bfdbfe" stroke-width="1.5"/>
				<line x1="0" y1="142" x2="760" y2="142" stroke="#bfdbfe" stroke-width="1.5"/>
				<line x1="0" y1="196" x2="760" y2="196" stroke="#bfdbfe" stroke-width="1.5"/>
				<line x1="0" y1="250" x2="760" y2="250" stroke="#bfdbfe" stroke-width="1.5"/>
				<line x1="0" y1="304" x2="760" y2="304" stroke="#bfdbfe" stroke-width="1.5"/>
				<line x1="0" y1="358" x2="760" y2="358" stroke="#bfdbfe" stroke-width="1.5"/>
				<text x="110" y="72" font-family="Georgia, serif" font-size="25" font-weight="700" fill="#1e293b">Spaced Repetition (SM-2) Field Notes</text>
				<text x="110" y="132" font-family="monospace" font-size="18" fill="#1e40af">EF' = EF + (0.1 - (5-q)(0.08 + (5-q)*0.02))</text>
				<text x="110" y="186" font-family="sans-serif" font-size="18" fill="#334155">1. First Good review -&gt; I₁ = 1 day</text>
				<text x="110" y="240" font-family="sans-serif" font-size="18" fill="#334155">2. Second Good review -&gt; I₂ = 6 days</text>
				<text x="110" y="294" font-family="sans-serif" font-size="18" fill="#334155">3. Subsequent -&gt; Iₙ = round(Iₙ₋₁ · EF')</text>
				<text x="110" y="348" font-family="sans-serif" font-size="16" fill="#047857">Perspective corrected &amp; attached offline</text>
			</svg>`
		}
	];
	const chosen = samples[Math.abs(variant) % samples.length];
	return {
		title: chosen.title,
		dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(chosen.svg)}`
	};
}

export async function probeAllSensors() {
	// 1. Storage persist + usage
	if (typeof navigator !== 'undefined' && navigator.storage) {
		try {
			const persisted = (await navigator.storage.persisted?.()) || false;
			const est = (await navigator.storage.estimate?.()) || {};
			updateSensor('storage', {
				status: 'ACTIVE',
				simulator: false,
				persisted,
				usageBytes: est.usage || 0,
				quotaBytes: est.quota || 0,
				detail: persisted ? 'Persistent IndexedDB vault granted' : 'IndexedDB vault active (request persist optional)'
			});
		} catch {
			// keep active
		}
	}

	// 2. Native Android Kotlin plugins check
	const focusPlugin = getNativePlugin('AtlasFocusPlugin');
	const vaultPlugin = getNativePlugin('AtlasVaultPlugin');
	if (focusPlugin) {
		try {
			const t0 = performance.now();
			const cap = await focusPlugin.pingInspector();
			const storageInfo = vaultPlugin?.getStorageMetrics ? await vaultPlugin.getStorageMetrics() : null;
			const latencyMs = Number((cap?.latencyMs ?? (performance.now() - t0)).toFixed(2));
			const apiLevel = storageInfo?.sdkInt ?? null;
			updateSensor('motion', {
				status: 'ACTIVE',
				simulator: false,
				nativeApiLevel: apiLevel,
				nativeLatencyMs: latencyMs,
				detail: `Kotlin AtlasFocusPlugin active (${cap?.hasAccelerometer ? 'Accel+Light' : 'Focus'}, ${latencyMs} ms)`
			});
			await detectEcoMode({
				apiLevel,
				batterySaver: Boolean(cap?.powerSaveMode)
			});
		} catch {
			// Fallback to simulator
		}
	}

	const hapticsPlugin = getNativePlugin('AtlasHapticsPlugin');
	if (hapticsPlugin) {
		updateSensor('haptics', {
			status: 'ACTIVE',
			simulator: false,
			detail: 'Kotlin AtlasHapticsPlugin native vibrator active'
		});
	}

	// 3. Notifications check
	if (typeof Notification !== 'undefined') {
		if (Notification.permission === 'granted') {
			updateSensor('notifications', {
				status: 'ACTIVE',
				simulator: false,
				detail: 'Browser Notification permission granted'
			});
		} else if (Notification.permission === 'denied') {
			updateSensor('notifications', {
				status: 'SIMULATOR ACTIVE',
				simulator: true,
				detail: 'OS permission denied — In-app glass toast fallback active'
			});
		}
	}
}

export async function requestStoragePersistence() {
	if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
		const granted = await navigator.storage.persist();
		const est = (await navigator.storage.estimate?.()) || {};
		updateSensor('storage', {
			status: 'ACTIVE',
			simulator: false,
			persisted: granted,
			usageBytes: est.usage || 0,
			quotaBytes: est.quota || 0,
			detail: granted ? 'Durable storage persistence granted!' : 'Standard IndexedDB storage active (use JSON backup regularly)'
		});
		return granted;
	}
	return false;
}

export async function triggerHapticFeedback(pattern = 'todoTick') {
	const plugin = getNativePlugin('AtlasHapticsPlugin');
	if (plugin) {
		try {
			const t0 = performance.now();
			const res = await (plugin.trigger ? plugin.trigger({ cue: pattern }) : plugin.triggerPattern?.({ pattern }));
			const ms = Number((res?.latencyMs ?? (performance.now() - t0)).toFixed(2));
			updateSensor('haptics', { status: 'ACTIVE', simulator: false, nativeLatencyMs: ms });
			return { native: true, latencyMs: ms };
		} catch {
			// fall through to visual simulator
		}
	}
	triggerHapticPulse();
	if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
		try {
			navigator.vibrate(pattern === 'syncDone' ? [14, 24, 18] : 12);
		} catch {
			// ignore
		}
	}
	return { native: false, latencyMs: 0 };
}

export async function sendReminderNotification(title, body) {
	if (typeof Notification !== 'undefined') {
		if (Notification.permission === 'default') {
			try {
				await Notification.requestPermission();
			} catch {
				// ignore
			}
		}
		if (Notification.permission === 'granted') {
			updateSensor('notifications', { status: 'ACTIVE', simulator: false, detail: 'OS Notifications active' });
			try {
				new Notification(title, { body });
				return { native: true };
			} catch {
				// fallback toast
			}
		}
	}
	updateSensor('notifications', {
		status: 'SIMULATOR ACTIVE',
		simulator: true,
		detail: 'In-app toast simulator active'
	});
	pushToast(`${title}: ${body}`, 'info', 4200);
	return { native: false };
}

export async function getKotlinInspectorTelemetry() {
	const focusPlugin = getNativePlugin('AtlasFocusPlugin');
	const hapticsPlugin = getNativePlugin('AtlasHapticsPlugin');
	const vaultPlugin = getNativePlugin('AtlasVaultPlugin');
	const scanPlugin = getNativePlugin('AtlasScanPlugin');

	if (!focusPlugin && !hapticsPlugin && !vaultPlugin && !scanPlugin) {
		return {
			nativePlatform: false,
			modeLabel: 'Web / PWA Simulator Mode (Kotlin plugins active inside Android APK)',
			focusLatencyMs: null,
			hapticsLatencyMs: null,
			vaultLatencyMs: null,
			scanLatencyMs: null,
			apiLevel: null
		};
	}

	let focusLatencyMs = null;
	let hapticsLatencyMs = null;
	let vaultLatencyMs = null;
	let scanLatencyMs = null;
	let apiLevel = null;

	if (focusPlugin?.pingInspector) {
		try {
			const t0 = performance.now();
			const res = await focusPlugin.pingInspector();
			focusLatencyMs = Number((res?.latencyMs ?? (performance.now() - t0)).toFixed(2));
		} catch {
			// ignore
		}
	}
	if (hapticsPlugin?.pingInspector) {
		try {
			const t0 = performance.now();
			const res = await hapticsPlugin.pingInspector();
			hapticsLatencyMs = Number((res?.latencyMs ?? (performance.now() - t0)).toFixed(2));
		} catch {
			// ignore
		}
	}
	if (vaultPlugin?.getStorageMetrics) {
		try {
			const t0 = performance.now();
			const res = await vaultPlugin.getStorageMetrics();
			vaultLatencyMs = Number((res?.latencyMs ?? (performance.now() - t0)).toFixed(2));
			apiLevel = res?.sdkInt ?? null;
		} catch {
			// ignore
		}
	}
	if (scanPlugin?.getCameraCapabilities) {
		try {
			const t0 = performance.now();
			const res = await scanPlugin.getCameraCapabilities();
			scanLatencyMs = Number((res?.latencyMs ?? (performance.now() - t0)).toFixed(2));
		} catch {
			// ignore
		}
	}

	return {
		nativePlatform: true,
		modeLabel: 'Native Android Capacitor Runtime',
		focusLatencyMs,
		hapticsLatencyMs,
		vaultLatencyMs,
		scanLatencyMs,
		apiLevel
	};
}
