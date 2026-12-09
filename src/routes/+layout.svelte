<script>
	import { onMount, onDestroy } from 'svelte';
	import { spring } from 'svelte/motion';
	import 'katex/dist/katex.min.css';
	import '../app.css';
	import glassFragSrc from '../shaders/glass_underlay.glsl';

	import { currentTheme, applyTheme, detectEcoMode } from '$lib/stores/theme.js';
	import { currentRole } from '$lib/stores/role.js';
	import {
		viewportMode,
		setViewportMode,
		toggleSidebar,
		activeDrawer,
		activeModal,
		openDrawer,
		openModal,
		closeAllOverlays,
		zenActive,
		typingCadence,
		toasts
	} from '$lib/stores/settings.js';
	import {
		initWorkspace,
		flushAllPendingSaves,
		activePage,
		searchCorpus,
		selectPage,
		activeDatabaseId,
		createBlankQuickPage
	} from '$lib/stores/workspace.js';
	import { syncQueueState, flushSyncQueue } from '$lib/db/syncQueue.js';
	import { probeAllSensors } from '$lib/engines/permissionGatekeeper.js';
	import { searchWorkspace } from '$lib/engines/searchIndex.js';
	import { APK_METADATA } from '$lib/engines/apkStreamGenerator.js';

	import GooeyFilter from '$lib/components/GooeyFilter.svelte';
	import PhoneFrame from '$lib/components/PhoneFrame.svelte';
	import SidebarTree from '$lib/components/SidebarTree.svelte';
	import ModuleOrb from '$lib/components/ModuleOrb.svelte';
	import ThemeSwitcher from '$lib/components/ThemeSwitcher.svelte';
	import RoleSwitcher from '$lib/components/RoleSwitcher.svelte';
	import DepthPushModal, { depthPushProgress } from '$lib/components/DepthPushModal.svelte';
	import ZenWriter from '$lib/components/ZenWriter.svelte';

	import DrawerDatabases from '$lib/components/DrawerDatabases.svelte';
	import DrawerGraph from '$lib/components/DrawerGraph.svelte';
	import DrawerFlashcards from '$lib/components/DrawerFlashcards.svelte';
	import DrawerCollab from '$lib/components/DrawerCollab.svelte';
	import GatekeeperDrawer from '$lib/components/GatekeeperDrawer.svelte';
	import DrawerEditor from '$lib/components/DrawerEditor.svelte';
	import RuntimeInspector from '$lib/components/RuntimeInspector.svelte';

	let underlayCanvas;
	let gl = null;
	let program = null;
	let uniforms = {};
	let rafId = null;

	// Spring-smoothed pointer/gyroscope specular light coordinates [0..1]
	const lightPos = spring({ x: 0.5, y: 0.25 }, { stiffness: 0.14, damping: 0.65 });
	let cmdQuery = '';
	let cmdInputEl;

	$: if ($activeModal === 'command' && cmdInputEl) {
		queueMicrotask(() => cmdInputEl?.focus());
	}

	$: cmdHits = $activeModal === 'command' ? searchWorkspace($searchCorpus, cmdQuery) : [];
	$: if (typeof document !== 'undefined') {
		document.documentElement.style.setProperty('--light-x', `${($lightPos.x * 100).toFixed(1)}%`);
		document.documentElement.style.setProperty('--light-y', `${($lightPos.y * 100).toFixed(1)}%`);
	}

	function hexToRgbVec(hex) {
		const clean = String(hex || '#6ea8ff').replace('#', '');
		if (clean.length !== 6) return [0.43, 0.66, 1.0];
		return [
			parseInt(clean.slice(0, 2), 16) / 255,
			parseInt(clean.slice(2, 4), 16) / 255,
			parseInt(clean.slice(4, 6), 16) / 255
		];
	}

	const QUAD_VERT = `#version 300 es
	in vec2 a_pos;
	void main() {
		gl_Position = vec4(a_pos, 0.0, 1.0);
	}`;

	function initUnderlayWebGL() {
		if (!underlayCanvas) return false;
		const ctx = underlayCanvas.getContext('webgl2', { alpha: false, antialias: false });
		if (!ctx) return false;

		const compile = (type, src) => {
			const s = ctx.createShader(type);
			ctx.shaderSource(s, src);
			ctx.compileShader(s);
			if (!ctx.getShaderParameter(s, ctx.COMPILE_STATUS)) return null;
			return s;
		};
		const vs = compile(ctx.VERTEX_SHADER, QUAD_VERT);
		const fs = compile(ctx.FRAGMENT_SHADER, glassFragSrc);
		if (!vs || !fs) return false;

		const prog = ctx.createProgram();
		ctx.attachShader(prog, vs);
		ctx.attachShader(prog, fs);
		ctx.linkProgram(prog);
		if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) return false;

		gl = ctx;
		program = prog;
		const buf = ctx.createBuffer();
		ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
		ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), ctx.STATIC_DRAW);
		const loc = ctx.getAttribLocation(prog, 'a_pos');
		ctx.enableVertexAttribArray(loc);
		ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0);

		uniforms = {
			u_time: ctx.getUniformLocation(prog, 'u_time'),
			u_resolution: ctx.getUniformLocation(prog, 'u_resolution'),
			u_accent: ctx.getUniformLocation(prog, 'u_accent'),
			u_typing_cadence: ctx.getUniformLocation(prog, 'u_typing_cadence'),
			u_focus: ctx.getUniformLocation(prog, 'u_focus'),
			u_theme_mode: ctx.getUniformLocation(prog, 'u_theme_mode'),
			u_pointer: ctx.getUniformLocation(prog, 'u_pointer')
		};
		return true;
	}

	function drawUnderlay(nowMs) {
		if (gl && program && underlayCanvas) {
			const isEco = $currentTheme === 'eco';
			const dpr = isEco ? 0.5 : Math.min(1.5, window.devicePixelRatio || 1);
			const w = Math.max(1, Math.floor(window.innerWidth * dpr));
			const h = Math.max(1, Math.floor(window.innerHeight * dpr));
			if (underlayCanvas.width !== w || underlayCanvas.height !== h) {
				underlayCanvas.width = w;
				underlayCanvas.height = h;
			}
			const accent = hexToRgbVec($activePage?.accent);
			const mode = $currentTheme === 'daylight' ? 1 : $currentTheme === 'darkroom' ? 2 : isEco ? 3 : 0;

			gl.viewport(0, 0, w, h);
			gl.useProgram(program);
			gl.uniform1f(uniforms.u_time, nowMs * 0.001);
			gl.uniform2f(uniforms.u_resolution, w, h);
			gl.uniform3f(uniforms.u_accent, accent[0], accent[1], accent[2]);
			gl.uniform1f(uniforms.u_typing_cadence, $typingCadence);
			gl.uniform1f(uniforms.u_focus, $zenActive ? 1.0 : 0.0);
			gl.uniform1f(uniforms.u_theme_mode, mode);
			gl.uniform2f(uniforms.u_pointer, $lightPos.x, 1.0 - $lightPos.y);
			gl.drawArrays(gl.TRIANGLES, 0, 6);
		}
		rafId = requestAnimationFrame(drawUnderlay);
	}

	function onPointerMove(e) {
		if (!window.innerWidth || !window.innerHeight) return;
		lightPos.set({
			x: Math.max(0, Math.min(1, e.clientX / window.innerWidth)),
			y: Math.max(0, Math.min(1, e.clientY / window.innerHeight))
		});
	}

	function onDeviceOrientation(e) {
		if (e.gamma == null || e.beta == null) return;
		const nx = Math.max(0.05, Math.min(0.95, 0.5 + e.gamma / 75));
		const ny = Math.max(0.05, Math.min(0.95, 0.5 + (e.beta - 35) / 75));
		lightPos.set({ x: nx, y: ny });
	}

	function onGlobalKeydown(e) {
		const mod = e.metaKey || e.ctrlKey;
		if (mod && (e.key.toLowerCase() === 'p' || (e.key.toLowerCase() === 'k' && e.shiftKey) || (e.key.toLowerCase() === 'k' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !document.activeElement?.isContentEditable))) {
			e.preventDefault();
			cmdQuery = '';
			openModal('command');
		}
	}

	function onVisibilityChange() {
		if (document.visibilityState === 'hidden') {
			flushAllPendingSaves().catch(() => {});
		}
	}

	function onOnlineReconnect() {
		flushSyncQueue({ force: true }).catch(() => {});
	}

	onMount(async () => {
		applyTheme($currentTheme);
		await initWorkspace();
		await detectEcoMode();
		await probeAllSensors();

		initUnderlayWebGL();
		rafId = requestAnimationFrame(drawUnderlay);

		if ('serviceWorker' in navigator) {
			navigator.serviceWorker.register('/sw.js').catch(() => {});
		}

		window.addEventListener('pointermove', onPointerMove, { passive: true });
		window.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });
		window.addEventListener('online', onOnlineReconnect);
		document.addEventListener('visibilitychange', onVisibilityChange);
	});

	onDestroy(() => {
		if (rafId) cancelAnimationFrame(rafId);
		if (typeof window !== 'undefined') {
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('deviceorientation', onDeviceOrientation);
			window.removeEventListener('online', onOnlineReconnect);
			document.removeEventListener('visibilitychange', onVisibilityChange);
		}
	});
