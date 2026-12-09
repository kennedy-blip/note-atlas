<script>
	import { encodeQrMatrix } from '../engines/qrEncoder.js';

	export let value = 'https://note-atlas.local';
	export let size = 180;
	export let label = 'QR Code';

	$: qr = encodeQrMatrix(value || 'https://note-atlas.local');
	$: quiet = 2;
	$: total = qr.size + quiet * 2;
</script>

<div class="qr-frame" title={`${label} (QR v${qr.version} EC-${qr.ecLevel})`}>
	<svg
		width={size}
		height={size}
		viewBox={`0 0 ${total} ${total}`}
		xmlns="http://www.w3.org/2000/svg"
		role="img"
		aria-label={label}
	>
		<rect width={total} height={total} rx="1.2" fill="#ffffff" />
		{#each qr.matrix as row, r}
			{#each row as dark, c}
				{#if dark}
					<rect x={c + quiet} y={r + quiet} width="1" height="1" fill="#0b0e14" />
				{/if}
			{/each}
		{/each}
	</svg>
</div>

<style>
	.qr-frame {
		display: inline-flex;
		padding: 6px;
		border-radius: 14px;
		background: #ffffff;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
	}
</style>
