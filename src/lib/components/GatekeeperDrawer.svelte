<script>
	import { onMount, onDestroy } from 'svelte';
	import { activeDrawer, gatekeeperTab, openModal, pushToast } from '../stores/settings.js';
	import { currentRole, setRole } from '../stores/role.js';
	import { sensorsState, updateSensor } from '../stores/sensors.js';
	import { activePage, activeBlockId, insertBlockAfter, updateBlockText } from '../stores/workspace.js';
	import {
		probeAllSensors,
		requestStoragePersistence,
		triggerHapticFeedback,
		sendReminderNotification,
		getBundledSampleScan
	} from '../engines/permissionGatekeeper.js';
	import SyncQueuePanel from './SyncQueuePanel.svelte';
	import DownloadHub from './DownloadHub.svelte';

	let cameraStream = null;
	let videoEl;
	let showCamPreview = false;
	let dictationDraft = 'Captured voice-to-note synthesis: CRDT ops merge conflict-free across offline devices.';
	let scanVariant = 0;

	async function startCameraScan() {
		if (!navigator.mediaDevices?.getUserMedia) {
			updateSensor('camera', { status: 'RESTRICTED', simulator: true, detail: 'Camera API unavailable — using bundled scan simulator' });
			insertSampleScan();
			return;
		}
		try {
			cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
			showCamPreview = true;
			updateSensor('camera', { status: 'ACTIVE', simulator: false, detail: 'Live camera capture ready' });
			queueMicrotask(() => {
				if (videoEl) videoEl.srcObject = cameraStream;
			});
		} catch {
			updateSensor('camera', { status: 'SIMULATOR ACTIVE', simulator: true, detail: 'Permission declined — bundled scan simulator active' });
			insertSampleScan();
		}
	}

	function stopCamera() {
		cameraStream?.getTracks().forEach((t) => t.stop());
		cameraStream = null;
		showCamPreview = false;
	}

	function captureCameraFrame() {
		if (!videoEl || !$activePage) return;
		const canvas = document.createElement('canvas');
		canvas.width = 760;
		canvas.height = 460;
		const ctx = canvas.getContext('2d');
		ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
		// Contrast & edge enhancement for whiteboard clarity
		ctx.filter = 'contrast(1.18) saturate(1.08)';
		ctx.drawImage(canvas, 0, 0);
		const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
		insertBlockAfter($activePage.id, $activeBlockId, {
			type: 'image',
			props: { url: dataUrl, source: 'camera-scan' },
			text: `Camera Scan ${new Date().toLocaleTimeString()}`
		});
		stopCamera();
		pushToast('Captured & inserted scan image into active page!', 'ok');
	}

	function insertSampleScan() {
		if (!$activePage) return;
		const sample = getBundledSampleScan(scanVariant++);
		insertBlockAfter($activePage.id, $activeBlockId, {
			type: 'image',
			props: { url: sample.dataUrl, source: 'simulator-scan' },
			text: sample.title
		});
		updateSensor('camera', { status: 'SIMULATOR ACTIVE', simulator: true, detail: 'Inserted bundled whiteboard/doc scan' });
		pushToast(`Inserted "${sample.title}"`, 'ok');
	}

	function startVoiceOrDictation() {
		const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
		if (SR) {
			try {
				const rec = new SR();
				rec.lang = 'en-US';
				rec.interimResults = false;
				rec.onresult = (ev) => {
					const transcript = ev.results?.[0]?.[0]?.transcript || '';
					if (transcript && $activePage) {
						insertBlockAfter($activePage.id, $activeBlockId, { type: 'paragraph', text: `🎙 ${transcript}` });
						pushToast('Transcribed Web Speech voice-to-note!', 'ok');
					}
				};
				rec.onerror = () => {
					updateSensor('microphone', { status: 'SIMULATOR ACTIVE', simulator: true, detail: 'Web Speech unavailable offline — Typed dictation ready' });
				};
				rec.start();
				updateSensor('microphone', { status: 'ACTIVE', simulator: false, detail: 'Web Speech API listening (labelled)' });
				return;
			} catch {
				// fallback below
			}
		}
		insertSimulatedDictation();
	}

	function insertSimulatedDictation() {
		if (!$activePage || !dictationDraft.trim()) return;
		insertBlockAfter($activePage.id, $activeBlockId, {
			type: 'paragraph',
			text: `🎙 [Simulated Voice-to-Note] ${dictationDraft.trim()}`
		});
		pushToast('Inserted simulated dictation block into active page', 'ok');
	}

	function updateMotionSlider(val) {
		updateSensor('motion', {
			status: 'SIMULATOR ACTIVE',
			simulator: true,
			stillnessLevel: Number(val),
			detail: `Manual stillness breathing level: ${Math.round(Number(val) * 100)}%`
		});
	}

	onMount(() => {
		probeAllSensors();
	});

	onDestroy(() => {
		stopCamera();
	});