</script>

<svelte:window on:keydown={onGlobalKeydown} />

<!-- L1 Telemetry-reactive WebGL2 Underlay + Film Grain -->
<canvas bind:this={underlayCanvas} class="atlas-layer-underlay" aria-hidden="true"></canvas>
<GooeyFilter />

<PhoneFrame>
	<!-- Depth-Pushable Workspace Container -->
	<div
		class="atlas-layer-workspace"
		style={`transform: scale(${1 - 0.06 * $depthPushProgress}); border-radius: ${28 * $depthPushProgress}px; filter: blur(${8 * $depthPushProgress}px); overflow: hidden;`}
	>
		<!-- Slim 44px Topbar (<= 8% chrome mandate) -->
		<header class="atlas-topbar no-print">
			<div class="tb-left">
				<button type="button" class="chip-btn" on:click={() => toggleSidebar()} title="Toggle Sidebar">
					☰
				</button>
				<div class="breadcrumbs" title="Active Page">
					<span class="bc-brand">NOTE-ATLAS</span>
					<span class="bc-sep">/</span>
					<span class="bc-page">{$activePage?.icon || '✦'} {$activePage?.title || 'Untitled'}</span>
				</div>
				<button type="button" class="chip-btn" on:click={createBlankQuickPage} title="New Page">
					+ Page
				</button>
			</div>

			<div class="tb-right">
				<button type="button" class="chip-btn" on:click={() => { cmdQuery = ''; openModal('command'); }} title="Command Palette (Cmd/Ctrl+P)">
					⌘K
				</button>
				<button
					type="button"
					class="chip-btn"
					class:active={$zenActive}
					on:click={() => zenActive.update((v) => !v)}
					title="Toggle Zen Writer Focus Mode"
				>
					🧘 Zen
				</button>
				<button
					type="button"
					class="chip-btn"
					on:click={() => openDrawer('settings')}
					title="Writer Presets & 5k Benchmark"
				>
					⚙
				</button>
				<button
					type="button"
					class="chip-btn"
					class:active={$viewportMode === 'mobile'}
					on:click={() => setViewportMode($viewportMode === 'mobile' ? 'desktop' : 'mobile')}
					title="Toggle Desktop / Mobile APK 390x844 Preview"
				>
					{$viewportMode === 'mobile' ? '🖥 Desktop' : '📱 Mobile'}
				</button>
				<button
					type="button"
					class="chip-btn"
					on:click={() => openDrawer('gatekeeper', 'sensors')}
					title="IndexedDB Sync Queue & Sensor Gatekeeper"
				>
					💾 {$syncQueueState.items.length > 0 ? $syncQueueState.items.length : 'Local'}
				</button>
				<button
					type="button"
					class="chip-btn"
					on:click={() => openDrawer('gatekeeper', 'apk')}
					title={`Download Android APK (${APK_METADATA.releaseTag})`}
				>
					⬇ APK
				</button>
				<ThemeSwitcher compact={true} />
				<RoleSwitcher />
			</div>
		</header>

		<!-- Main Body: Collapsible Sidebar + 90-100% Editor Surface -->
		<div class="workspace-body">
			<SidebarTree />
			<main class="editor-stage">
				<slot />
			</main>
		</div>
	</div>

	<!-- Floating Zen HUD & Gooey Metaball Module Orb -->
	<ZenWriter embedded={false} />
	<ModuleOrb />

	<!-- Module Drawers (L2) -->
	{#if $activeDrawer === 'databases'}
		<DrawerDatabases />
	{:else if $activeDrawer === 'graph'}
		<DrawerGraph />
	{:else if $activeDrawer === 'flashcards'}
		<DrawerFlashcards />
	{:else if $activeDrawer === 'collab'}
		<DrawerCollab />
	{:else if $activeDrawer === 'gatekeeper'}
		<GatekeeperDrawer />
	{:else if $activeDrawer === 'settings'}
		<DrawerEditor />
	{/if}

	<!-- L3 Depth Push Modals -->
	<DepthPushModal
		open={$activeModal === 'command'}
		title="⌘K Command Palette & BM25 Search"
		subtitle="Instant offline full-text + fuzzy navigation across pages, databases, and flashcards"
		onClose={closeAllOverlays}
	>
		<div class="cmd-wrap">
			<input
				bind:this={cmdInputEl}
				type="search"
				class="cmd-in"
				placeholder="Search pages, blocks, #tags, or jump to a module..."
				bind:value={cmdQuery}
			/>
			<div class="cmd-quick">
				<button type="button" class="chip-btn" on:click={() => { closeAllOverlays(); createBlankQuickPage(); }}>+ New Page</button>
				<button type="button" class="chip-btn" on:click={() => { closeAllOverlays(); openDrawer('databases'); }}>⊞ Databases</button>
				<button type="button" class="chip-btn" on:click={() => { closeAllOverlays(); openDrawer('graph'); }}>🕸 Graph View</button>
				<button type="button" class="chip-btn" on:click={() => { closeAllOverlays(); openDrawer('flashcards'); }}>⚡ Flashcards</button>
				<button type="button" class="chip-btn" on:click={() => { closeAllOverlays(); openDrawer('collab'); }}>📤 Export / Share</button>
				<button type="button" class="chip-btn" on:click={() => { closeAllOverlays(); openDrawer('gatekeeper', 'apk'); }}>📱 APK ({APK_METADATA.releaseTag})</button>
			</div>
			<div class="cmd-hits">
				{#each cmdHits.slice(0, 14) as hit}
					<button
						type="button"
						class="cmd-row glass-panel"
						on:click={() => {
							if (hit.kind === 'database' && hit.dbId) {
								activeDatabaseId.set(hit.dbId);
								closeAllOverlays();
								openDrawer('databases');
							} else if (hit.pageId) {
								selectPage(hit.pageId);
								closeAllOverlays();
							}
						}}
					>
						<strong>{hit.title}</strong>
						<span class="cmd-meta">{hit.kind} · {hit.score.toFixed(2)}</span>
					</button>
				{/each}
			</div>
		</div>
	</DepthPushModal>

	<DepthPushModal
		open={$activeModal === 'inspector'}
		title="🔬 Polyglot Runtime Inspector (Admin)"
		subtitle="Python ↔ JS Golden Vector Parity, Kotlin Native Latency, 0.0% TS Assertion & IndexedDB Vault"
		maxWidth="840px"
		onClose={closeAllOverlays}
	>
		<RuntimeInspector />
	</DepthPushModal>

	<!-- In-App Toast Stack -->
	{#if $toasts.length > 0}
		<div class="toast-stack no-print" aria-live="polite">
			{#each $toasts as toast (toast.id)}
				<div class={`toast-pill glass-panel ${toast.tone}`}>{toast.message}</div>
			{/each}
		</div>
	{/if}
</PhoneFrame>

<style>
	.tb-left,
	.tb-right {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.tb-right {
		overflow-x: auto;
	}

	.breadcrumbs {
		display: flex;
		align-items: center;
		gap: 5px;
		font-size: 12.5px;
		min-width: 0;
	}

	.bc-brand {
		font-weight: 800;
		letter-spacing: 0.04em;
		color: var(--accent);
		white-space: nowrap;
	}

	.bc-sep {
		color: var(--text-faint);
	}

	.bc-page {
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 220px;
	}

	.workspace-body {
		flex: 1;
		min-height: 0;
		display: flex;
		position: relative;
	}

	.editor-stage {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.cmd-wrap {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.cmd-in {
		width: 100%;
		padding: 10px 14px;
		border-radius: 12px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-size: 14px;
		outline: none;
	}

	.cmd-quick {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.cmd-hits {
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-height: 360px;
		overflow-y: auto;
	}

	.cmd-row {
		padding: 9px 12px;
		border-radius: 12px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		text-align: left;
		cursor: pointer;
	}

	.cmd-meta {
		font-size: 11px;
		color: var(--accent);
	}

	.toast-stack {
		position: fixed;
		bottom: 18px;
		left: 18px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		z-index: 70;
		max-width: min(360px, 85vw);
	}

	.toast-pill {
		padding: 8px 12px;
		border-radius: 12px;
		font-size: 12.5px;
		font-weight: 500;
	}

	.toast-pill.ok {
		border-color: var(--ok);
	}

	.toast-pill.warn {
		border-color: var(--warn);
	}

	.toast-pill.danger {
		border-color: var(--danger);
	}
</style>
