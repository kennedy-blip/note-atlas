<script>
	import { activeDrawer, pushToast } from '../stores/settings.js';
	import { currentRole, hasCapability, setRole } from '../stores/role.js';
	import { activePage, createNewPage, importMarkdownAsPage } from '../stores/workspace.js';
	import {
		collabPeers,
		localSiteId,
		createOfflineSandboxPair,
		applyDeviceASimEdit,
		applyDeviceBSimEdit,
		reconnectAndMergeSandbox
	} from '../engines/collab.js';
	import {
		meshState,
		createMeshOffer,
		acceptOfferAndCreateAnswer,
		completeMeshAnswer,
		closeMesh
	} from '../engines/webrtcMesh.js';
	import { exportPageToMarkdown, exportPageToHtml, triggerPrintPdf } from '../engines/exportEngine.js';
	import { encodeShareCode, decodeShareCode } from '../engines/shareCodes.js';
	import { exportVaultSnapshotJson, importVaultSnapshotJson, triggerBrowserDownload } from '../db/exporter.js';
	import { canonicalHash } from '../engines/crdtSync.js';
	import ZenWriter from './ZenWriter.svelte';
	import QrSvg from './QrSvg.svelte';

	let tab = 'collab'; // 'collab' | 'zen' | 'export'
	let sandbox = createOfflineSandboxPair();
	let simStateA = canonicalHash(sandbox.deviceA);
	let simStateB = canonicalHash(sandbox.deviceB);
	let mergeResult = null;

	let remoteOfferInput = '';
	let remoteAnswerInput = '';
	let shareCodeIn = '';
	let mdImportText = '';

	$: canCollabHost = hasCapability($currentRole, 'collab_host');
	$: canShareCodes = hasCapability($currentRole, 'share_codes');
	$: generatedShareCode = $activePage && canShareCodes ? encodeShareCode($activePage) : '';

	function simEditA() {
		simStateA = applyDeviceASimEdit(sandbox);
		mergeResult = null;
	}

	function simEditB() {
		simStateB = applyDeviceBSimEdit(sandbox);
		mergeResult = null;
	}

	function simMerge() {
		mergeResult = reconnectAndMergeSandbox(sandbox);
		simStateA = canonicalHash(sandbox.deviceA);
		simStateB = canonicalHash(sandbox.deviceB);
		if (mergeResult.converged) {
			pushToast('CRDT Offline Merge converged cleanly (0 data loss)!', 'ok');
		}
	}

	function simReset() {
		sandbox = createOfflineSandboxPair();
		simStateA = canonicalHash(sandbox.deviceA);
		simStateB = canonicalHash(sandbox.deviceB);
		mergeResult = null;
	}

	function doExportMd() {
		if (!$activePage) return;
		const md = exportPageToMarkdown($activePage);
		triggerBrowserDownload(`${($activePage.title || 'note').toLowerCase().replace(/\s+/g, '-')}.md`, md, 'text/markdown;charset=utf-8');
		pushToast('Exported lossless Markdown (.md)', 'ok');
	}

	function doExportHtml() {
		if (!$activePage) return;
		const html = exportPageToHtml($activePage);
		triggerBrowserDownload(`${($activePage.title || 'note').toLowerCase().replace(/\s+/g, '-')}.html`, html, 'text/html;charset=utf-8');
		pushToast('Exported styled HTML', 'ok');
	}

	async function doExportVaultJson() {
		const json = await exportVaultSnapshotJson();
		triggerBrowserDownload('note-atlas-vault-backup.json', json, 'application/json;charset=utf-8');
		pushToast('Exported full 5-store IndexedDB JSON backup', 'ok');
	}

	function handleVaultRestore(e) {
		const file = e.currentTarget.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = async () => {
			try {
				const stats = await importVaultSnapshotJson(String(reader.result));
				pushToast(`Restored ${stats.pages} pages, ${stats.databases} DBs — reload to hydrate.`, 'ok');
			} catch (err) {
				pushToast(err.message, 'danger');
			}
		};
		reader.readAsText(file);
	}

	function handleImportShareCode() {
		try {
			const payload = decodeShareCode(shareCodeIn);
			const created = createNewPage({
				title: payload.title,
				icon: payload.icon,
				folder: payload.folder,
				blocks: payload.blocks
			});
			shareCodeIn = '';
			pushToast(`Imported "${created.title}" via NOTE-ATLAS://v1 code`, 'ok');
		} catch (err) {
			pushToast(err.message, 'danger');
		}
	}

	function handleImportMd() {
		if (!mdImportText.trim()) return;
		const created = importMarkdownAsPage('Imported Markdown Note', mdImportText);
		mdImportText = '';
		pushToast(`Imported Markdown into "${created.title}"`, 'ok');
	}
