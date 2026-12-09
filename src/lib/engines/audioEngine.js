/**
 * NOTE-ATLAS Procedural Web Audio Soundscape Engine.
 * Synthesizes Rain, Fireplace crackle, and Warm Brown Noise completely offline
 * with zero external audio assets.
 */

let ctx = null;
let masterGain = null;
let activeNodes = [];
let crackleTimer = null;
let currentMode = 'off';

function ensureAudioCtx() {
	if (typeof window === 'undefined') return null;
	const Ctx = window.AudioContext || window.webkitAudioContext;
	if (!Ctx) return null;
	if (!ctx) {
		ctx = new Ctx();
		masterGain = ctx.createGain();
		masterGain.gain.value = 0.24;
		masterGain.connect(ctx.destination);
	}
	if (ctx.state === 'suspended') {
		ctx.resume().catch(() => {});
	}
	return ctx;
}

function createNoiseBuffer(audioCtx, kind = 'brown', seconds = 3) {
	const sampleRate = audioCtx.sampleRate;
	const length = sampleRate * seconds;
	const buffer = audioCtx.createBuffer(1, length, sampleRate);
	const data = buffer.getChannelData(0);

	if (kind === 'brown') {
		let lastOut = 0;
		for (let i = 0; i < length; i++) {
			const white = Math.random() * 2 - 1;
			lastOut = (lastOut + 0.02 * white) / 1.02;
			data[i] = lastOut * 3.2;
		}
	} else {
		// Pink/rain approximation
		let b0 = 0, b1 = 0, b2 = 0;
		for (let i = 0; i < length; i++) {
			const white = Math.random() * 2 - 1;
			b0 = 0.99765 * b0 + white * 0.099046;
			b1 = 0.963 * b1 + white * 0.2965164;
			b2 = 0.57 * b2 + white * 1.0526913;
			data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.11;
		}
	}
	return buffer;
}

export function stopAmbientSound() {
	clearInterval(crackleTimer);
	crackleTimer = null;
	for (const node of activeNodes) {
		try {
			node.stop?.();
			node.disconnect?.();
		} catch {
			// ignore
		}
	}
	activeNodes = [];
	currentMode = 'off';
}

export function startAmbientSound(mode = 'off', volume = 0.25) {
	stopAmbientSound();
	if (!mode || mode === 'off') return;
	const audioCtx = ensureAudioCtx();
	if (!audioCtx) return;

	currentMode = mode;
	masterGain.gain.setTargetAtTime(Math.max(0.02, Math.min(0.8, volume)), audioCtx.currentTime, 0.12);

	const src = audioCtx.createBufferSource();
	src.buffer = createNoiseBuffer(audioCtx, mode === 'rain' ? 'pink' : 'brown', 4);
	src.loop = true;

	const filter = audioCtx.createBiquadFilter();
	if (mode === 'rain') {
		filter.type = 'bandpass';
		filter.frequency.value = 950;
		filter.Q.value = 0.55;
	} else if (mode === 'fireplace') {
		filter.type = 'lowpass';
		filter.frequency.value = 320;
	} else {
		filter.type = 'lowpass';
		filter.frequency.value = 460;
	}

	src.connect(filter);
	filter.connect(masterGain);
	src.start();
	activeNodes.push(src, filter);

	if (mode === 'fireplace') {
		crackleTimer = setInterval(() => {
			if (!ctx || currentMode !== 'fireplace') return;
			if (Math.random() > 0.55) return;
			const osc = ctx.createOscillator();
			const g = ctx.createGain();
			osc.type = 'triangle';
			osc.frequency.value = 180 + Math.random() * 900;
			g.gain.setValueAtTime(0.03 + Math.random() * 0.04, ctx.currentTime);
			g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.045);
			osc.connect(g);
			g.connect(masterGain);
			osc.start();
			osc.stop(ctx.currentTime + 0.05);
		}, 160);
	}
}

export function setAmbientVolume(volume) {
	if (masterGain && ctx) {
		masterGain.gain.setTargetAtTime(Math.max(0.02, Math.min(0.8, volume)), ctx.currentTime, 0.08);
	}
}

export function getAmbientMode() {
	return currentMode;
}