</script>

<div class="drawer-shell glass-panel glass-specular no-print">
	<header class="drawer-head">
		<div class="tabs">
			<button type="button" class="chip-btn" class:active={$gatekeeperTab === 'sensors'} on:click={() => gatekeeperTab.set('sensors')}>
				🛡 Sensor Gatekeeper
			</button>
			<button type="button" class="chip-btn" class:active={$gatekeeperTab === 'sync'} on:click={() => gatekeeperTab.set('sync')}>
				🗄 Sync Queue
			</button>
			<button type="button" class="chip-btn" class:active={$gatekeeperTab === 'apk'} on:click={() => gatekeeperTab.set('apk')}>
				📱 APK Hub
			</button>
			{#if $currentRole === 'admin'}
				<button type="button" class="chip-btn" on:click={() => openModal('inspector')}>
					🔬 Runtime Inspector
				</button>
			{:else}
				<button type="button" class="chip-btn" on:click={() => { setRole('admin'); openModal('inspector'); }}>
					🔬 Inspector (Admin)
				</button>
			{/if}
		</div>
		<button type="button" class="chip-btn" on:click={() => activeDrawer.set(null)}>✕</button>
	</header>

	<div class="drawer-body">
		{#if $gatekeeperTab === 'sensors'}
			<div class="sensor-grid">
				<!-- 1. Camera -->
				<div class="sensor-card glass-panel">
					<div class="s-top">
						<strong>📷 {$sensorsState.camera.label}</strong>
						<span class="badge" class:sim={$sensorsState.camera.simulator} class:rest={$sensorsState.camera.status === 'RESTRICTED'}>
							{$sensorsState.camera.status}
						</span>
					</div>
					<div class="s-desc">{$sensorsState.camera.detail}</div>
					<div class="s-acts">
						<button type="button" class="chip-btn" on:click={startCameraScan}>Use Camera</button>
						<button type="button" class="chip-btn active" on:click={insertSampleScan}>1-Tap Sample Scan</button>
					</div>
					{#if showCamPreview}
						<video bind:this={videoEl} autoplay playsinline class="cam-vid"></video>
						<div class="s-acts">
							<button type="button" class="chip-btn active" on:click={captureCameraFrame}>Capture Scan-to-Note</button>
							<button type="button" class="chip-btn" on:click={stopCamera}>Cancel</button>
						</div>
					{/if}
				</div>

				<!-- 2. Storage -->
				<div class="sensor-card glass-panel">
					<div class="s-top">
						<strong>💾 {$sensorsState.storage.label}</strong>
						<span class="badge">{$sensorsState.storage.status}</span>
					</div>
					<div class="s-desc">
						{$sensorsState.storage.detail}
						{#if $sensorsState.storage.usageBytes}
							({Math.round($sensorsState.storage.usageBytes / 1024)} KB used)
						{/if}
					</div>
					<div class="s-acts">
						<button type="button" class="chip-btn active" on:click={requestStoragePersistence}>
							Request Durable Persist
						</button>
					</div>
				</div>

				<!-- 3. Microphone -->
				<div class="sensor-card glass-panel">
					<div class="s-top">
						<strong>🎙 {$sensorsState.microphone.label}</strong>
						<span class="badge" class:sim={$sensorsState.microphone.simulator}>
							{$sensorsState.microphone.status}
						</span>
					</div>
					<div class="s-desc">{$sensorsState.microphone.detail}</div>
					<input type="text" class="mini-in" bind:value={dictationDraft} placeholder="Dictation text..." />
					<div class="s-acts">
						<button type="button" class="chip-btn" on:click={startVoiceOrDictation}>Web Speech</button>
						<button type="button" class="chip-btn active" on:click={insertSimulatedDictation}>1-Tap Typed Dictation</button>
					</div>
				</div>

				<!-- 4. Haptics -->
				<div class="sensor-card glass-panel">
					<div class="s-top">
						<strong>📳 {$sensorsState.haptics.label}</strong>
						<span class="badge" class:sim={$sensorsState.haptics.simulator}>
							{$sensorsState.haptics.status}
						</span>
					</div>
					<div class="s-desc">{$sensorsState.haptics.detail}</div>
					<div class="s-acts">
						<button type="button" class="chip-btn active" on:click={() => triggerHapticFeedback('todoTick')}>
							Test Tick Pulse
						</button>
						<button type="button" class="chip-btn" on:click={() => triggerHapticFeedback('syncDone')}>
							Test Sync Pattern
						</button>
					</div>
				</div>

				<!-- 5. Motion -->
				<div class="sensor-card glass-panel">
					<div class="s-top">
						<strong>🫧 {$sensorsState.motion.label}</strong>
						<span class="badge" class:sim={$sensorsState.motion.simulator}>
							{$sensorsState.motion.status}
						</span>
					</div>
					<div class="s-desc">{$sensorsState.motion.detail}</div>
					<label class="slider-lbl">
						Stillness / Breathing Sync ({Math.round(($sensorsState.motion.stillnessLevel || 0.65) * 100)}%):
						<input
							type="range"
							min="0"
							max="1"
							step="0.05"
							value={$sensorsState.motion.stillnessLevel ?? 0.65}
							on:input={(e) => updateMotionSlider(e.currentTarget.value)}
						/>
					</label>
				</div>

				<!-- 6. Notifications -->
				<div class="sensor-card glass-panel">
					<div class="s-top">
						<strong>🔔 {$sensorsState.notifications.label}</strong>
						<span class="badge" class:sim={$sensorsState.notifications.simulator}>
							{$sensorsState.notifications.status}
						</span>
					</div>
					<div class="s-desc">{$sensorsState.notifications.detail}</div>
					<div class="s-acts">
						<button
							type="button"
							class="chip-btn active"
							on:click={() => sendReminderNotification('SRS Review Due', '3 flashcards ready for review in Note-Atlas.')}
						>
							1-Tap Test Reminder
						</button>
					</div>
				</div>
			</div>
		{:else if $gatekeeperTab === 'sync'}
			<SyncQueuePanel />
		{:else}
			<DownloadHub />
		{/if}
	</div>
</div>

<style>
	.drawer-shell {
		position: fixed;
		right: 16px;
		top: 56px;
		bottom: 16px;
		width: min(760px, calc(100vw - 32px));
		border-radius: 20px;
		z-index: 40;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	.drawer-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 12px 16px;
		border-bottom: 1px solid var(--border-hairline);
	}

	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.drawer-body {
		flex: 1;
		overflow-y: auto;
		padding: 14px 16px;
	}

	.sensor-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
		gap: 10px;
	}

	.sensor-card {
		padding: 12px;
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.s-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		font-size: 13px;
	}

	.badge {
		font-size: 10px;
		font-weight: 700;
		padding: 2px 7px;
		border-radius: 999px;
		background: rgba(61, 214, 140, 0.18);
		color: var(--ok);
		white-space: nowrap;
	}

	.badge.sim {
		background: rgba(246, 183, 75, 0.18);
		color: var(--warn);
	}

	.badge.rest {
		background: rgba(245, 101, 101, 0.18);
		color: var(--danger);
	}

	.s-desc {
		font-size: 11.5px;
		color: var(--text-muted);
	}

	.s-acts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.mini-in {
		width: 100%;
		padding: 5px 8px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-size: 12px;
	}

	.cam-vid {
		width: 100%;
		max-height: 180px;
		border-radius: 10px;
		background: #000;
	}

	.slider-lbl {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 11.5px;
		color: var(--text-muted);
	}
</style>