</script>

<div class="drawer-shell glass-panel glass-specular no-print">
	<header class="drawer-head">
		<div class="tabs">
			<button type="button" class="chip-btn" class:active={tab === 'collab'} on:click={() => (tab = 'collab')}>
				🤝 CRDT Collab
			</button>
			<button type="button" class="chip-btn" class:active={tab === 'zen'} on:click={() => (tab = 'zen')}>
				🧘 Zen Writer
			</button>
			<button type="button" class="chip-btn" class:active={tab === 'export'} on:click={() => (tab = 'export')}>
				📤 Export &amp; Share
			</button>
		</div>
		<button type="button" class="chip-btn" on:click={() => activeDrawer.set(null)}>✕</button>
	</header>

	<div class="drawer-body">
		{#if tab === 'collab'}
			<div class="banner glass-panel">
				<div>
					<strong>Local Site: <code>{localSiteId}</code></strong>
					<div class="sub-txt">
						Server collaboration optional — local-first CRDT &amp; BroadcastChannel tab sync work 100% offline.
						Active tab peers: {Object.keys($collabPeers).length}.
					</div>
				</div>
			</div>

			<!-- 2-Device Offline Merge Simulator -->
			<section class="card-box glass-panel">
				<div class="box-head">
					<strong>📱↔💻 2-Device Offline CRDT Merge Sandbox</strong>
					<button type="button" class="chip-btn" on:click={simReset}>Reset</button>
				</div>
				<div class="sim-grid">
					<div class="sim-dev glass-panel">
						<div class="dev-title">Device A (Laptop Offline)</div>
						<div class="dev-hash">SHA: {simStateA.hash.slice(0, 14)} · Queued: {sandbox.queuedOpsA.length} ops</div>
						{#each simStateA.snapshot.blocks as b}
							<div class="dev-blk">[{b.type}] {b.props?.checked ? '☑' : ''} {b.text}</div>
						{/each}
						<button type="button" class="chip-btn active" on:click={simEditA}>+ Edit Offline on Device A</button>
					</div>

					<div class="sim-dev glass-panel">
						<div class="dev-title">Device B (Android Offline)</div>
						<div class="dev-hash">SHA: {simStateB.hash.slice(0, 14)} · Queued: {sandbox.queuedOpsB.length} ops</div>
						{#each simStateB.snapshot.blocks as b}
							<div class="dev-blk">[{b.type}] {b.props?.checked ? '☑' : ''} {b.text}</div>
						{/each}
						<button type="button" class="chip-btn active" on:click={simEditB}>+ Edit Offline on Device B</button>
					</div>
				</div>

				<div class="merge-row">
					<button type="button" class="chip-btn active" on:click={simMerge}>
						⚡ Reconnect &amp; CRDT Merge
					</button>
					{#if mergeResult}
						<span class="merge-badge" class:ok={mergeResult.converged}>
							{mergeResult.converged ? '✔ Converged (Identical SHA-256)' : '✖ Diverged'} · {mergeResult.hashA.slice(0, 12)}
						</span>
					{/if}
				</div>
			</section>

			<!-- WebRTC P2P Mesh -->
			<section class="card-box glass-panel">
				<div class="box-head">
					<strong>🕸 Local WebRTC Peer Mesh ({$meshState.status})</strong>
					{#if !canCollabHost}
						<button type="button" class="chip-btn" on:click={() => setRole('pro')}>Unlock Host (Pro)</button>
					{:else if $meshState.status === 'connected'}
						<button type="button" class="chip-btn" on:click={closeMesh}>Disconnect</button>
					{/if}
				</div>
				{#if canCollabHost}
					<div class="webrtc-controls">
						<button type="button" class="chip-btn active" on:click={createMeshOffer}>1. Create Host Offer</button>
						{#if $meshState.localSignal}
							<textarea class="sig-box" rows="2" readonly value={$meshState.localSignal}></textarea>
						{/if}
						<div class="sig-row">
							<input type="text" class="mini-in" placeholder="Paste remote Offer..." bind:value={remoteOfferInput} />
							<button type="button" class="chip-btn" on:click={() => acceptOfferAndCreateAnswer(remoteOfferInput)}>
								2. Join &amp; Answer
							</button>
						</div>
						<div class="sig-row">
							<input type="text" class="mini-in" placeholder="Paste peer Answer..." bind:value={remoteAnswerInput} />
							<button type="button" class="chip-btn" on:click={() => completeMeshAnswer(remoteAnswerInput)}>
								3. Connect Peer
							</button>
						</div>
					</div>
				{:else}
					<div class="sub-txt">Pro &amp; Admin tiers can host direct WebRTC peer sessions; all tiers merge CRDT ops automatically.</div>
				{/if}
			</section>

		{:else if tab === 'zen'}
			<ZenWriter embedded={true} />

		{:else}
			<!-- Export Formats -->
			<section class="card-box glass-panel">
				<strong>📤 Export Current Page &amp; Vault</strong>
				<div class="export-btns">
					<button type="button" class="chip-btn active" on:click={doExportMd}>⬇ Markdown (.md)</button>
					<button type="button" class="chip-btn" on:click={doExportHtml}>⬇ Styled HTML</button>
					<button type="button" class="chip-btn" on:click={triggerPrintPdf}>🖨 Print / Save PDF</button>
					<button type="button" class="chip-btn" on:click={doExportVaultJson}>💾 Full Vault JSON</button>
					<label class="chip-btn">
						📥 Restore JSON
						<input type="file" accept=".json" hidden on:change={handleVaultRestore} />
					</label>
				</div>
			</section>

			<!-- Lossless Markdown Import -->
			<section class="card-box glass-panel">
				<strong>📥 Import Markdown as Page</strong>
				<textarea
					class="sig-box"
					rows="4"
					placeholder="Paste Markdown with tables, $$ math $$, ```code```, and - [ ] checkboxes..."
					bind:value={mdImportText}
				></textarea>
				<button type="button" class="chip-btn active" on:click={handleImportMd}>Import Markdown</button>
			</section>

			<!-- NOTE-ATLAS://v1 Share Code + QR -->
			<section class="card-box glass-panel">
				<div class="box-head">
					<strong>🔗 NOTE-ATLAS://v1 Share Code &amp; QR</strong>
					{#if !canShareCodes}
						<button type="button" class="chip-btn" on:click={() => setRole('pro')}>Switch to Pro</button>
					{/if}
				</div>
				{#if canShareCodes && generatedShareCode}
					<div class="share-flex">
						<div class="share-left">
							<textarea class="sig-box" rows="3" readonly value={generatedShareCode}></textarea>
							<button
								type="button"
								class="chip-btn active"
								on:click={() => {
									navigator.clipboard?.writeText(generatedShareCode).catch(() => {});
									pushToast('Copied NOTE-ATLAS://v1 share code!', 'ok');
								}}
							>
								Copy Share Code
							</button>
						</div>
						<QrSvg value={generatedShareCode} size={136} label="Page Share Code QR" />
					</div>
				{:else}
					<div class="sub-txt">Upgrade to Pro or Admin to generate CRC-32 verified NOTE-ATLAS://v1 share codes + QR.</div>
				{/if}

				<div class="sig-row">
					<input type="text" class="mini-in" placeholder="Paste NOTE-ATLAS://v1:... code to import" bind:value={shareCodeIn} />
					<button type="button" class="chip-btn active" on:click={handleImportShareCode}>Import Code</button>
				</div>
			</section>
		{/if}
	</div>
</div>

<style>
	.drawer-shell {
		position: fixed;
		right: 16px;
		top: 56px;
		bottom: 16px;
		width: min(740px, calc(100vw - 32px));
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
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.banner,
	.card-box {
		padding: 12px;
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		gap: 9px;
	}

	.box-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.sub-txt {
		font-size: 11.5px;
		color: var(--text-muted);
	}

	.sim-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
		gap: 8px;
	}

	.sim-dev {
		padding: 10px;
		border-radius: 12px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.dev-title {
		font-weight: 700;
		font-size: 13px;
	}

	.dev-hash {
		font-family: var(--font-mono);
		font-size: 10.5px;
		color: var(--text-muted);
	}

	.dev-blk {
		font-size: 12px;
		padding: 4px 6px;
		border-radius: 6px;
		background: var(--surface-subtle);
	}

	.merge-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.merge-badge {
		font-family: var(--font-mono);
		font-size: 11.5px;
		color: var(--danger);
	}

	.merge-badge.ok {
		color: var(--ok);
	}

	.webrtc-controls {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.sig-row {
		display: flex;
		gap: 6px;
	}

	.mini-in,
	.sig-box {
		flex: 1;
		width: 100%;
		padding: 6px 10px;
		border-radius: 10px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		font-family: var(--font-mono);
		font-size: 11.5px;
	}

	.export-btns {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.share-flex {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: center;
	}

	.share-left {
		flex: 1;
		min-width: 220px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
</style>
