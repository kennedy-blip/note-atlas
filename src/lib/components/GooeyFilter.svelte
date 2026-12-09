<script>
	// Renders the exact Gooey Metaball SVG filter required by Section 4.1
	// and the inline SVG feTurbulence film grain filter (3.5% opacity) from Section 3.2.
</script>

<svg
	width="0"
	height="0"
	style="position: absolute; width: 0; height: 0; pointer-events: none;"
	aria-hidden="true"
>
	<defs>
		<filter id="gooey">
			<feGaussianBlur in="SourceGraphic" stdDeviation="10" result="b" />
			<feColorMatrix
				in="b"
				mode="matrix"
				values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9"
			/>
		</filter>

		<filter id="atlas-film-grain">
			<feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" stitchTiles="stitch" />
			<feColorMatrix type="saturate" values="0" />
		</filter>
	</defs>
</svg>

<div class="atlas-layer-grain" aria-hidden="true">
	<svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
		<rect width="100%" height="100%" filter="url(#atlas-film-grain)" />
	</svg>
</div>
