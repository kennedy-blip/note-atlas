<script>
	import { onMount, onDestroy } from 'svelte';
	import graphFragSrc from '../../shaders/graph_view.glsl';
	import { knowledgeGraph, activePageId, selectPage } from '../stores/workspace.js';
	import { computeEgoNetwork, fruchtermanReingold } from '../engines/graphMirror.js';
	import { currentTheme } from '../stores/theme.js';

	export let localOnly = false;
	export let highlightOrphans = true;

	let glCanvas;
	let overlayCanvas;
	let containerEl;

	let width = 620;
	let height = 380;
	let zoom = 1;
	let panX = 0;
	let panY = 0;
	let hoveredNodeId = null;
	let draggedNodeId = null;
	let isPanning = false;
	let lastPointer = { x: 0, y: 0 };
	let pointerMoved = false;

	let positions = {};
	let velocities = {};
	let rafId = null;
	let frameCount = 0;
	let webglReady = false;

	const CLUSTER_COLORS = {
		workspace: [0.43, 0.66, 1.0],
		engineering: [0.49, 0.43, 1.0],
		knowledge: [0.24, 0.84, 0.55],
		learning: [0.96, 0.72, 0.29],
		scratch: [1.0, 0.48, 0.35],
		notes: [0.55, 0.75, 0.98],
		projects: [0.68, 0.52, 1.0]
	};

	function folderRgb(folder) {
		if (CLUSTER_COLORS[folder]) return CLUSTER_COLORS[folder];
		let h = 0;
		for (let i = 0; i < (folder || '').length; i++) h = (h * 31 + folder.charCodeAt(i)) & 0xff;
		return [0.35 + ((h % 60) / 100), 0.52 + (((h >> 2) % 40) / 100), 0.75 + (((h >> 4) % 25) / 100)];
	}

	$: graph = $knowledgeGraph;
	$: filtered = (() => {
		if (!localOnly || !$activePageId) {
			return { nodes: graph.nodes, edges: graph.edges };
		}
		const ego = computeEgoNetwork($activePageId, graph.nodes, graph.edges, graph.pageranks, 20);
		const keep = new Set([$activePageId, ...ego.hop1, ...ego.hop2]);
		return {
			nodes: graph.nodes.filter((n) => keep.has(n.id)),
			edges: graph.edges.filter((e) => keep.has(e.source) && keep.has(e.target))
		};
	})();

	// Re-seed layout deterministically when node set changes
	$: {
		const fr = fruchtermanReingold(filtered.nodes, filtered.edges, Math.max(400, width), Math.max(300, height), 45);
		const nextPos = {};
		const nextVel = {};
		for (const n of filtered.nodes) {
			nextPos[n.id] = positions[n.id] || fr[n.id] || { x: width / 2, y: height / 2 };
			nextVel[n.id] = velocities[n.id] || { x: 0, y: 0 };
		}
		positions = nextPos;
		velocities = nextVel;
	}

	function worldToScreen(wx, wy) {
		return {
			x: (wx - width / 2) * zoom + width / 2 + panX,
			y: (wy - height / 2) * zoom + height / 2 + panY
		};
	}

	function screenToWorld(sx, sy) {
		return {
			x: (sx - width / 2 - panX) / zoom + width / 2,
			y: (sy - height / 2 - panY) / zoom + height / 2
		};
	}

	function stepForces() {
		const nodes = filtered.nodes;
		const edges = filtered.edges;
		const n = nodes.length;
		if (n === 0) return;

		const cx = width / 2;
		const cy = height / 2;
		const repK = Math.min(3400, 1400 + n * 18);

		for (let i = 0; i < n; i++) {
			const u = nodes[i].id;
			if (u === draggedNodeId) continue;
			const pu = positions[u];
			const vu = velocities[u];
			if (!pu || !vu) continue;

			let fx = (cx - pu.x) * 0.008;
			let fy = (cy - pu.y) * 0.008;

			for (let j = 0; j < n; j++) {
				if (i === j) continue;
				const pv = positions[nodes[j].id];
				if (!pv) continue;
				const dx = pu.x - pv.x;
				const dy = pu.y - pv.y;
				const d2 = dx * dx + dy * dy + 28;
				const inv = repK / d2;
				fx += (dx * inv) / Math.sqrt(d2);
				fy += (dy * inv) / Math.sqrt(d2);
			}

			vu.x = (vu.x + fx * 0.16) * 0.84;
			vu.y = (vu.y + fy * 0.16) * 0.84;
		}

		for (const e of edges) {
			const pa = positions[e.source];
			const pb = positions[e.target];
			if (!pa || !pb) continue;
			const dx = pb.x - pa.x;
			const dy = pb.y - pa.y;
			const dist = Math.hypot(dx, dy) || 1;
			const pull = (dist - 105) * 0.025;
			const fx = (dx / dist) * pull;
			const fy = (dy / dist) * pull;
			if (e.source !== draggedNodeId && velocities[e.source]) {
				velocities[e.source].x += fx;
				velocities[e.source].y += fy;
			}
			if (e.target !== draggedNodeId && velocities[e.target]) {
				velocities[e.target].x -= fx;
				velocities[e.target].y -= fy;
			}
		}

		for (const node of nodes) {
			if (node.id === draggedNodeId) continue;
			const p = positions[node.id];
			const v = velocities[node.id];
			if (!p || !v) continue;
			p.x += Math.max(-6, Math.min(6, v.x));
			p.y += Math.max(-6, Math.min(6, v.y));
		}
	}

	const VERT_SRC = `#version 300 es
	in vec2 a_pos;
	in vec2 a_local;
	in vec3 a_color;
	in float a_state;
	in float a_mode;
	in float a_progress;
	uniform vec2 u_res;
	out vec2 v_local;
	out vec3 v_color;
	out float v_state;
	out float v_mode;
	out float v_progress;
	void main() {
		vec2 clip = (a_pos / max(u_res, vec2(1.0))) * 2.0 - 1.0;
		gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
		v_local = a_local;
		v_color = a_color;
		v_state = a_state;
		v_mode = a_mode;
		v_progress = a_progress;
	}`;

	let gl = null;
	let program = null;
	let vbo = null;
	let uniforms = {};

	function initWebGL() {
		if (!glCanvas) return false;
		const ctx = glCanvas.getContext('webgl2', { alpha: true, antialias: true });
		if (!ctx) return false;

		const compile = (type, src) => {
			const s = ctx.createShader(type);
			ctx.shaderSource(s, src);
			ctx.compileShader(s);
			if (!ctx.getShaderParameter(s, ctx.COMPILE_STATUS)) {
				console.warn('Graph shader compile error:', ctx.getShaderInfoLog(s));
				return null;
			}
			return s;
		};

		const vs = compile(ctx.VERTEX_SHADER, VERT_SRC);
		const fs = compile(ctx.FRAGMENT_SHADER, graphFragSrc);
		if (!vs || !fs) return false;

		const prog = ctx.createProgram();
		ctx.attachShader(prog, vs);
		ctx.attachShader(prog, fs);
		ctx.linkProgram(prog);
		if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) return false;

		gl = ctx;
		program = prog;
		vbo = ctx.createBuffer();
		uniforms = {
			u_res: ctx.getUniformLocation(prog, 'u_res'),
			u_time: ctx.getUniformLocation(prog, 'u_time'),
			u_zoom: ctx.getUniformLocation(prog, 'u_zoom'),
			u_theme_mode: ctx.getUniformLocation(prog, 'u_theme_mode')
		};
		return true;
	}

	function renderFrame(timeMs) {
		frameCount++;
		const isEco = $currentTheme === 'eco';
		if (!isEco || frameCount % 3 === 0) {
			stepForces();
		}

		const tSec = timeMs * 0.001;
		const themeMode = $currentTheme === 'daylight' ? 1 : $currentTheme === 'darkroom' ? 2 : isEco ? 3 : 0;

		if (gl && program) {
			const dpr = Math.min(2, window.devicePixelRatio || 1);
			const targetW = Math.max(1, Math.floor(width * dpr));
			const targetH = Math.max(1, Math.floor(height * dpr));
			if (glCanvas.width !== targetW || glCanvas.height !== targetH) {
				glCanvas.width = targetW;
				glCanvas.height = targetH;
			}

			const verts = [];
			const pushVert = (px, py, lx, ly, rgb, state, mode, progress) => {
				verts.push(px, py, lx, ly, rgb[0], rgb[1], rgb[2], state, mode, progress);
			};

			// Edge quads
			for (const e of filtered.edges) {
				const pa = positions[e.source];
				const pb = positions[e.target];
				if (!pa || !pb) continue;
				const sa = worldToScreen(pa.x, pa.y);
				const sb = worldToScreen(pb.x, pb.y);
				const dx = sb.x - sa.x;
				const dy = sb.y - sa.y;
				const len = Math.hypot(dx, dy) || 1;
				const nx = (-dy / len) * 2.4;
				const ny = (dx / len) * 2.4;
				const isRel = e.source === $activePageId || e.target === $activePageId || e.source === hoveredNodeId || e.target === hoveredNodeId;
				const rgb = [0.45, 0.68, 1.0];
				const st = isRel ? 1.0 : 0.0;

				pushVert(sa.x - nx, sa.y - ny, 0, -1, rgb, st, 1.0, 0.0);
				pushVert(sa.x + nx, sa.y + ny, 0, 1, rgb, st, 1.0, 0.0);
				pushVert(sb.x + nx, sb.y + ny, 1, 1, rgb, st, 1.0, 1.0);
				pushVert(sa.x - nx, sa.y - ny, 0, -1, rgb, st, 1.0, 0.0);
				pushVert(sb.x + nx, sb.y + ny, 1, 1, rgb, st, 1.0, 1.0);
				pushVert(sb.x - nx, sb.y - ny, 1, -1, rgb, st, 1.0, 1.0);
			}

			// Node quads
			for (const n of filtered.nodes) {
				const p = positions[n.id];
				if (!p) continue;
				const sc = worldToScreen(p.x, p.y);
				const rad = (14 + Math.min(10, n.degree * 2.5)) * Math.max(0.65, Math.min(1.6, zoom));
				const rgb = folderRgb(n.folder);
				const isAct = n.id === $activePageId || n.id === hoveredNodeId;
				const st = isAct ? 2.0 : highlightOrphans && n.isOrphan ? 1.0 : 0.0;

				pushVert(sc.x - rad, sc.y - rad, -1, -1, rgb, st, 0.0, 0);
				pushVert(sc.x + rad, sc.y - rad, 1, -1, rgb, st, 0.0, 0);
				pushVert(sc.x + rad, sc.y + rad, 1, 1, rgb, st, 0.0, 0);
				pushVert(sc.x - rad, sc.y - rad, -1, -1, rgb, st, 0.0, 0);
				pushVert(sc.x + rad, sc.y + rad, 1, 1, rgb, st, 0.0, 0);
				pushVert(sc.x - rad, sc.y + rad, -1, 1, rgb, st, 0.0, 0);
			}

			gl.viewport(0, 0, targetW, targetH);
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

			gl.useProgram(program);
			gl.uniform2f(uniforms.u_res, width, height);
			gl.uniform1f(uniforms.u_time, tSec);
			gl.uniform1f(uniforms.u_zoom, zoom);
			gl.uniform1f(uniforms.u_theme_mode, themeMode);

			const stride = 10 * 4;
			gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);

			const bindAttr = (name, size, offsetFloats) => {
				const loc = gl.getAttribLocation(program, name);
				if (loc >= 0) {
					gl.enableVertexAttribArray(loc);
					gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offsetFloats * 4);
				}
			};
			bindAttr('a_pos', 2, 0);
			bindAttr('a_local', 2, 2);
			bindAttr('a_color', 3, 4);
			bindAttr('a_state', 1, 7);
			bindAttr('a_mode', 1, 8);
			bindAttr('a_progress', 1, 9);

			gl.drawArrays(gl.TRIANGLES, 0, verts.length / 10);
		}

		// Crisp 2D Canvas labels + software fallback if WebGL unavailable
		if (overlayCanvas) {
			const ctx2d = overlayCanvas.getContext('2d');
			const dpr = Math.min(2, window.devicePixelRatio || 1);
			const cw = Math.max(1, Math.floor(width * dpr));
			const ch = Math.max(1, Math.floor(height * dpr));
			if (overlayCanvas.width !== cw || overlayCanvas.height !== ch) {
				overlayCanvas.width = cw;
				overlayCanvas.height = ch;
			}
			ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx2d.clearRect(0, 0, width, height);

			if (!webglReady) {
				for (const e of filtered.edges) {
					const pa = positions[e.source];
					const pb = positions[e.target];
					if (!pa || !pb) continue;
					const sa = worldToScreen(pa.x, pa.y);
					const sb = worldToScreen(pb.x, pb.y);
					ctx2d.strokeStyle = 'rgba(110, 168, 255, 0.45)';
					ctx2d.lineWidth = 1.5;
					ctx2d.beginPath();
					ctx2d.moveTo(sa.x, sa.y);
					ctx2d.lineTo(sb.x, sb.y);
					ctx2d.stroke();
				}
			}

			ctx2d.font = '600 11.5px Inter, system-ui, sans-serif';
			ctx2d.textAlign = 'center';
			for (const n of filtered.nodes) {
				const p = positions[n.id];
				if (!p) continue;
				const sc = worldToScreen(p.x, p.y);
				if (!webglReady) {
					const rgb = folderRgb(n.folder);
					ctx2d.fillStyle = `rgb(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)})`;
					ctx2d.beginPath();
					ctx2d.arc(sc.x, sc.y, 7 + Math.min(6, n.degree * 1.5), 0, Math.PI * 2);
					ctx2d.fill();
				}
				const isHighlight = n.id === $activePageId || n.id === hoveredNodeId;
				ctx2d.fillStyle = themeMode === 1 ? '#111827' : themeMode === 2 ? '#ff9a59' : isHighlight ? '#ffffff' : 'rgba(238, 242, 255, 0.86)';
				ctx2d.fillText(n.title.slice(0, 24), sc.x, sc.y + 22);
			}
		}

		rafId = requestAnimationFrame(renderFrame);
	}

	function hitTestNode(sx, sy) {
		const world = screenToWorld(sx, sy);
		let best = null;
		let bestDist = 22 / Math.max(0.5, zoom);
		for (const n of filtered.nodes) {
			const p = positions[n.id];
			if (!p) continue;
			const d = Math.hypot(world.x - p.x, world.y - p.y);
			if (d < bestDist) {
				best = n.id;
				bestDist = d;
			}
		}
		return best;
	}

	function onPointerDown(e) {
		const rect = overlayCanvas.getBoundingClientRect();
		const sx = e.clientX - rect.left;
		const sy = e.clientY - rect.top;
		lastPointer = { x: sx, y: sy };
		pointerMoved = false;
		const hit = hitTestNode(sx, sy);
		if (hit) draggedNodeId = hit;
		else isPanning = true;
	}

	function onPointerMove(e) {
		const rect = overlayCanvas.getBoundingClientRect();
		const sx = e.clientX - rect.left;
		const sy = e.clientY - rect.top;
		const dx = sx - lastPointer.x;
		const dy = sy - lastPointer.y;
		if (Math.hypot(dx, dy) > 3) pointerMoved = true;

		if (draggedNodeId && positions[draggedNodeId]) {
			positions[draggedNodeId].x += dx / zoom;
			positions[draggedNodeId].y += dy / zoom;
		} else if (isPanning) {
			panX += dx;
			panY += dy;
		} else {
			hoveredNodeId = hitTestNode(sx, sy);
		}
		lastPointer = { x: sx, y: sy };
	}

	function onPointerUp(e) {
		if (draggedNodeId && !pointerMoved) {
			selectPage(draggedNodeId);
		}
		draggedNodeId = null;
		isPanning = false;
	}

	function onWheel(e) {
		e.preventDefault();
		const factor = e.deltaY < 0 ? 1.12 : 0.89;
		zoom = Math.max(0.35, Math.min(2.8, zoom * factor));
	}

	onMount(() => {
		const ro = new ResizeObserver((entries) => {
			for (const ent of entries) {
				width = Math.max(300, Math.floor(ent.contentRect.width));
				height = Math.max(240, Math.floor(ent.contentRect.height));
			}
		});
		if (containerEl) ro.observe(containerEl);
		webglReady = initWebGL();
		rafId = requestAnimationFrame(renderFrame);
		return () => ro.disconnect();
	});

	onDestroy(() => {
		if (rafId) cancelAnimationFrame(rafId);
	});

	$: hoveredNode = filtered.nodes.find((n) => n.id === hoveredNodeId) || null;
