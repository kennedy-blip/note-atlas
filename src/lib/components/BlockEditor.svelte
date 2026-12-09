<script>
	import { onMount, onDestroy } from 'svelte';
	import {
		pagesStore,
		activePage,
		activeBlockId,
		selectPage,
		createNewPage,
		updatePageTitle,
		updateBlockText,
		changeBlockType,
		updateBlockProp,
		setBlockIndent,
		insertBlockAfter,
		deleteBlockById,
		duplicateBlockById,
		reorderBlock,
		addBlockCommentById,
		convertCurrentPageBlocksToDatabase
	} from '../stores/workspace.js';
	import { zenActive, assistPreset, pushToast, openDrawer, openModal } from '../stores/settings.js';
	import { collabPeers } from '../engines/collab.js';
	import { computeVisibleRange } from '../engines/editorCore.js';
	import Block from './Block.svelte';

	export let onOpenScanForBlock = () => {};

	let scrollContainer;
	let scrollTop = 0;
	let viewportHeight = 760;
	const itemHeights = new Map();

	let selectedIds = new Set();
	let backlinkPopup = null; // { blockId, query }
	let gamepadTimer = null;
	let lastPadButtons = {};

	$: page = $activePage;
	$: blocks = page?.blocks || [];
	$: activePagesList = $pagesStore.filter((p) => !p.trashed);

	// Precompute sequential numbers for contiguous numbered lists
	$: numberIndices = (() => {
		const out = new Array(blocks.length).fill(1);
		const counters = {};
		for (let i = 0; i < blocks.length; i++) {
			const b = blocks[i];
			if (b.type === 'number') {
				const lvl = b.indent || 0;
				counters[lvl] = (counters[lvl] || 0) + 1;
				out[i] = counters[lvl];
			} else {
				for (const k of Object.keys(counters)) delete counters[k];
			}
		}
		return out;
	})();

	// Windowed virtualization slice (full list <= 100 blocks; windowed slice above 100 for 5,000-block 60 FPS)
	$: visibleWindow = computeVisibleRange({
		totalCount: blocks.length,
		scrollTop,
		viewportHeight,
		itemHeights,
		defaultHeight: 40,
		overscan: 14
	});
	$: visibleBlocks = blocks.slice(visibleWindow.start, visibleWindow.end);

	// Peer cursors indexed by blockId
	$: cursorsByBlock = (() => {
		const map = {};
		const now = Date.now();
		for (const peer of Object.values($collabPeers)) {
			if (peer.pageId === page?.id && peer.blockId && now - peer.seenAt < 30000) {
				if (!map[peer.blockId]) map[peer.blockId] = [];
				map[peer.blockId].push(peer);
			}
		}
		return map;
	})();

	function handleScroll() {
		if (!scrollContainer) return;
		scrollTop = scrollContainer.scrollTop;
		viewportHeight = scrollContainer.clientHeight || 760;
	}

	function focusBlockAt(idx) {
		if (!blocks.length) return;
		const clamped = Math.max(0, Math.min(idx, blocks.length - 1));
		activeBlockId.set(blocks[clamped].id);
	}

	function handleFocusBlock(blockId) {
		activeBlockId.set(blockId);
		if ($zenActive && scrollContainer) {
			const rowEl = scrollContainer.querySelector(`[data-block-id="${blockId}"]`);
			rowEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		}
	}

	function handleDeleteBlock(blockId, prevIndex) {
		if (!page) return;
		if (blocks.length <= 1) {
			updateBlockText(page.id, blockId, '');
			changeBlockType(page.id, blockId, 'paragraph', {});
			return;
		}
		deleteBlockById(page.id, blockId);
		focusBlockAt(prevIndex);
	}

	function handleNavigateWikilink(targetName) {
		const match = activePagesList.find(
			(p) => p.id === targetName || (p.title || '').toLowerCase() === targetName.toLowerCase()
		);
		if (match) {
			selectPage(match.id);
		} else {
			const created = createNewPage({
				title: targetName,
				blocks: [{ type: 'paragraph', text: `Linked from [[${page?.title || 'Atlas'}]]` }]
			});
			pushToast(`Created & opened linked page "${created.title}"`, 'ok');
		}
	}

	function handleTriggerBacklinkSuggest(blockId, rawText) {
		if (!rawText.endsWith('[[')) {
			backlinkPopup = null;
			return;
		}
		backlinkPopup = { blockId };
	}

	function insertBacklinkChoice(targetPage) {
		if (!page || !backlinkPopup) return;
		const blk = blocks.find((b) => b.id === backlinkPopup.blockId);
		if (blk) {
			const replaced = `${blk.text}${targetPage.title}]] `;
			updateBlockText(page.id, blk.id, replaced);
		}
		backlinkPopup = null;
	}

	function toggleSelectBlock(blockId) {
		const next = new Set(selectedIds);
		if (next.has(blockId)) next.delete(blockId);
		else next.add(blockId);
		selectedIds = next;
	}

	async function batchConvertToDb() {
		if (!page) return;
		const ids = selectedIds.size > 0 ? Array.from(selectedIds) : null;
		await convertCurrentPageBlocksToDatabase(page.id, ids);
		selectedIds = new Set();
		openDrawer('databases');
	}

	function batchDelete() {
		if (!page || selectedIds.size === 0) return;
		for (const id of selectedIds) {
			if (blocks.length > 1) deleteBlockById(page.id, id);
		}
		selectedIds = new Set();
	}

	function appendBlockAtEnd() {
		if (!page) return;
		const last = blocks[blocks.length - 1];
		if (last && last.type === 'paragraph' && !last.text) {
			activeBlockId.set(last.id);
			return;
		}
		insertBlockAfter(page.id, last?.id || null, { type: 'paragraph', text: '' });
	}

	// W3C Gamepad lean-back review mode
	onMount(() => {
		if (typeof window === 'undefined') return;
		if (blocks[0] && !$activeBlockId) {
			activeBlockId.set(blocks[0].id);
		}
		gamepadTimer = setInterval(() => {
			if (!navigator.getGamepads) return;
			const pads = navigator.getGamepads();
			const pad = pads && pads[0];
			if (!pad) return;

			const pressed = (idx) => {
				const isDown = Boolean(pad.buttons?.[idx]?.pressed);
				const wasDown = Boolean(lastPadButtons[idx]);
				lastPadButtons[idx] = isDown;
				return isDown && !wasDown;
			};

			const curIdx = Math.max(0, blocks.findIndex((b) => b.id === $activeBlockId));
			if (pressed(12)) focusBlockAt(curIdx - 1); // D-pad Up
			if (pressed(13)) focusBlockAt(curIdx + 1); // D-pad Down
			if (pressed(0) && page && blocks[curIdx]?.type === 'todo') {
				updateBlockProp(page.id, blocks[curIdx].id, 'checked', !blocks[curIdx].props?.checked);
			}
			if (pad.axes?.[1] && Math.abs(pad.axes[1]) > 0.25 && scrollContainer) {
				scrollContainer.scrollTop += pad.axes[1] * 14;
			}
		}, 90);
	});

	onDestroy(() => {
		clearInterval(gamepadTimer);
	});
