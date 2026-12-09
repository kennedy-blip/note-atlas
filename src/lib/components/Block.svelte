<script>
	import { onDestroy } from 'svelte';
	import { BLOCK_CATALOG, matchMarkdownShortcut } from '../engines/blockModel.js';
	import { tokenizeInline, highlightCode, runJsSandbox, renderMermaidSvg } from '../engines/editorCore.js';
	import { currentRole, hasCapability } from '../stores/role.js';
	import { assistPreset, pushToast, openModal, zenActive } from '../stores/settings.js';
	import { hapticPulseTick } from '../stores/sensors.js';
	import { databasesStore } from '../stores/workspace.js';
	import SlashMenu from './SlashMenu.svelte';

	export let pageId;
	export let block;
	export let index = 0;
	export let numberIndex = 1;
	export let isActive = false;
	export let isSelected = false;
	export let peerCursors = [];
	export let isDimmed = false;

	export let onFocusBlock = () => {};
	export let onUpdateText = () => {};
	export let onChangeType = () => {};
	export let onUpdateProp = () => {};
	export let onSetIndent = () => {};
	export let onInsertAfter = () => {};
	export let onDeleteBlock = () => {};
	export let onDuplicateBlock = () => {};
	export let onAddComment = () => {};
	export let onNavigateWikilink = () => {};
	export let onSelectToggle = () => {};
	export let onMoveUpDown = () => {};
	export let onDragReorder = () => {};
	export let onOpenScanModal = () => {};
	export let onTriggerBacklinkSuggest = () => {};

	let editableEl;
	let focused = false;
	let showSlash = false;
	let slashQuery = '';
	let slashIndex = 0;
	let showMenu = false;
	let showComments = false;
	let commentDraft = '';
	let longPressTimer = null;

	// Power block states
	let katexHtml = '';
	let sandboxOutput = null;
	let editSourceMode = false;
	let pulseActive = false;

	$: if ($hapticPulseTick > 0 && isActive) {
		pulseActive = true;
		setTimeout(() => (pulseActive = false), 280);
	}

	// Keep contenteditable DOM in sync only when unfocused or remote update differs
	$: if (editableEl && !focused && editableEl.textContent !== (block.text || '')) {
		editableEl.textContent = block.text || '';
	}

	// Auto-focus DOM element when activeBlockId changes via Enter / new block / intro
	$: if (isActive && editableEl && document.activeElement !== editableEl && !['divider', 'table', 'embed', 'image', 'file'].includes(block.type)) {
		queueMicrotask(() => {
			if (editableEl && document.activeElement !== editableEl) {
				editableEl.focus({ preventScroll: true });
			}
		});
	}

	// Lazy-load KaTeX for math blocks
	$: if (block.type === 'math') {
		renderKatexBlock(block.text || '');
	}

	async function renderKatexBlock(tex) {
		try {
			const mod = await import('katex');
			const katex = mod.default || mod;
			katexHtml = katex.renderToString(tex || '\\text{Empty equation}', {
				displayMode: true,
				throwOnError: false
			});
		} catch {
			katexHtml = `<code>${tex}</code>`;
		}
	}

	$: inlineTokens = tokenizeInline(block.text || '');
	$: mermaidGraph = block.type === 'diagram' ? renderMermaidSvg(block.text || '') : null;
	$: highlightedCode = block.type === 'code' ? highlightCode(block.text || '') : '';
	$: canAdvanced = hasCapability($currentRole, 'advanced_blocks');

	function handleFocus() {
		focused = true;
		onFocusBlock(block.id);
		if (editableEl && editableEl.textContent !== (block.text || '')) {
			editableEl.textContent = block.text || '';
		}
	}

	function handleBlur() {
		focused = false;
		setTimeout(() => {
			showSlash = false;
		}, 140);
	}

	function handleInput(e) {
		const raw = e.currentTarget.textContent || '';

		// Slash command detection
		if (raw.startsWith('/')) {
			showSlash = true;
			slashQuery = raw.slice(1);
			slashIndex = 0;
		} else {
			showSlash = false;
		}

		// Backlink [[ trigger detection for Guided / live autocomplete
		if (raw.endsWith('[[')) {
			onTriggerBacklinkSuggest(block.id, raw);
		}

		// Markdown shortcut conversion (e.g. "# ", "- ", "[] ", "> ", "---", "```")
		if (block.type === 'paragraph') {
			const shortcut = matchMarkdownShortcut(raw);
			if (shortcut) {
				if ((shortcut.type === 'code' || shortcut.type === 'math') && !canAdvanced) {
					pushToast('Math & Code power blocks require Pro or Admin tier (switch in header).', 'warn');
				} else {
					showSlash = false;
					onChangeType(block.id, shortcut.type, shortcut.props);
					onUpdateText(block.id, shortcut.remainingText);
					if (editableEl) editableEl.textContent = shortcut.remainingText;
					return;
				}
			}
		}

		onUpdateText(block.id, raw);
	}

	function applyInlineWrap(prefix, suffix = prefix) {
		if (!editableEl) return;
		const sel = window.getSelection();
		const text = block.text || '';
		if (!sel || sel.rangeCount === 0 || !editableEl.contains(sel.anchorNode)) {
			onUpdateText(block.id, `${text}${prefix}text${suffix}`);
			return;
		}
		const selected = sel.toString();
		if (!selected) return;
		const range = sel.getRangeAt(0);
		const preRange = range.cloneRange();
		preRange.selectNodeContents(editableEl);
		preRange.setEnd(range.startContainer, range.startOffset);
		const start = preRange.toString().length;
		const end = start + selected.length;
		const next = `${text.slice(0, start)}${prefix}${selected}${suffix}${text.slice(end)}`;
		onUpdateText(block.id, next);
		editableEl.textContent = next;
	}

	function handleKeydown(e) {
		const mod = e.metaKey || e.ctrlKey;

		// Slash menu navigation
		if (showSlash) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				slashIndex += 1;
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				slashIndex = Math.max(0, slashIndex - 1);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				showSlash = false;
				return;
			}
			if (e.key === 'Enter') {
				e.preventDefault();
				const filtered = BLOCK_CATALOG.filter((b) => {
					const q = slashQuery.trim().toLowerCase();
					if (!q) return true;
					return b.label.toLowerCase().includes(q) || b.type.includes(q) || b.keywords.some((k) => k.includes(q));
				});
				const choice = filtered[Math.max(0, Math.min(slashIndex, filtered.length - 1))];
				if (choice) handleSlashSelect(choice);
				return;
			}
		}

		// Rich-text formatting shortcuts
		if (mod && !e.shiftKey) {
			const k = e.key.toLowerCase();
			if (k === 'b') {
				e.preventDefault();
				applyInlineWrap('**');
				return;
			}
			if (k === 'i') {
				e.preventDefault();
				applyInlineWrap('*');
				return;
			}
			if (k === 'u') {
				e.preventDefault();
				applyInlineWrap('<u>', '</u>');
				return;
			}
			if (k === 's') {
				e.preventDefault();
				applyInlineWrap('~~');
				return;
			}
			if (k === 'e') {
				e.preventDefault();
				applyInlineWrap('`');
				return;
			}
			if (k === 'k') {
				const selStr = window.getSelection()?.toString();
				if (selStr && editableEl?.contains(window.getSelection()?.anchorNode)) {
					e.preventDefault();
					applyInlineWrap('[', '](https://note-atlas.local)');
					return;
				}
			}
		}

		if (mod && e.shiftKey && e.key.toLowerCase() === 'm') {
			e.preventDefault();
			if (!canAdvanced) {
				pushToast('KaTeX Math block requires Pro or Admin role.', 'warn');
				return;
			}
			onChangeType(block.id, 'math', {});
			return;
		}

		// Indent / Outdent
		if (e.key === 'Tab') {
			e.preventDefault();
			onSetIndent(block.id, (block.indent || 0) + (e.shiftKey ? -1 : 1));
			return;
		}

		// Enter creates next block cleanly
		if (e.key === 'Enter' && !e.shiftKey && !['code', 'math', 'diagram'].includes(block.type)) {
			e.preventDefault();
			const keepListType = ['bullet', 'number', 'todo'].includes(block.type);
			if (keepListType && !(block.text || '').trim()) {
				onChangeType(block.id, 'paragraph', {});
				return;
			}
			onInsertAfter(block.id, {
				type: keepListType ? block.type : 'paragraph',
				indent: keepListType ? block.indent || 0 : 0,
				props: block.type === 'todo' ? { checked: false } : {},
				text: ''
			});
			return;
		}

		// Backspace on empty block reverts or deletes & focuses previous
		if (e.key === 'Backspace' && !(block.text || '') && index > 0) {
			e.preventDefault();
			if (block.type !== 'paragraph') {
				onChangeType(block.id, 'paragraph', {});
			} else {
				onDeleteBlock(block.id, index - 1);
			}
			return;
		}

		// Arrow navigation between blocks
		if (e.key === 'ArrowUp' && (e.altKey || !(block.text || ''))) {
			e.preventDefault();
			onMoveUpDown(index - 1);
		} else if (e.key === 'ArrowDown' && (e.altKey || !(block.text || ''))) {
			e.preventDefault();
			onMoveUpDown(index + 1);
		}
	}

	function handleSlashSelect(item) {
		showSlash = false;
		if (item.blockedByRole) {
			pushToast(`${item.label} requires Pro or Admin role (switch in top bar).`, 'warn');
			return;
		}
		const seedText =
			item.type === 'code'
				? '// JavaScript Sandbox\nconsole.log("Hello Note-Atlas!");'
				: item.type === 'math'
					? "EF' = EF + 0.1"
					: item.type === 'diagram'
						? 'graph LR\n  A[Notes] --> B[Graph]\n  B --> C[Memory]'
						: item.type === 'bookmark'
							? 'Note-Atlas Knowledge Base'
							: '';
		onChangeType(block.id, item.type, structuredClone(item.defaultProps || {}));
		onUpdateText(block.id, seedText);
		if (editableEl) editableEl.textContent = seedText;
	}

	function runCodeBlock() {
		if (!canAdvanced) {
			pushToast('Running JS code sandboxes unlocks on Pro / Admin tier.', 'warn');
			return;
		}
		sandboxOutput = runJsSandbox(block.text || '');
	}

	function updateTableCell(rIdx, cIdx, value) {
		const rows = (block.props?.rows || []).map((r) => [...r]);
		if (!rows[rIdx]) return;
		rows[rIdx][cIdx] = value;
		onUpdateProp(block.id, 'rows', rows);
	}

	function updateTableHeader(cIdx, value) {
		const headers = [...(block.props?.headers || [])];
		headers[cIdx] = value;
		onUpdateProp(block.id, 'headers', headers);
	}

	function addTableRow() {
		const cols = (block.props?.headers || ['Col 1']).length;
		const rows = [...(block.props?.rows || []), new Array(cols).fill('')];
		onUpdateProp(block.id, 'rows', rows);
	}

	function addTableCol() {
		const headers = [...(block.props?.headers || []), `Col ${(block.props?.headers?.length || 0) + 1}`];
		const rows = (block.props?.rows || []).map((r) => [...r, '']);
		onUpdateProp(block.id, 'headers', headers);
		onUpdateProp(block.id, 'rows', rows);
	}

	function handleFileAttach(e) {
		const file = e.currentTarget.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			if (block.type === 'image') {
				onUpdateProp(block.id, 'url', String(reader.result));
				onUpdateText(block.id, file.name);
			} else {
				onUpdateProp(block.id, 'url', String(reader.result));
				onUpdateProp(block.id, 'sizeBytes', file.size);
				onUpdateProp(block.id, 'mime', file.type || 'application/octet-stream');
				onUpdateText(block.id, file.name);
			}
		};
		reader.readAsDataURL(file);
	}

	function submitComment() {
		if (!commentDraft.trim()) return;
		onAddComment(block.id, commentDraft.trim());
		commentDraft = '';
	}

	function startLongPress() {
		clearTimeout(longPressTimer);
		longPressTimer = setTimeout(() => {
			showMenu = true;
		}, 480);
	}

	function cancelLongPress() {
		clearTimeout(longPressTimer);
	}

	onDestroy(() => {
		clearTimeout(longPressTimer);
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="block-row"
	class:active={isActive}
	class:selected={isSelected}
	class:dimmed={isDimmed && !isActive}
	class:haptic-pulse={pulseActive}
	style={`margin-left: ${(block.indent || 0) * 24}px;`}
	data-block-id={block.id}
	draggable="true"
	on:dragstart={(e) => e.dataTransfer?.setData('text/atlas-block', block.id)}
	on:dragover|preventDefault
	on:drop|preventDefault={(e) => {
		const draggedId = e.dataTransfer?.getData('text/atlas-block');
		if (draggedId && draggedId !== block.id) onDragReorder(draggedId, block.id);
	}}
	on:touchstart={startLongPress}
	on:touchend={cancelLongPress}
	on:touchmove={cancelLongPress}
>
	<!-- Left Drag / Menu Gutter -->
	<div class="block-gutter no-print">
		<button
			type="button"
			class="gutter-btn"
			title="Drag to reorder · Click for menu · Shift+Click to multi-select"
			on:click={(e) => {
				if (e.shiftKey) onSelectToggle(block.id);
				else showMenu = !showMenu;
			}}
		>
			⋮⋮
		</button>
		<button
			type="button"
			class="gutter-btn"
			title="Insert block below"
			on:click={() => onInsertAfter(block.id, { type: 'paragraph', text: '' })}
		>
			+
		</button>
	</div>

	<!-- Peer Collaborator Live Cursor Badges -->
	{#if peerCursors.length > 0}
		<div class="peer-cursors">
			{#each peerCursors as peer}
				<span class="peer-pill" style={`background: ${peer.color};`}>{peer.name}</span>
			{/each}
		</div>
	{/if}

	<!-- Block Body Content -->
	<div class="block-content">
		{#if block.type === 'divider'}
			<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
			<div class="divider-line" on:click={() => onFocusBlock(block.id)}></div>
		{:else if block.type === 'todo'}
			<div class="list-row">
				<input
					type="checkbox"
					class="todo-check"
					checked={Boolean(block.props?.checked)}
					on:change={(e) => onUpdateProp(block.id, 'checked', e.currentTarget.checked)}
				/>
				<div class="editable-shell" class:checked-text={block.props?.checked}>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						bind:this={editableEl}
						class="editable-input"
						contenteditable="true"
						role="textbox"
						tabindex="0"
						aria-label="To-do item"
						data-placeholder="To-do item..."
						on:focus={handleFocus}
						on:blur={handleBlur}
						on:input={handleInput}
						on:keydown={handleKeydown}
					></div>
					{#if !focused && (block.text || '')}
						<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
						<div class="inline-overlay" on:click={() => editableEl?.focus()}>
							{#each inlineTokens as tok}
								{#if tok.kind === 'wikilink'}
									<button type="button" class="wiki-chip" on:click|stopPropagation={() => onNavigateWikilink(tok.target)}>[[{tok.label}]]</button>
								{:else if tok.kind === 'tag'}
									<span class="tag-chip">#{tok.value}</span>
								{:else if tok.kind === 'bold'}
									<strong>{tok.value}</strong>
								{:else if tok.kind === 'italic'}
									<em>{tok.value}</em>
								{:else if tok.kind === 'code'}
									<code class="inline-code">{tok.value}</code>
								{:else if tok.kind === 'strike'}
									<s>{tok.value}</s>
								{:else if tok.kind === 'highlight'}
									<mark>{tok.value}</mark>
								{:else}
									<span>{tok.value}</span>
								{/if}
							{/each}
						</div>
					{/if}
				</div>
			</div>
		{:else if block.type === 'bullet' || block.type === 'number'}
			<div class="list-row">
				<span class="list-marker">{block.type === 'bullet' ? '•' : `${numberIndex}.`}</span>
				<div class="editable-shell">
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						bind:this={editableEl}
						class="editable-input"
						contenteditable="true"
						role="textbox"
						tabindex="0"
						aria-label="List item"
						data-placeholder="List item..."
						on:focus={handleFocus}
						on:blur={handleBlur}
						on:input={handleInput}
						on:keydown={handleKeydown}
					></div>
					{#if !focused && (block.text || '')}
						<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
						<div class="inline-overlay" on:click={() => editableEl?.focus()}>
							{#each inlineTokens as tok}
								{#if tok.kind === 'wikilink'}
									<button type="button" class="wiki-chip" on:click|stopPropagation={() => onNavigateWikilink(tok.target)}>[[{tok.label}]]</button>
								{:else if tok.kind === 'tag'}
									<span class="tag-chip">#{tok.value}</span>
								{:else if tok.kind === 'bold'}
									<strong>{tok.value}</strong>
								{:else if tok.kind === 'italic'}
									<em>{tok.value}</em>
								{:else if tok.kind === 'code'}
									<code class="inline-code">{tok.value}</code>
								{:else}
									<span>{tok.value}</span>
								{/if}
							{/each}
						</div>
					{/if}
				</div>
			</div>
		{:else if block.type === 'toggle'}
			<div class="toggle-box glass-panel">
				<div class="toggle-head">
					<button
						type="button"
						class="toggle-arrow"
						on:click={() => onUpdateProp(block.id, 'open', !block.props?.open)}
					>
						{block.props?.open ? '▾' : '▸'}
					</button>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						bind:this={editableEl}
						class="editable-input toggle-title"
						contenteditable="true"
						role="textbox"
						tabindex="0"
						aria-label="Toggle title"
						data-placeholder="Toggle summary (tag #card for flashcard)..."
						on:focus={handleFocus}
						on:blur={handleBlur}
						on:input={handleInput}
						on:keydown={handleKeydown}
					></div>
				</div>
				{#if block.props?.open}
					<textarea
						class="toggle-body-input"
						rows="2"
						placeholder="Hidden toggle answer or details..."
						value={block.props?.body || ''}
						on:input={(e) => onUpdateProp(block.id, 'body', e.currentTarget.value)}
					></textarea>
				{/if}
			</div>
		{:else if block.type === 'callout'}
			<div class="callout-box" data-tone={block.props?.tone || 'info'}>
				<select
					class="tone-select"
					value={block.props?.tone || 'info'}
					on:change={(e) => onUpdateProp(block.id, 'tone', e.currentTarget.value)}
					aria-label="Callout tone"
				>
					<option value="info">✦ Info</option>
					<option value="tip">💡 Tip</option>
					<option value="warn">⚠ Warn</option>
				</select>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					bind:this={editableEl}
					class="editable-input"
					contenteditable="true"
					role="textbox"
					tabindex="0"
					aria-label="Callout text"
					data-placeholder="Callout takeaway..."
					on:focus={handleFocus}
					on:blur={handleBlur}
					on:input={handleInput}
					on:keydown={handleKeydown}
				></div>
			</div>
		{:else if block.type === 'quote'}
			<div class="quote-box">
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					bind:this={editableEl}
					class="editable-input"
					contenteditable="true"
					role="textbox"
					tabindex="0"
					aria-label="Quote block"
					data-placeholder="Quote..."
					on:focus={handleFocus}
					on:blur={handleBlur}
					on:input={handleInput}
					on:keydown={handleKeydown}
				></div>
			</div>
		{:else if block.type === 'math'}
			<div class="power-card glass-panel">
				<div class="power-head">
					<span>∑ KaTeX Equation</span>
					<button type="button" class="chip-btn" on:click={() => (editSourceMode = !editSourceMode)}>
						{editSourceMode ? 'Preview' : 'Edit LaTeX'}
					</button>
				</div>
				{#if editSourceMode || focused}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div
						bind:this={editableEl}
						class="editable-input mono-block"
						contenteditable="true"
						role="textbox"
						tabindex="0"
						aria-label="LaTeX formula"
						data-placeholder="E = mc^2"
						on:focus={handleFocus}
						on:blur={handleBlur}
						on:input={handleInput}
						on:keydown={handleKeydown}
					></div>
				{/if}
				<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
				<div class="katex-preview" on:click={() => (editSourceMode = true)}>
					{@html katexHtml}
				</div>
			</div>
		{:else if block.type === 'code'}
			<div class="power-card glass-panel">
				<div class="power-head">
					<div class="power-left">
						<span>&lt;/&gt; Code</span>
						<select
							class="mini-select"
							value={block.props?.language || 'javascript'}
							on:change={(e) => onUpdateProp(block.id, 'language', e.currentTarget.value)}
						>
							<option value="javascript">javascript</option>
							<option value="python">python</option>
							<option value="json">json</option>
							<option value="sql">sql</option>
						</select>
					</div>
					<div class="power-left">
						{#if (block.props?.language || 'javascript') === 'javascript'}
							<button type="button" class="chip-btn active" on:click={runCodeBlock}>▶ Run Sandbox</button>
						{/if}
						<button type="button" class="chip-btn" on:click={() => (editSourceMode = !editSourceMode)}>
							{editSourceMode ? 'Highlight' : 'Edit'}
						</button>
					</div>
				</div>
				{#if editSourceMode || focused}
					<textarea
						class="code-textarea"
						rows="4"
						value={block.text || ''}
						on:focus={handleFocus}
						on:blur={handleBlur}
						on:input={(e) => onUpdateText(block.id, e.currentTarget.value)}
					></textarea>
				{:else}
					<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
					<pre class="code-pre" on:click={() => (editSourceMode = true)}><code>{@html highlightedCode}</code></pre>
				{/if}
				{#if sandboxOutput}
					<div class="sandbox-out" class:err={!sandboxOutput.ok}>
						<div class="sandbox-meta">
							Sandbox {sandboxOutput.ok ? 'OK' : 'Error'} · {sandboxOutput.elapsedMs} ms
						</div>
						{#each sandboxOutput.logs as log}
							<div class="sandbox-line">[{log.level}] {log.text}</div>
						{/each}
						{#if sandboxOutput.result !== null}
							<div class="sandbox-ret">→ {sandboxOutput.result}</div>
						{/if}
						{#if sandboxOutput.error}
							<div class="sandbox-line">{sandboxOutput.error}</div>
						{/if}
					</div>
				{/if}
			</div>
		{:else if block.type === 'table'}
			<div class="power-card glass-panel">
				<div class="power-head">
					<span>⊞ Table</span>
					<div class="power-left">
						<button type="button" class="chip-btn" on:click={addTableRow}>+ Row</button>
						<button type="button" class="chip-btn" on:click={addTableCol}>+ Col</button>
					</div>
				</div>
				<div class="table-scroll">
					<table class="atlas-table">
						<thead>
							<tr>
								{#each block.props?.headers || [] as h, cIdx}
									<th>
										<input
											type="text"
											class="cell-input th-input"
											value={h}
											on:input={(e) => updateTableHeader(cIdx, e.currentTarget.value)}
										/>
									</th>
								{/each}
							</tr>
						</thead>
						<tbody>
							{#each block.props?.rows || [] as row, rIdx}
								<tr>
									{#each row as cell, cIdx}
										<td>
											<input
												type="text"
												class="cell-input"
												value={cell}
												on:input={(e) => updateTableCell(rIdx, cIdx, e.currentTarget.value)}
											/>
										</td>
									{/each}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		{:else if block.type === 'diagram'}
			<div class="power-card glass-panel">
				<div class="power-head">
					<span>◈ Mermaid Diagram (Pure-JS SVG)</span>
					<button type="button" class="chip-btn" on:click={() => (editSourceMode = !editSourceMode)}>
						{editSourceMode ? 'Hide Source' : 'Edit Graph'}
					</button>
				</div>
				{#if editSourceMode}
					<textarea
						class="code-textarea"
						rows="4"
						value={block.text || ''}
						on:input={(e) => onUpdateText(block.id, e.currentTarget.value)}
					></textarea>
				{/if}
				{#if mermaidGraph}
					<svg
						class="mermaid-svg"
						viewBox={`0 0 ${mermaidGraph.width} ${mermaidGraph.height}`}
						xmlns="http://www.w3.org/2000/svg"
					>
						<defs>
							<marker id={`arrow-${block.id}`} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
								<path d="M0,0 L8,4 L0,8 Z" fill="var(--accent)" />
							</marker>
						</defs>
						{#each mermaidGraph.edges as e}
							<line
								x1={e.x1}
								y1={e.y1}
								x2={e.x2}
								y2={e.y2}
								stroke="var(--accent)"
								stroke-width="2"
								marker-end={`url(#arrow-${block.id})`}
							/>
							{#if e.label}
								<text
									x={(e.x1 + e.x2) / 2}
									y={(e.y1 + e.y2) / 2 - 6}
									text-anchor="middle"
									fill="var(--text-muted)"
									font-size="11"
								>{e.label}</text>
							{/if}
						{/each}
						{#each mermaidGraph.nodes as n}
							<rect
								x={n.x}
								y={n.y}
								width={n.w}
								height={n.h}
								rx={n.shape === 'round' ? 20 : 10}
								fill="var(--surface-strong)"
								stroke="var(--accent)"
								stroke-width="1.6"
							/>
							<text
								x={n.x + n.w / 2}
								y={n.y + n.h / 2 + 4}
								text-anchor="middle"
								fill="var(--text)"
								font-size="12"
								font-weight="600"
							>{n.label}</text>
						{/each}
					</svg>
				{/if}
			</div>
		{:else if block.type === 'image'}
			<div class="power-card glass-panel">
				<div class="power-head">
					<span>🖼 Image / Scan-to-Note</span>
					<div class="power-left">
						<button type="button" class="chip-btn active" on:click={() => onOpenScanModal(block.id)}>
							📷 Camera Scan
						</button>
						<label class="chip-btn">
							Upload
							<input type="file" accept="image/*" hidden on:change={handleFileAttach} />
						</label>
					</div>
				</div>
				{#if block.props?.url}
					<img src={block.props.url} alt={block.text || 'Note attachment'} class="block-img" />
				{:else}
					<div class="media-empty">Attach an image or launch Camera Scan-to-Note.</div>
				{/if}
				<input
					type="text"
					class="mini-caption"
					placeholder="Caption..."
					value={block.text || ''}
					on:input={(e) => onUpdateText(block.id, e.currentTarget.value)}
				/>
			</div>
		{:else if block.type === 'file'}
			<div class="power-card glass-panel">
				<div class="power-head">
					<span>📎 {block.text || 'Attach a local file'}</span>
					<div class="power-left">
						{#if block.props?.url}
							<a class="chip-btn" href={block.props.url} download={block.text || 'attachment'}>Download</a>
						{/if}
						<label class="chip-btn">
							Choose File
							<input type="file" hidden on:change={handleFileAttach} />
						</label>
					</div>
				</div>
				<div class="media-empty">
					{block.props?.sizeBytes ? `${Math.round(block.props.sizeBytes / 1024)} KB · ${block.props.mime}` : 'Stored locally inside CRDT document props.'}
				</div>
			</div>
		{:else if block.type === 'bookmark'}
			<div class="power-card glass-panel bookmark-card">
				<div class="power-head">
					<span>🔖 Web Bookmark</span>
					<a class="chip-btn" href={block.props?.url || '#'} target="_blank" rel="noreferrer">Open ↗</a>
				</div>
				<input
					type="text"
					class="mini-caption"
					placeholder="Bookmark title..."
					value={block.text || ''}
					on:input={(e) => onUpdateText(block.id, e.currentTarget.value)}
				/>
				<input
					type="url"
					class="mini-caption url-in"
					placeholder="https://..."
					value={block.props?.url || ''}
					on:input={(e) => onUpdateProp(block.id, 'url', e.currentTarget.value)}
				/>
			</div>
		{:else if block.type === 'embed'}
			<div class="power-card glass-panel">
				<div class="power-head">
					<span>⬡ Embedded Database / Resource</span>
					<select
						class="mini-select"
						value={block.props?.databaseId || ''}
						on:change={(e) => onUpdateProp(block.id, 'databaseId', e.currentTarget.value)}
					>
						<option value="">Select Workspace Database...</option>
						{#each $databasesStore as db}
							<option value={db.id}>{db.icon} {db.title}</option>
						{/each}
					</select>
				</div>
				{#if block.props?.databaseId}
					{@const linkedDb = $databasesStore.find((d) => d.id === block.props.databaseId)}
					{#if linkedDb}
						<div class="embed-preview">
							<strong>{linkedDb.icon} {linkedDb.title}</strong> · {linkedDb.rows.length} rows · {linkedDb.activeView} view
						</div>
					{/if}
				{:else}
					<div class="media-empty">Choose a workspace database above to embed a live link.</div>
				{/if}
			</div>
		{:else}
			<!-- paragraph, h1, h2, h3 -->
			<div class={`editable-shell block-${block.type}`}>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					bind:this={editableEl}
					class={`editable-input block-${block.type}`}
					contenteditable="true"
					role="textbox"
					tabindex="0"
					aria-label={`Block ${block.type}`}
					data-placeholder={block.type === 'paragraph'
						? ($assistPreset === 'guided'
							? "Type '/' for blocks, '[[' for backlinks, or '# ' for headings..."
							: "Type '/' for commands...")
						: `Heading ${block.type.slice(1)}`}
					on:focus={handleFocus}
					on:blur={handleBlur}
					on:input={handleInput}
					on:keydown={handleKeydown}
				></div>
				{#if !focused && (block.text || '')}
					<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
					<div class={`inline-overlay block-${block.type}`} on:click={() => editableEl?.focus()}>
						{#each inlineTokens as tok}
							{#if tok.kind === 'wikilink'}
								<button type="button" class="wiki-chip" on:click|stopPropagation={() => onNavigateWikilink(tok.target)}>[[{tok.label}]]</button>
							{:else if tok.kind === 'tag'}
								<span class="tag-chip">#{tok.value}</span>
							{:else if tok.kind === 'mention'}
								<span class="mention-chip">{tok.value}</span>
							{:else if tok.kind === 'bold'}
								<strong>{tok.value}</strong>
							{:else if tok.kind === 'italic'}
								<em>{tok.value}</em>
							{:else if tok.kind === 'underline'}
								<u>{tok.value}</u>
							{:else if tok.kind === 'strike'}
								<s>{tok.value}</s>
							{:else if tok.kind === 'highlight'}
								<mark>{tok.value}</mark>
							{:else if tok.kind === 'code'}
								<code class="inline-code">{tok.value}</code>
							{:else if tok.kind === 'link'}
								<a class="inline-link" href={tok.url} target="_blank" rel="noreferrer" on:click|stopPropagation>{tok.label}</a>
							{:else if tok.kind === 'math'}
								<code class="inline-math">${tok.value}$</code>
							{:else}
								<span>{tok.value}</span>
							{/if}
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		<!-- Comments badge & inline thread -->
		{#if (block.comments?.length || 0) > 0 || showComments}
			<div class="comments-wrap no-print">
				<button type="button" class="cmt-toggle" on:click={() => (showComments = !showComments)}>
					💬 {block.comments?.length || 0} comment{(block.comments?.length || 0) === 1 ? '' : 's'}
				</button>
				{#if showComments}
					<div class="cmt-box glass-panel">
						{#each block.comments || [] as c}
							<div class="cmt-item">
								<strong>{c.author}</strong>: {c.text}
							</div>
						{/each}
						<div class="cmt-form">
							<input
								type="text"
								class="mini-caption"
								placeholder="Add block comment..."
								bind:value={commentDraft}
								on:keydown={(e) => e.key === 'Enter' && submitComment()}
							/>
							<button type="button" class="chip-btn" on:click={submitComment}>Post</button>
						</div>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<!-- Slash Command Palette -->
	<SlashMenu
		open={showSlash}
		query={slashQuery}
		selectedIndex={slashIndex}
		onSelect={handleSlashSelect}
		onClose={() => (showSlash = false)}
	/>

	<!-- Block Context Menu -->
	{#if showMenu}
		<div class="block-menu glass-panel glass-specular no-print" role="menu">
			<div class="menu-head">
				<span>Turn Into</span>
				<button type="button" class="gutter-btn" on:click={() => (showMenu = false)}>✕</button>
			</div>
			<div class="turn-grid">
				{#each BLOCK_CATALOG.slice(0, 12) as spec}
					<button
						type="button"
						class="chip-btn"
						on:click={() => {
							onChangeType(block.id, spec.type, structuredClone(spec.defaultProps || {}));
							showMenu = false;
						}}
					>
						{spec.icon} {spec.label}
					</button>
				{/each}
			</div>
			<div class="menu-actions">
				<button type="button" class="chip-btn" on:click={() => { onDuplicateBlock(block.id); showMenu = false; }}>
					⧉ Duplicate
				</button>
				<button type="button" class="chip-btn" on:click={() => { onSetIndent(block.id, (block.indent || 0) + 1); showMenu = false; }}>
					→ Indent
				</button>
				<button type="button" class="chip-btn" on:click={() => { showComments = true; showMenu = false; }}>
					💬 Comment
				</button>
				<button
					type="button"
					class="chip-btn"
					on:click={() => {
						navigator.clipboard?.writeText(`[[${pageId}#${block.id}]]`).catch(() => {});
						pushToast(`Copied block ref [[${pageId}#${block.id}]]`, 'ok');
						showMenu = false;
					}}
				>
					🔗 Copy Ref
				</button>
				<button
					type="button"
					class="chip-btn danger-btn"
					on:click={() => {
						onDeleteBlock(block.id, Math.max(0, index - 1));
						showMenu = false;
					}}
				>
					🗑 Delete
				</button>
			</div>
		</div>
	{/if}
</div>

<style>
	.block-row {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 6px;
		padding: 3px 6px;
		border-radius: 10px;
		transition: opacity 280ms ease, background 140ms ease;
	}

	.block-row:hover,
	.block-row.active {
		background: var(--surface-subtle);
	}

	.block-row.selected {
		background: var(--accent-soft);
		outline: 1px solid var(--accent);
	}

	.block-row.dimmed {
		opacity: 0.24;
	}

	.block-gutter {
		display: flex;
		align-items: center;
		gap: 1px;
		padding-top: 4px;
		opacity: 0.28;
		transition: opacity 140ms ease;
		flex-shrink: 0;
	}

	.block-row:hover .block-gutter,
	.block-row.active .block-gutter {
		opacity: 0.95;
	}

	.gutter-btn {
		border: none;
		background: transparent;
		color: var(--text-muted);
		font-size: 13px;
		padding: 1px 4px;
		border-radius: 5px;
		cursor: grab;
	}

	.gutter-btn:hover {
		background: var(--surface-subtle);
		color: var(--text);
	}

	.block-content {
		flex: 1;
		min-width: 0;
		position: relative;
	}

	.editable-shell {
		position: relative;
		min-height: 24px;
	}

	.editable-input {
		outline: none;
		width: 100%;
		min-height: 24px;
		white-space: pre-wrap;
		word-break: break-word;
		caret-color: var(--accent);
	}

	.editable-input:empty::before {
		content: attr(data-placeholder);
		color: var(--text-faint);
		pointer-events: none;
	}

	.inline-overlay {
		position: absolute;
		inset: 0;
		background: var(--bg);
		pointer-events: auto;
		cursor: text;
		white-space: pre-wrap;
		word-break: break-word;
	}

	/* Keep overlay transparent over block row hover tint */
	.block-row:hover .inline-overlay,
	.block-row.active .inline-overlay,
	.block-row.selected .inline-overlay {
		background: transparent;
	}

	.block-row:hover .editable-shell:has(.inline-overlay) .editable-input,
	.block-row.active .editable-shell:has(.inline-overlay) .editable-input {
		color: transparent;
	}

	.editable-shell:has(.inline-overlay) .editable-input:not(:focus) {
		color: transparent;
	}

	.block-h1 {
		font-size: 28px;
		font-weight: 800;
		line-height: 1.24;
		letter-spacing: -0.02em;
	}

	.block-h2 {
		font-size: 21px;
		font-weight: 700;
		line-height: 1.3;
	}

	.block-h3 {
		font-size: 17px;
		font-weight: 650;
		line-height: 1.38;
	}

	.list-row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
	}

	.list-row .editable-shell {
		flex: 1;
	}

	.todo-check {
		margin-top: 5px;
		width: 16px;
		height: 16px;
		accent-color: var(--accent);
		cursor: pointer;
	}

	.checked-text {
		text-decoration: line-through;
		opacity: 0.65;
	}

	.list-marker {
		min-width: 18px;
		color: var(--accent);
		font-weight: 700;
		text-align: center;
	}

	.wiki-chip {
		border: none;
		background: var(--accent-soft);
		color: var(--accent);
		padding: 0 5px;
		border-radius: 5px;
		font-weight: 600;
		cursor: pointer;
	}

	.tag-chip {
		background: rgba(61, 214, 140, 0.16);
		color: var(--ok);
		padding: 0 5px;
		border-radius: 999px;
		font-size: 12px;
		font-weight: 600;
	}

	.mention-chip {
		color: var(--warn);
		font-weight: 600;
	}

	.inline-code {
		font-family: var(--font-mono);
		font-size: 0.9em;
		padding: 1px 5px;
		border-radius: 5px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-hairline);
	}

	.inline-math {
		font-family: var(--font-mono);
		color: var(--accent);
	}

	.inline-link {
		color: var(--accent);
		text-decoration: underline;
	}

	.divider-line {
		height: 2px;
		background: var(--border-hairline);
		margin: 12px 0;
		border-radius: 999px;
		cursor: pointer;
	}

	.quote-box {
		border-left: 3px solid var(--accent);
		padding-left: 12px;
		color: var(--text-muted);
		font-style: italic;
	}

	.callout-box {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 10px 12px;
		border-radius: 12px;
		border: 1px solid var(--border-hairline);
		background: var(--accent-soft);
	}

	.callout-box[data-tone='warn'] {
		background: rgba(246, 183, 75, 0.14);
	}

	.callout-box[data-tone='tip'] {
		background: rgba(61, 214, 140, 0.14);
	}

	.tone-select,
	.mini-select {
		border: 1px solid var(--border-hairline);
		background: var(--surface-strong);
		border-radius: 8px;
		padding: 2px 6px;
		font-size: 11px;
	}

	.toggle-box {
		border-radius: 12px;
		padding: 8px 10px;
	}

	.toggle-head {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.toggle-arrow {
		border: none;
		background: transparent;
		color: var(--accent);
		font-size: 15px;
		cursor: pointer;
	}

	.toggle-title {
		font-weight: 600;
	}

	.toggle-body-input {
		width: 100%;
		margin-top: 8px;
		padding: 8px;
		border-radius: 8px;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		resize: vertical;
	}

	.power-card {
		border-radius: 14px;
		padding: 10px 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.power-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-muted);
	}

	.power-left {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.mono-block,
	.code-textarea {
		font-family: var(--font-mono);
		font-size: 13px;
		background: rgba(0, 0, 0, 0.25);
		border: 1px solid var(--border-hairline);
		border-radius: 10px;
		padding: 10px;
		width: 100%;
	}

	.code-pre {
		margin: 0;
		padding: 10px;
		border-radius: 10px;
		background: rgba(0, 0, 0, 0.28);
		font-family: var(--font-mono);
		font-size: 13px;
		overflow-x: auto;
		cursor: text;
	}

	:global(.tok-kw) {
		color: #93c5fd;
		font-weight: 600;
	}
	:global(.tok-str) {
		color: #86efac;
	}
	:global(.tok-num) {
		color: #fcd34d;
	}
	:global(.tok-comment) {
		color: #6b7280;
		font-style: italic;
	}

	.sandbox-out {
		border-radius: 10px;
		padding: 8px 10px;
		background: rgba(61, 214, 140, 0.1);
		border: 1px solid rgba(61, 214, 140, 0.35);
		font-family: var(--font-mono);
		font-size: 12px;
	}

	.sandbox-out.err {
		background: rgba(245, 101, 101, 0.12);
		border-color: rgba(245, 101, 101, 0.4);
	}

	.sandbox-meta {
		font-size: 10px;
		text-transform: uppercase;
		color: var(--text-muted);
		margin-bottom: 4px;
	}

	.katex-preview {
		padding: 8px;
		overflow-x: auto;
		text-align: center;
		cursor: pointer;
	}

	.table-scroll {
		overflow-x: auto;
	}

	.atlas-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 13px;
	}

	.atlas-table th,
	.atlas-table td {
		border: 1px solid var(--border-hairline);
		padding: 4px 6px;
	}

	.cell-input {
		width: 100%;
		border: none;
		background: transparent;
		outline: none;
	}

	.th-input {
		font-weight: 700;
		color: var(--accent);
	}

	.mermaid-svg {
		width: 100%;
		max-height: 260px;
	}

	.block-img {
		max-width: 100%;
		max-height: 360px;
		border-radius: 10px;
		object-fit: contain;
	}

	.media-empty {
		font-size: 12px;
		color: var(--text-muted);
	}

	.mini-caption {
		width: 100%;
		border: 1px solid var(--border-hairline);
		background: var(--surface-subtle);
		border-radius: 8px;
		padding: 5px 8px;
		font-size: 12.5px;
	}

	.url-in {
		font-family: var(--font-mono);
		color: var(--accent);
	}

	.embed-preview {
		font-size: 13px;
		padding: 6px 8px;
		border-radius: 8px;
		background: var(--surface-subtle);
	}

	.peer-cursors {
		position: absolute;
		right: 8px;
		top: -10px;
		display: flex;
		gap: 4px;
	}

	.peer-pill {
		font-size: 10px;
		font-weight: 700;
		color: #080b12;
		padding: 1px 6px;
		border-radius: 999px;
	}

	.comments-wrap {
		margin-top: 4px;
	}

	.cmt-toggle {
		border: none;
		background: transparent;
		font-size: 11px;
		color: var(--text-muted);
		cursor: pointer;
	}

	.cmt-box {
		margin-top: 4px;
		padding: 8px;
		border-radius: 10px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.cmt-item {
		font-size: 12px;
	}

	.cmt-form {
		display: flex;
		gap: 6px;
	}

	.block-menu {
		position: absolute;
		left: 24px;
		top: 28px;
		width: min(360px, 88vw);
		padding: 10px;
		border-radius: 16px;
		z-index: 48;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.menu-head {
		display: flex;
		justify-content: space-between;
		font-size: 11px;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.turn-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.menu-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		padding-top: 6px;
		border-top: 1px solid var(--border-hairline);
	}

	.danger-btn {
		color: var(--danger);
	}
</style>