</script>

<div class="graph-container glass-panel" bind:this={containerEl}>
	<canvas bind:this={glCanvas} class="graph-canvas"></canvas>
	<canvas
		bind:this={overlayCanvas}
		class="graph-canvas interactive"
		on:pointerdown={onPointerDown}
		on:pointermove={onPointerMove}
		on:pointerup={onPointerUp}
		on:pointerleave={onPointerUp}
		on:wheel={onWheel}
	></canvas>

	<div class="graph-hud">
		<span class="hud-pill">{webglReady ? 'WebGL2 GLSL' : '2D Fallback'} · {filtered.nodes.length} nodes · {filtered.edges.length} links</span>
		<div class="hud-btns">
			<button type="button" class="chip-btn" on:click={() => (zoom = Math.min(2.8, zoom * 1.2))}>+</button>
			<button type="button" class="chip-btn" on:click={() => (zoom = Math.max(0.35, zoom * 0.84))}>−</button>
			<button type="button" class="chip-btn" on:click={() => { zoom = 1; panX = 0; panY = 0; }}>Reset</button>
		</div>
	</div>

	{#if hoveredNode}
		<div class="graph-tooltip glass-panel">
			<strong>{hoveredNode.title}</strong>
			<div>Folder: {hoveredNode.folder} · Links: {hoveredNode.degree} · PR: {hoveredNode.pagerank}</div>
			{#if hoveredNode.isOrphan}
				<div class="orphan-txt">Orphan page — click node to open &amp; link</div>
			{:else}
				<div class="click-txt">Click node to navigate</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.graph-container {
		position: relative;
		width: 100%;
		height: 360px;
		border-radius: 16px;
		overflow: hidden;
		background: radial-gradient(circle at 50% 45%, rgba(110, 168, 255, 0.08), transparent 72%);
	}

	.graph-canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}

	.graph-canvas.interactive {
		cursor: grab;
	}

	.graph-canvas.interactive:active {
		cursor: grabbing;
	}

	.graph-hud {
		position: absolute;
		top: 10px;
		left: 10px;
		right: 10px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		pointer-events: none;
	}

	.hud-pill {
		font-size: 11px;
		padding: 3px 9px;
		border-radius: 999px;
		background: var(--surface-strong);
		border: 1px solid var(--border-hairline);
		color: var(--text-muted);
	}

	.hud-btns {
		display: flex;
		gap: 4px;
		pointer-events: auto;
	}

	.graph-tooltip {
		position: absolute;
		bottom: 10px;
		left: 10px;
		padding: 8px 10px;
		border-radius: 12px;
		font-size: 11.5px;
		pointer-events: none;
	}

	.orphan-txt {
		color: var(--warn);
	}

	.click-txt {
		color: var(--accent);
	}
</style>