</script>

{#if page}
	<div
		bind:this={scrollContainer}
		class="atlas-editor-scroll"
		class:zen-scroll={$zenActive}
		on:scroll={handleScroll}
	>
		<div class="editor-inner" class:zen-inner={$zenActive}>
			<!-- Page Header -->
			<header class="page-head">
				<div class="page-meta-chips no-print">
					<span class="page-icon-pill">{page.icon || '📄'}</span>
					<span class="meta-badge">{page.folder || 'notes'}</span>
					<span class="meta-badge">{blocks.length} blocks</span>
					{#if $assistPreset === 'guided'}
						<span class="meta-badge guided-pill">Guided: Try / # [] &gt; [[</span>
					{/if}
					<button
						type="button"
						class="chip-btn"
						on:click={batchConvertToDb}
						title="Turn page blocks into a queryable Database"
					>
						⊞ Convert to DB
					</button>
					<button type="button" class="chip-btn" on:click={() => openDrawer('graph')}>
						🕸 Graph &amp; Backlinks
					</button>
				</div>

				<input
					type="text"
					class="page-title-input"
					value={page.title}
					placeholder="Untitled Page"
					aria-label="Page title"
					on:input={(e) => updatePageTitle(page.id, e.currentTarget.value)}
				/>
			</header>

			<!-- Multi-select batch action bar -->
			{#if selectedIds.size > 0}
				<div class="batch-bar glass-panel no-print">
					<span>{selectedIds.size} selected</span>
					<button type="button" class="chip-btn" on:click={batchConvertToDb}>⊞ To Database</button>
					<button type="button" class="chip-btn" on:click={batchDelete}>🗑 Delete</button>
					<button type="button" class="chip-btn" on:click={() => (selectedIds = new Set())}>Clear</button>
				</div>
			{/if}

			<!-- Backlink [[ Quick Suggest -->
			{#if backlinkPopup}
				<div class="backlink-pop glass-panel no-print">
					<div class="bl-pop-head">
						<span>Link existing page (`[[`)</span>
						<button type="button" class="chip-btn" on:click={() => (backlinkPopup = null)}>✕</button>
					</div>
					<div class="bl-pop-list">
						{#each activePagesList.filter((p) => p.id !== page.id).slice(0, 8) as candidate}
							<button type="button" class="chip-btn" on:click={() => insertBacklinkChoice(candidate)}>
								{candidate.icon} {candidate.title}
							</button>
						{/each}
					</div>
				</div>
			{/if}

			<!-- Windowed Block Canvas -->
			<div class="blocks-canvas">
				{#if visibleWindow.topPad > 0}
					<div style={`height: ${visibleWindow.topPad}px;`}></div>
				{/if}

				{#each visibleBlocks as blk, offset (blk.id)}
					{@const realIdx = visibleWindow.start + offset}
					<Block
						pageId={page.id}
						block={blk}
						index={realIdx}
						numberIndex={numberIndices[realIdx] || 1}
						isActive={$activeBlockId === blk.id}
						isSelected={selectedIds.has(blk.id)}
						peerCursors={cursorsByBlock[blk.id] || []}
						isDimmed={$zenActive}
						onFocusBlock={handleFocusBlock}
						onUpdateText={(bid, txt) => updateBlockText(page.id, bid, txt)}
						onChangeType={(bid, t, props) => changeBlockType(page.id, bid, t, props)}
						onUpdateProp={(bid, k, v) => updateBlockProp(page.id, bid, k, v)}
						onSetIndent={(bid, ind) => setBlockIndent(page.id, bid, ind)}
						onInsertAfter={(bid, opts) => insertBlockAfter(page.id, bid, opts)}
						onDeleteBlock={handleDeleteBlock}
						onDuplicateBlock={(bid) => duplicateBlockById(page.id, bid)}
						onAddComment={(bid, cmt) => addBlockCommentById(page.id, bid, cmt)}
						onNavigateWikilink={handleNavigateWikilink}
						onSelectToggle={toggleSelectBlock}
						onMoveUpDown={focusBlockAt}
						onDragReorder={(dragId, tgtId) => reorderBlock(page.id, dragId, tgtId)}
						onOpenScanModal={(bid) => onOpenScanForBlock(page.id, bid)}
						onTriggerBacklinkSuggest={handleTriggerBacklinkSuggest}
					/>
				{/each}

				{#if visibleWindow.bottomPad > 0}
					<div style={`height: ${visibleWindow.bottomPad}px;`}></div>
				{/if}
			</div>

			<!-- Click below blocks to keep writing effortlessly -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="tail-tap-zone" on:click={appendBlockAtEnd}></div>
		</div>
	</div>
{/if}

<style>
	.atlas-editor-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 24px 20px 120px;
	}

	.atlas-editor-scroll.zen-scroll {
		padding-top: 22vh;
		padding-bottom: 42vh;
	}

	.editor-inner {
		max-width: 820px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.editor-inner.zen-inner {
		max-width: 680px;
	}

	.page-head {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-bottom: 12px;
	}

	.page-meta-chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.page-icon-pill {
		font-size: 20px;
	}

	.meta-badge {
		font-size: 11px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-hairline);
		color: var(--text-muted);
	}

	.guided-pill {
		color: var(--accent);
		border-color: var(--accent);
	}

	.page-title-input {
		width: 100%;
		border: none;
		outline: none;
		background: transparent;
		font-size: clamp(26px, 4vw, 38px);
		font-weight: 800;
		letter-spacing: -0.025em;
		line-height: 1.18;
		padding: 2px 0;
	}

	.page-title-input::placeholder {
		color: var(--text-faint);
	}

	.batch-bar,
	.backlink-pop {
		padding: 8px 12px;
		border-radius: 12px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-bottom: 6px;
	}

	.bl-pop-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		font-size: 12px;
		color: var(--text-muted);
	}

	.bl-pop-list {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}

	.blocks-canvas {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.tail-tap-zone {
		min-height: 180px;
		cursor: text;
	}
</style>
